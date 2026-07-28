#!/usr/bin/env node
// Loop Engineering 通用 Agent Runner —— 模型无关
// 用法: node scripts/run-loop/run-loop.js --loop <type> --issue <number> [--json]

import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..')

import { LOOP_CONFIG, buildSystemPrompt } from './config.js'
import { detectProvider } from './providers/registry.js'
import { getToolsForLoop } from './tools/registry.js'
import { executeBash } from './tools/bash.js'
import { readFile } from './tools/file-read.js'
import { writeFile } from './tools/file-write.js'
import { editFile } from './tools/file-edit.js'

let jsonMode = false
function emit(type, data = {}) {
  if (jsonMode) process.stdout.write(JSON.stringify({ type, ...data, ts: Date.now() }) + '\n')
}
function log(msg) { if (!jsonMode) console.log(msg) }

function parseArgs() {
  const args = process.argv.slice(2)
  const o = { loop: '', issue: '', provider: '' }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--loop' && args[i + 1]) o.loop = args[++i]
    else if (args[i] === '--issue' && args[i + 1]) o.issue = args[++i]
    else if (args[i] === '--provider' && args[i + 1]) o.provider = args[++i]
    else if (args[i] === '--json') jsonMode = true
  }
  if (!o.loop || !o.issue) { console.error('Usage: run-loop.js --loop <type> --issue <n> [--json]'); process.exit(1) }
  return o
}

function loadPrompt(loopType, issueNumber) {
  const config = LOOP_CONFIG[loopType]
  if (!config) { console.error(`Unknown: ${loopType}`); process.exit(1) }
  const p = resolve(REPO_ROOT, config.promptFile)
  if (!existsSync(p)) { console.error(`Not found: ${p}`); process.exit(1) }
  return { prompt: readFileSync(p, 'utf8').replace(/\{\{ISSUE_NUMBER\}\}/g, issueNumber), config }
}

async function executeTool(toolCall, loopConfig) {
  const { name, arguments: args } = toolCall
  const cwd = REPO_ROOT
  try {
    switch (name) {
      case 'read_file': return readFile(args.file_path, cwd)
      case 'write_file': return writeFile(args.file_path, args.content, cwd)
      case 'edit_file': return editFile(args.file_path, args.old_string, args.new_string, cwd)
      case 'grep': {
        const p = args.pattern.replace(/'/g, "'\\''"); const sp = args.path || '.'
        try { const o = execSync(`grep -rn --include='*.js' --include='*.json' --include='*.md' --include='*.html' --include='*.yml' --include='*.sh' '${p}' ${sp}`, { cwd, timeout: 30000, maxBuffer: 5*1024*1024, encoding: 'utf8' }); return o.trim() || '(no matches)'
        } catch (e) { return e.status === 1 ? '(no matches)' : `grep error: ${e.message}` }
      }
      case 'glob': {
        try { const o = execSync(`find . -path "${args.pattern}" -not -path '*/node_modules/*' -not -path '*/.git/*' | head -50`, { cwd, timeout: 10000, maxBuffer: 1024*1024, encoding: 'utf8' }); return o.trim() || '(no matches)'
        } catch (e) { return `glob error: ${e.message}` }
      }
      case 'run_bash': {
        const r = executeBash(args.command, loopConfig.allowedBash, cwd)
        const parts = []
        if (r.stdout) parts.push(r.stdout)
        if (r.stderr) parts.push(`[stderr] ${r.stderr}`)
        if (r.exitCode !== 0) parts.push(`[exit: ${r.exitCode}]`)
        return parts.join('\n') || '(ok)'
      }
      default: return `Unknown tool: ${name}`
    }
  } catch (e) { return `Tool error: ${e.message}` }
}

function buildLogMarkdown(optsLoop, provider, iterations, totalTokens, finalResult, status) {
  const emoji = status === 'SUCCESS' ? '✅' : status === 'NEEDS_HUMAN' ? '🟡' : '❌'
  const now = new Date().toISOString()
  let md = `<!-- loop-log:${optsLoop} -->\n<details open>\n<summary>${optsLoop} · ${iterations.length}轮 · ${totalTokens}tokens · ${emoji} ${status} · ${now}</summary>\n\n| 项目 | 值 |\n|---|---|\n| Loop | ${optsLoop} |\n| Provider | ${provider.name}/${provider.model} |\n| 总轮次 | ${iterations.length} |\n| Token | ${totalTokens} |\n| 状态 | ${status} |\n\n---\n\n`
  for (const iter of iterations) {
    md += `### 轮次 ${iter.n}\n`
    if (iter.thought) md += `<blockquote>${escMd(iter.thought.slice(0,500))}${iter.thought.length>500?'...':''}</blockquote>\n\n`
    if (iter.tools?.length) {
      for (const tc of iter.tools) {
        md += `<details><summary><code>${tc.name}</code> ${escMd(JSON.stringify(tc.args).slice(0,200))}</summary>\n\n\`\`\`\n${tc.result.slice(0,3000)}${tc.result.length>3000?'\n...(truncated)':''}\n\`\`\`\n</details>\n\n`
      }
    }
  }
  return md + '</details>'
}
function escMd(s) { return s.replace(/</g,'&lt;').replace(/>/g,'&gt;') }

function writeLogComment(issueNumber, markdown) {
  const logMarker = markdown.match(/<!-- loop-log:([\w-]+) -->/)?.[1]
  if (!logMarker) return
  try {
    const tmpFile = `/tmp/loop-log-${logMarker}-${issueNumber}.md`
    writeFileSync(tmpFile, markdown, 'utf8')
    execSync(`gh issue comment ${issueNumber} --body-file "${tmpFile}"`, { encoding: 'utf8', timeout: 15000, cwd: REPO_ROOT })
    log(`Log comment posted`)
  } catch (e) { log(`Log comment failed: ${e.message}`) }
}

// --- 检测是否应重试的错误 ---
function isRetryableError(errMsg, iteration) {
  const retryable = ['ETIMEDOUT', 'ECONNRESET', 'rate limit', '429', '503', 'timeout', 'socket hang up']
  return retryable.some(p => errMsg.toLowerCase().includes(p.toLowerCase())) && iteration < 3
}

async function main() {
  const opts_ = parseArgs()
  const { prompt, config } = loadPrompt(opts_.loop, opts_.issue)

  emit('start', { loop: opts_.loop, issue: parseInt(opts_.issue) })
  log(`=== Loop Runner: ${opts_.loop} #${opts_.issue} ===`)

  if (opts_.provider) process.env.LOOP_PROVIDER = opts_.provider
  const provider = detectProvider()
  emit('provider', { name: provider.name, model: provider.model })
  log(`Provider: ${provider.name}/${provider.model}`)

  const tools = getToolsForLoop(opts_.loop)
  const systemPrompt = buildSystemPrompt(opts_.loop, opts_.issue)
  const messages = [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }]

  let iteration = 0, finalResult = '', totalTokens = 0, status = 'COMPLETED'
  const runLog = [], retries = new Map()

  while (iteration < config.maxIterations) {
    iteration++
    const logEntry = { n: iteration, thought: '', tools: [] }
    log(`\n--- Iteration ${iteration}/${config.maxIterations} ---`)

    try {
      const response = await provider.chat(messages, tools)
      if (response.text) {
        logEntry.thought = response.text
        log(`[${provider.name}] ${response.text.slice(0, 200)}${response.text.length > 200 ? '...' : ''}`)
      }
      if (response.usage) totalTokens += response.usage.total_tokens || response.usage.input_tokens + response.usage.output_tokens || 0

      const assistantMsg = { role: 'assistant', content: response.text || '' }
      if (response.toolCalls?.length) {
        assistantMsg.tool_calls = response.toolCalls.map(tc => ({
          id: tc.id, type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        }))
      }
      messages.push(assistantMsg)

      // 无工具调用 = 完成
      if (!response.toolCalls?.length) {
        finalResult = response.text
        emit('complete_pre', { iterations: iteration, tokens: totalTokens })
        break
      }

      // 执行工具
      log(`Tools: ${response.toolCalls.map(tc => tc.name).join(', ')}`)
      for (const tc of response.toolCalls) {
        emit('tool_start', { name: tc.name, args: tc.arguments })
        log(`  -> ${tc.name}(${JSON.stringify(tc.arguments).slice(0, 80)})`)

        const result = await executeTool(tc, config)
        log(`  <- ${result.slice(0, 150)}${result.length > 150 ? '...' : ''}`)

        emit('tool_done', { name: tc.name, result: result.slice(0, 3000) })
        logEntry.tools.push({ name: tc.name, args: tc.arguments, result })

        messages.push({ role: 'tool', tool_call_id: tc.id, content: result })
      }
      // 重置该迭代的 retry 计数
      retries.clear()
    } catch (err) {
      log(`Error itr ${iteration}: ${err.message}`)
      emit('error', { iteration, message: err.message, retryable: isRetryableError(err.message, iteration) })

      // 可重试错误：自动重试一次
      const retryCount = retries.get(iteration) || 0
      if (isRetryableError(err.message, iteration) && retryCount < 2) {
        retries.set(iteration, retryCount + 1)
        log(`Retrying (${retryCount + 1}/2)…`)
        emit('retry', { iteration, attempt: retryCount + 1 })
        messages.push({ role: 'user', content: `An error occurred: ${err.message}. Please retry from where you left off.` })
        continue
      }

      const lastMsg = messages[messages.length - 1]
      if (lastMsg?.content?.includes('NEEDS_HUMAN') || lastMsg?.content?.includes('DONE:')) {
        finalResult = lastMsg.content; break
      }
      // 不可重试：标记 needs-human
      finalResult = `NEEDS_HUMAN: ${err.message}`
      status = 'NEEDS_HUMAN'
      emit('fatal_error', { message: err.message, suggestion: 'API 调用失败，请检查 API Key 或网络连接' })
      break
    }
    runLog.push(logEntry)
  }

  if (iteration >= config.maxIterations) {
    finalResult = 'NEEDS_HUMAN: Max iterations exceeded'
    status = 'NEEDS_HUMAN'
    emit('max_iterations', { iterations: iteration })
  }

  // 判断状态
  if (!status || status === 'COMPLETED') {
    status = finalResult.includes('NEEDS_HUMAN') ? 'NEEDS_HUMAN'
      : (finalResult.includes('PLAN_POSTED') || finalResult.includes('PR_CREATED') || finalResult.includes('APPROVED')
        || finalResult.includes('CHANGES_REQUESTED') || finalResult.includes('DIAGNOSED') || finalResult.includes('FIX_PUSHED')
        || finalResult.includes('DESIGN_PASSED') || finalResult.includes('REQ_PASSED') || finalResult.includes('IMPL_PASSED')
        || finalResult.includes('VERIFIED') || finalResult.includes('GAPS_FOUND')) ? 'SUCCESS' : 'COMPLETED'
  }

  log(`\n=== ${status}: ${finalResult?.slice(0,200) || ''}`)
  emit('complete', { result: finalResult?.slice(0, 300) || '', status, iterations: iteration, tokens: totalTokens })

  // 写入日志
  try {
    const logMd = buildLogMarkdown(opts_.loop, provider, runLog, totalTokens, finalResult, status)
    writeLogComment(opts_.issue, logMd)
    emit('log_written', {})
  } catch (e) { log(`Log write error: ${e.message}`) }

  process.exit(status === 'SUCCESS' ? 0 : status === 'NEEDS_HUMAN' ? 2 : 1)
}

main().catch(err => {
  emit('fatal_error', { message: err.message })
  console.error('Fatal:', err.message)
  process.exit(1)
})
