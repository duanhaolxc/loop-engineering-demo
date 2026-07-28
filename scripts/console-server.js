#!/usr/bin/env node
// Loop Engineering Console Server — SSE + Auto-Pipeline + Error Recovery
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DASHBOARD_DIR = resolve(REPO_ROOT, 'dashboard')
const PORT = process.env.PORT || 4000
const ENV_FILE = resolve(REPO_ROOT, '.env.local')

// 从 .env.local 加载环境变量
if (existsSync(ENV_FILE)) {
  const envContent = readFileSync(ENV_FILE, 'utf8')
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim()
      const val = trimmed.slice(eqIdx + 1).trim()
      if (!process.env[key]) process.env[key] = val
    }
  }
  console.log(`Loaded env from ${ENV_FILE}`)
}

// 确保 GH_TOKEN 可用
if (!process.env.GH_TOKEN) {
  try {
    const { execSync: es } = await import('node:child_process')
    process.env.GH_TOKEN = es('gh auth token', { encoding: 'utf8', timeout: 5000 }).trim()
    console.log('GH_TOKEN auto-detected from gh CLI')
  } catch { /* gh CLI 不可用 */ }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
}

// SSE 连接管理
const sseClients = new Map() // runId → Set<response>
const pendingRuns = new Map() // runId → { loop, issue } — 等待客户端连接后才启动
const eventBuffers = new Map() // runId → [{event, data}] — 缓冲已发送的事件

// Pipeline 定义
const FULL_PIPELINE = [
  { stage: 'planner', label: 'Planner 方案', needsHuman: false },
  { stage: 'design-evaluator', label: '设计评估', needsHuman: false },
  { stage: '_human_gate', label: '人类确认方案', needsHuman: true, triggerLabel: 'status:plan-approved' },
  { stage: 'builder', label: 'Builder 实现', needsHuman: false },
  { stage: 'guardian', label: 'Guardian Review', needsHuman: false },
  { stage: 'implementation-evaluator', label: '实现评估', needsHuman: false },
  { stage: 'verification-evaluator', label: '验证评估', needsHuman: false },
]

// --- 工具函数 ---
function serveStatic(req, res) {
  let fp = req.url === '/' ? '/index.html' : req.url.split('?')[0]
  fp = resolve(DASHBOARD_DIR, '.' + fp)
  if (!fp.startsWith(DASHBOARD_DIR)) { res.writeHead(403); res.end('Forbidden'); return }
  if (!existsSync(fp)) { res.writeHead(404); res.end('Not found'); return }
  try {
    const ext = extname(fp)
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
    res.end(readFileSync(fp))
  } catch { res.writeHead(500); res.end('Error') }
}

function parseBody(req) {
  return new Promise(resolve => {
    let body = ''
    req.on('data', c => body += c)
    req.on('end', () => { try { resolve(JSON.parse(body)) } catch { resolve({}) } })
  })
}

function runGh(command, cwd = REPO_ROOT) {
  try {
    const stdout = execSync(command, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] })
    return { ok: true, output: stdout.trim() }
  } catch (err) {
    return { ok: false, output: err.stderr?.trim() || err.message }
  }
}

// --- 错误分类 ---
function classifyError(msg) {
  if (msg.includes('Rate limited') || msg.includes('429')) return { type: 'rate_limit', suggestion: 'API 限流，请等待 60 秒后重试', retryable: true }
  if (msg.includes('ETIMEDOUT') || msg.includes('timeout')) return { type: 'timeout', suggestion: '请求超时，正在自动重试…', retryable: true }
  if (msg.includes('ECONNRESET') || msg.includes('socket hang up')) return { type: 'connection', suggestion: '网络连接中断，正在自动重试…', retryable: true }
  if (msg.includes('401') || msg.includes('403')) return { type: 'auth', suggestion: 'API Key 无效或无权限，请检查配置', retryable: false }
  if (msg.includes('Not found') || msg.includes('404')) return { type: 'not_found', suggestion: '资源不存在，请检查 Issue/PR 是否已被删除', retryable: false }
  if (msg.includes('BLOCKED')) return { type: 'permission', suggestion: '操作被权限白名单拦截，需人工介入', retryable: false }
  return { type: 'unknown', suggestion: '未知错误，请查看日志或重试', retryable: true }
}

// --- 运行 Loop 并流式推送 ---
function runLoopWithSSE({ loop, issue, runId }) {
  const child = spawn('node', [
    resolve(__dirname, 'run-loop/run-loop.js'),
    '--loop', loop, '--issue', String(issue), '--json',
  ], { cwd: REPO_ROOT, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })

  const clients = sseClients.get(runId) || new Set()

  function broadcast(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of clients) {
      try { res.write(msg) } catch { clients.delete(res) }
    }
  }

  let buffer = ''
  child.stdout.on('data', chunk => {
    buffer += chunk.toString()
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const data = JSON.parse(line)
        // 缓冲事件（最多保留 200 条）
        const evBuffer = eventBuffers.get(runId) || []
        evBuffer.push({ data })
        if (evBuffer.length > 200) evBuffer.shift()
        eventBuffers.set(runId, evBuffer)

        clients.forEach(res => { try { res.write(`data: ${JSON.stringify(data)}\n\n`) } catch {} })
        if (data.type === 'error') broadcast('loop_error', data)
        if (data.type === 'retry') broadcast('loop_retry', data)
        if (data.type === 'complete') broadcast('loop_complete', data)
        if (data.type === 'fatal_error') broadcast('loop_fatal', data)
      } catch {}
    }
  })

  child.stderr.on('data', chunk => {
    clients.forEach(res => { try { res.write(`data: ${JSON.stringify({ type: 'stderr', text: chunk.toString() })}\n\n`) } catch {} })
  })

  child.on('close', code => {
    if (buffer.trim()) {
      try { const data = JSON.parse(buffer); clients.forEach(res => { try { res.write(`data: ${JSON.stringify(data)}\n\n`) } catch {} }) } catch {}
    }
    broadcast('run_done', { exitCode: code })
    // 30s 后清理 SSE 连接
    setTimeout(() => {
      for (const res of sseClients.get(runId) || []) { try { res.end() } catch {} }
      sseClients.delete(runId)
    }, 30000)
  })

  child.on('error', err => {
    broadcast('run_error', { message: err.message })
  })

  return child
}

// --- 自动推进 Pipeline ---
async function runAutoPipeline(issue, runId) {
  const results = []
  let stopped = false

  for (const step of FULL_PIPELINE) {
    if (stopped) break

    if (step.needsHuman) {
      // 检查人类是否已经贴了 label
      const labels = runGh(`gh issue view ${issue} --json labels --jq '.labels[].name'`)
      const hasLabel = labels.ok && labels.output.includes(step.triggerLabel)

      if (!hasLabel) {
        // 通知前端暂停等待人类
        const clients = sseClients.get(runId) || new Set()
        for (const res of clients) {
          try { res.write(`event: human_gate\ndata: ${JSON.stringify({ stage: step.stage, label: step.label, triggerLabel: step.triggerLabel, issue })}\n\n`) } catch {}
        }
        stopped = true
        break
      }
    } else {
      // 自动执行
      const clients = sseClients.get(runId) || new Set()
      for (const res of clients) {
        try { res.write(`event: stage_start\ndata: ${JSON.stringify({ stage: step.stage, label: step.label })}\n\n`) } catch {}
      }

      const result = await new Promise(resolve => {
        const child = spawn('node', [
          resolve(__dirname, 'run-loop/run-loop.js'),
          '--loop', step.stage, '--issue', String(issue), '--json',
        ], { cwd: REPO_ROOT, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })

        let buffer = '', lastResult = ''

        child.stdout.on('data', chunk => {
          buffer += chunk.toString()
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''
          for (const line of lines) {
            if (!line.trim()) continue
            try {
              const data = JSON.parse(line)
              const clients = sseClients.get(runId) || new Set()
              for (const res of clients) { try { res.write(`data: ${JSON.stringify({ ...data, pipelineStage: step.stage })}\n\n`) } catch {} }
              if (data.type === 'complete') lastResult = data.result || ''
            } catch {}
          }
        })

        child.on('close', code => {
          results.push({ stage: step.stage, exitCode: code, result: lastResult })
          const clients = sseClients.get(runId) || new Set()
          for (const res of clients) {
            try { res.write(`event: stage_done\ndata: ${JSON.stringify({ stage: step.stage, exitCode: code, result: lastResult })}\n\n`) } catch {}
          }
          if (code === 2 || lastResult.includes('NEEDS_HUMAN')) {
            for (const res of sseClients.get(runId) || []) {
              try { res.write(`event: pipeline_paused\ndata: ${JSON.stringify({ reason: 'needs_human', stage: step.stage })}\n\n`) } catch {}
            }
            resolve({ stopped: true })
          } else {
            resolve({ stopped: false })
          }
        })

        child.on('error', err => resolve({ stopped: true, error: err.message }))
      })

      if (result.stopped) { stopped = true; break }
    }
  }

  // 完成
  const clients = sseClients.get(runId) || new Set()
  for (const res of clients) {
    try { res.write(`event: pipeline_done\ndata: ${JSON.stringify({ results, stopped })}\n\n`) } catch {}
    try { res.end() } catch {}
  }
}

// --- HTTP Server ---
import { createServer } from 'node:http'
const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }

  const url = new URL(req.url, 'http://localhost')

  // --- SSE 流 ---
  if (url.pathname.startsWith('/api/loop/stream/')) {
    const runId = url.pathname.split('/').pop()
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache', Connection: 'keep-alive',
    })
    res.write(`data: ${JSON.stringify({ type: 'connected', runId })}\n\n`)

    if (!sseClients.has(runId)) sseClients.set(runId, new Set())
    sseClients.get(runId).add(res)

    // 重放已缓冲的事件
    const buffered = eventBuffers.get(runId) || []
    for (const ev of buffered) {
      if (ev.event) res.write(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`)
      else res.write(`data: ${JSON.stringify(ev.data)}\n\n`)
    }

    // 如果有等待中的 run，启动它
    if (pendingRuns.has(runId)) {
      const { loop, issue } = pendingRuns.get(runId)
      pendingRuns.delete(runId)
      runLoopWithSSE({ loop, issue, runId })
    }

    req.on('close', () => {
      const clients = sseClients.get(runId)
      if (clients) { clients.delete(res); if (clients.size === 0) sseClients.delete(runId) }
    })
    return
  }

  // --- API 路由 ---
  if (req.url?.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json')

    if (url.pathname === '/api/health') {
      return res.end(JSON.stringify({ ok: true, time: new Date().toISOString() }))
    }

    // 运行单个 Loop（延迟执行，等 SSE 客户端连接后再启动）
    if (url.pathname === '/api/loop/run' && req.method === 'POST') {
      const body = await parseBody(req)
      const { loop, issue } = body
      if (!loop || !issue) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing loop or issue' })) }
      const runId = randomUUID()
      pendingRuns.set(runId, { loop, issue })
      eventBuffers.set(runId, [])
      // 10s 超时：如果没客户端连接，直接启动
      setTimeout(() => {
        if (pendingRuns.has(runId)) {
          pendingRuns.delete(runId)
          runLoopWithSSE({ loop, issue, runId })
        }
      }, 10000)
      return res.end(JSON.stringify({ ok: true, runId, message: `${loop} ready for #${issue}` }))
    }

    // 一键全流程自动推进
    if (url.pathname === '/api/pipeline/auto' && req.method === 'POST') {
      const body = await parseBody(req)
      const { issue } = body
      if (!issue) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing issue' })) }
      const runId = randomUUID()
      res.end(JSON.stringify({ ok: true, runId, message: `Pipeline started for #${issue}` }))
      // 异步执行 pipeline
      runAutoPipeline(issue, runId)
      return
    }

    // 确认人类 Gate（继续 pipeline）
    if (url.pathname === '/api/pipeline/continue' && req.method === 'POST') {
      const body = await parseBody(req)
      const { issue, runId } = body
      if (!issue || !runId) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing issue or runId' })) }

      // 从 human gate 之后继续
      const gateIdx = FULL_PIPELINE.findIndex(s => s.needsHuman)
      const remaining = FULL_PIPELINE.slice(gateIdx + 1)
      res.end(JSON.stringify({ ok: true, message: `Pipeline continuing from human gate for #${issue}` }))

      // 异步继续执行
      runRemainingPipeline(issue, runId, remaining)
      return
    }

    // 标签管理
    if (url.pathname === '/api/label/add' && req.method === 'POST') {
      const { issue, label } = await parseBody(req)
      if (!issue || !label) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing issue or label' })) }
      const result = runGh(`gh issue edit ${issue} --add-label "${label}"`)
      res.writeHead(result.ok ? 200 : 500)
      return res.end(JSON.stringify(result))
    }
    if (url.pathname === '/api/label/remove' && req.method === 'POST') {
      const { issue, label } = await parseBody(req)
      if (!issue || !label) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing issue or label' })) }
      const result = runGh(`gh issue edit ${issue} --remove-label "${label}"`)
      res.writeHead(result.ok ? 200 : 500)
      return res.end(JSON.stringify(result))
    }

    // 创建 Issue
    if (url.pathname === '/api/issue/create' && req.method === 'POST') {
      const { title, description } = await parseBody(req)
      if (!title) { res.writeHead(400); return res.end(JSON.stringify({ ok: false, error: 'Missing title' })) }
      const tmpFile = `/tmp/gh-issue-body-${Date.now()}.md`
      writeFileSync(tmpFile, description || '', 'utf8')
      const result = runGh(`gh issue create --title "${title.replace(/"/g, '\\"')}" --body-file "${tmpFile}" --label demo --label "status:backlog"`)
      res.writeHead(result.ok ? 201 : 500)
      return res.end(JSON.stringify(result))
    }

    // 错误诊断
    if (url.pathname === '/api/error/diagnose' && req.method === 'POST') {
      const { message } = await parseBody(req)
      const diagnosis = classifyError(message || '')
      return res.end(JSON.stringify({ ok: true, diagnosis }))
    }

    res.writeHead(404)
    return res.end(JSON.stringify({ error: 'Not found' }))
  }

  serveStatic(req, res)
})

// 继续 pipeline 剩余步骤
async function runRemainingPipeline(issue, runId, steps) {
  for (const step of steps) {
    const clients = sseClients.get(runId) || new Set()
    for (const res of clients) {
      try { res.write(`event: stage_start\ndata: ${JSON.stringify({ stage: step.stage, label: step.label })}\n\n`) } catch {}
    }

    const result = await new Promise(resolve => {
      const child = spawn('node', [
        resolve(__dirname, 'run-loop/run-loop.js'),
        '--loop', step.stage, '--issue', String(issue), '--json',
      ], { cwd: REPO_ROOT, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })

      let buffer = '', lastResult = ''
      child.stdout.on('data', chunk => {
        buffer += chunk.toString()
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const data = JSON.parse(line)
            for (const res of (sseClients.get(runId) || new Set())) {
              try { res.write(`data: ${JSON.stringify({ ...data, pipelineStage: step.stage })}\n\n`) } catch {}
            }
            if (data.type === 'complete') lastResult = data.result || ''
          } catch {}
        }
      })
      child.on('close', code => {
        for (const res of (sseClients.get(runId) || new Set())) {
          try { res.write(`event: stage_done\ndata: ${JSON.stringify({ stage: step.stage, exitCode: code, result: lastResult })}\n\n`) } catch {}
        }
        resolve(code === 2 || lastResult.includes('NEEDS_HUMAN'))
      })
      child.on('error', () => resolve(true))
    })

    if (result) break
  }

  const clients = sseClients.get(runId) || new Set()
  for (const res of clients) {
    try { res.write(`event: pipeline_done\ndata: ${JSON.stringify({})}\n\n`) } catch {}
    try { res.end() } catch {}
  }
}

server.listen(PORT, () => {
  console.log(`Loop Engineering Console → http://localhost:${PORT}`)
})
