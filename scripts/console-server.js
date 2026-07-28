#!/usr/bin/env node
// Loop Engineering Console Server
// 提供仪表板静态文件 + 写操作 API 代理（触达 Loop、修改标签等）

import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync, spawn } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DASHBOARD_DIR = resolve(REPO_ROOT, 'dashboard')
const PORT = process.env.PORT || 4000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

// 简单的路由
function serveStatic(req, res) {
  let filePath = req.url === '/' ? '/index.html' : req.url.split('?')[0]
  filePath = resolve(DASHBOARD_DIR, '.' + filePath)

  // 安全检查
  if (!filePath.startsWith(DASHBOARD_DIR)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }

  if (!existsSync(filePath)) {
    res.writeHead(404)
    res.end('Not found')
    return
  }

  const ext = extname(filePath)
  const mime = MIME[ext] || 'application/octet-stream'

  try {
    const content = readFileSync(filePath)
    res.writeHead(200, { 'Content-Type': mime })
    res.end(content)
  } catch (err) {
    res.writeHead(500)
    res.end('Internal error')
  }
}

// JSON body 解析
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', c => (body += c))
    req.on('end', () => {
      try { resolve(JSON.parse(body)) } catch { resolve({}) }
    })
    req.on('error', reject)
  })
}

// 执行 gh 命令
function runGh(command, cwd = REPO_ROOT) {
  try {
    const stdout = execSync(command, { cwd, encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] })
    return { ok: true, output: stdout.trim() }
  } catch (err) {
    return { ok: false, output: err.stderr?.trim() || err.message }
  }
}

// 异步运行 Loop（后台执行，写入 Issue 日志）
function runLoopAsync(opts) {
  const child = spawn('node', [
    resolve(__dirname, 'run-loop/run-loop.js'),
    '--loop', opts.loop,
    '--issue', String(opts.issue),
  ], {
    cwd: REPO_ROOT,
    env: { ...process.env },
    stdio: 'pipe',
  })

  let output = ''
  child.stdout.on('data', d => { output += d.toString() })
  child.stderr.on('data', d => { output += d.toString() })

  child.on('close', (code) => {
    console.log(`Loop ${opts.loop} #${opts.issue} exited with ${code}`)
  })

  return child
}

// API 路由
async function handleAPI(req, res) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url, 'http://localhost')

  // 健康检查
  if (url.pathname === '/api/health') {
    res.writeHead(200)
    res.end(JSON.stringify({ ok: true, time: new Date().toISOString() }))
    return
  }

  // 添加 Label
  if (url.pathname === '/api/label/add' && req.method === 'POST') {
    const body = await parseBody(req)
    const { issue, label } = body
    if (!issue || !label) {
      res.writeHead(400)
      res.end(JSON.stringify({ ok: false, error: 'Missing issue or label' }))
      return
    }
    const result = runGh(`gh issue edit ${issue} --add-label "${label}"`)
    res.writeHead(result.ok ? 200 : 500)
    res.end(JSON.stringify(result))
    return
  }

  // 移除 Label
  if (url.pathname === '/api/label/remove' && req.method === 'POST') {
    const body = await parseBody(req)
    const { issue, label } = body
    if (!issue || !label) {
      res.writeHead(400)
      res.end(JSON.stringify({ ok: false, error: 'Missing issue or label' }))
      return
    }
    const result = runGh(`gh issue edit ${issue} --remove-label "${label}"`)
    res.writeHead(result.ok ? 200 : 500)
    res.end(JSON.stringify(result))
    return
  }

  // 创建 Issue
  if (url.pathname === '/api/issue/create' && req.method === 'POST') {
    const body = await parseBody(req)
    const { title, description } = body
    if (!title) {
      res.writeHead(400)
      res.end(JSON.stringify({ ok: false, error: 'Missing title' }))
      return
    }
    // 用临时文件避免 shell 转义问题
    const tmpFile = `/tmp/gh-issue-body-${Date.now()}.md`
    writeFileSync(tmpFile, (description || ''), 'utf8')
    const escapedTitle = title.replace(/"/g, '\\"')
    const result = runGh(`gh issue create --title "${escapedTitle}" --body-file "${tmpFile}" --label demo --label "status:backlog"`)
    res.writeHead(result.ok ? 201 : 500)
    res.end(JSON.stringify(result.ok ? { ok: true, output: result.output, url: result.output } : result))
    return
  }

  // 运行 Loop
  if (url.pathname === '/api/loop/run' && req.method === 'POST') {
    const body = await parseBody(req)
    const { loop, issue } = body
    if (!loop || !issue) {
      res.writeHead(400)
      res.end(JSON.stringify({ ok: false, error: 'Missing loop or issue' }))
      return
    }
    runLoopAsync({ loop, issue })
    res.writeHead(202)
    res.end(JSON.stringify({ ok: true, message: `Loop ${loop} started for issue #${issue}`, status: 'running' }))
    return
  }

  res.writeHead(404)
  res.end(JSON.stringify({ error: 'Not found' }))
}

// 启动服务
const server = createServer((req, res) => {
  if (req.url?.startsWith('/api/')) {
    handleAPI(req, res)
  } else {
    serveStatic(req, res)
  }
})

server.listen(PORT, () => {
  console.log(`Loop Engineering Console → http://localhost:${PORT}`)
  console.log(`API: http://localhost:${PORT}/api/health`)
  console.log(`Dashboard: ${DASHBOARD_DIR}`)
})
