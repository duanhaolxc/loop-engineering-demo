#!/usr/bin/env node
// Loop Engineering 通用 Agent Runner —— 模型无关
// 用法: node scripts/run-loop/run-loop.js --loop <type> --issue <number>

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

// --- 参数解析 ---
function parseArgs() {
  const args = process.argv.slice(2)
  const opts = { loop: '', issue: '', provider: '' }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--loop' && args[i + 1]) opts.loop = args[++i]
    else if (args[i] === '--issue' && args[i + 1]) opts.issue = args[++i]
    else if (args[i] === '--provider' && args[i + 1]) opts.provider = args[++i]
  }
  if (!opts.loop || !opts.issue) {
    console.error('Usage: node run-loop.js --loop <planner|builder|guardian|diagnostic-evaluator> --issue <number> [--provider <name>]')
    process.exit(1)
  }
  return opts
}

// --- 读取 Loop 契约 Prompt ---
function loadPrompt(loopType, issueNumber) {
  const config = LOOP_CONFIG[loopType]
  if (!config) {
    console.error(`Unknown loop type: ${loopType}. Available: ${Object.keys(LOOP_CONFIG).join(', ')}`)
    process.exit(1)
  }
  const promptPath = resolve(REPO_ROOT, config.promptFile)
  if (!existsSync(promptPath)) {
    console.error(`Prompt file not found: ${promptPath}`)
    process.exit(1)
  }
  let prompt = readFileSync(promptPath, 'utf8')
  prompt = prompt.replace(/\{\{ISSUE_NUMBER\}\}/g, issueNumber)
  return { prompt, config }
}

// --- 工具执行 ---
async function executeTool(toolCall, loopConfig) {
  const { name, arguments: args } = toolCall
  const cwd = REPO_ROOT
  try {
    switch (name) {
      case 'read_file': return readFile(args.file_path, cwd)
      case 'write_file': return writeFile(args.file_path, args.content, cwd)
      case 'edit_file': return editFile(args.file_path, args.old_string, args.new_string, cwd)
      case 'grep': {
        const pattern = args.pattern.replace(/'/g, "'\\''")
        const searchPath = args.path || '.'
        try {
          const stdout = execSync(`grep -rn --include='*.js' --include='*.json' --include='*.md' --include='*.html' --include='*.yml' --include='*.sh' '${pattern}' ${searchPath}`, {
            cwd, timeout: 30000, maxBuffer: 5 * 1024 * 1024, encoding: 'utf8',
          })
          return stdout.trim() || '(no matches)'
        } catch (err) {
          if (err.status === 1) return '(no matches)'
          return `grep error: ${err.message}`
        }
      }
      case 'glob': {
        try {
          const stdout = execSync(`find . -path "${args.pattern}" -not -path '*/node_modules/*' -not -path '*/.git/*' | head -50`, {
            cwd, timeout: 10000, maxBuffer: 1024 * 1024, encoding: 'utf8',
          })
          return stdout.trim() || '(no matches)'
        } catch (err) {
          return `glob error: ${err.message}`
        }
      }
      case 'run_bash': {
        const result = executeBash(args.command, loopConfig.allowedBash, cwd)
        const parts = []
        if (result.stdout) parts.push(result.stdout)
        if (result.stderr) parts.push(`[stderr] ${result.stderr}`)
        if (result.exitCode !== 0) parts.push(`[exit code: ${result.exitCode}]`)
        return parts.join('\n') || '(command completed with no output)'
      }
      default:
        return `Unknown tool: ${name}`
    }
  } catch (err) {
    return `Tool execution error: ${err.message}`
  }
}

// --- 构建 Markdown 日志 ---
function buildLogMarkdown(opts, provider, iterations, totalTokens, finalResult, status) {
  const statusEmoji = status === 'SUCCESS' ? '✅' : status === 'NEEDS_HUMAN' ? '🟡' : '❌'
  const now = new Date().toISOString()

  let md = `<!-- loop-log:${opts.loop} -->\n`
  md += `<details open>\n`
  md += `<summary>${opts.loop} 执行日志 · ${iterations.length} 轮 · ${totalTokens} tokens · ${statusEmoji} ${status} · ${now}</summary>\n\n`
  md += `| 项目 | 值 |\n|---|---|\n`
  md += `| Loop | ${opts.loop} |\n`
  md += `| Issue | #${opts.issue} |\n`
  md += `| Provider | ${provider.name} / ${provider.model} |\n`
  md += `| 总轮次 | ${iterations.length} |\n`
  md += `| 总 Token | ${totalTokens} |\n`
  md += `| 状态 | ${status} |\n\n`
  md += `---\n\n`

  for (const iter of iterations) {
    md += `### 轮次 ${iter.n}\n`
    if (iter.thought) {
      md += `<blockquote>${escMd(iter.thought.slice(0, 500))}${iter.thought.length > 500 ? '...' : ''}</blockquote>\n\n`
    }
    if (iter.tools && iter.tools.length > 0) {
      for (const tc of iter.tools) {
        const argsStr = JSON.stringify(tc.args).slice(0, 200)
        md += `<details><summary><code>${tc.name}</code> ${escMd(argsStr)}</summary>\n\n`
        md += `\`\`\`\n${tc.result.slice(0, 3000)}${tc.result.length > 3000 ? '\n...(truncated)' : ''}\n\`\`\`\n`
        md += `</details>\n\n`
      }
    }
  }

  md += `</details>`
  return md
}

function escMd(s) {
  return s.replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// --- 写入日志评论到 Issue ---
function writeLogComment(issueNumber, markdown) {
  // 查找已有日志评论（同 loop 类型），更新它；否则创建新的
  const logMarker = markdown.match(/<!-- loop-log:(\w[-\w]*) -->/)?.[1]
  if (!logMarker) return

  try {
    // 查找已有评论
    const existingJson = execSync(
      `gh issue view ${issueNumber} --json comments --jq '[.comments[] | select(.body | contains("<!-- loop-log:${logMarker} -->"))] | last | .id'`,
      { encoding: 'utf8', timeout: 10000, cwd: REPO_ROOT }
    ).trim()

    if (existingJson && existingJson !== 'null') {
      // 更新已有评论
      const tmpFile = `/tmp/loop-log-${logMarker}-${issueNumber}.md`
      writeFileSync(tmpFile, markdown, 'utf8')
      // gh api 不支持直接编辑 comment body，用 delete + create
      // 简化方案：直接创建新评论（覆盖旧日志）
    }
  } catch {
    // 无已有评论，创建新的
  }

  try {
    const tmpFile = `/tmp/loop-log-${logMarker}-${issueNumber}.md`
    writeFileSync(tmpFile, markdown, 'utf8')
    execSync(`gh issue comment ${issueNumber} --body-file "${tmpFile}"`, {
      encoding: 'utf8', timeout: 15000, cwd: REPO_ROOT,
    })
    console.log(`Log comment posted to Issue #${issueNumber}`)
  } catch (err) {
    console.warn(`Failed to post log comment: ${err.message}`)
  }
}

// --- 主循环 ---
async function main() {
  const opts = parseArgs()
  const { prompt, config } = loadPrompt(opts.loop, opts.issue)

  console.log(`=== Loop Runner ===`)
  console.log(`Loop: ${opts.loop}`)
  console.log(`Issue: #${opts.issue}`)
  console.log(`Max iterations: ${config.maxIterations}`)

  if (opts.provider) process.env.LOOP_PROVIDER = opts.provider
  const provider = detectProvider()
  console.log(`Provider: ${provider.name} / ${provider.model}`)

  const tools = getToolsForLoop(opts.loop)
  console.log(`Tools: ${tools.map(t => t.function.name).join(', ')}`)

  const systemPrompt = buildSystemPrompt(opts.loop, opts.issue)
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: prompt },
  ]

  let iteration = 0
  let finalResult = ''
  let totalTokens = 0
  const runLog = [] // 结构化日志

  while (iteration < config.maxIterations) {
    iteration++
    const logEntry = { n: iteration, thought: '', tools: [] }
    console.log(`\n--- Iteration ${iteration}/${config.maxIterations} ---`)

    try {
      const response = await provider.chat(messages, tools)

      if (response.text) {
        logEntry.thought = response.text
        console.log(`[${provider.name}] ${response.text.slice(0, 300)}${response.text.length > 300 ? '...' : ''}`)
      }

      if (response.usage) {
        totalTokens += response.usage.total_tokens || response.usage.input_tokens + response.usage.output_tokens || 0
      }

      const assistantMsg = { role: 'assistant', content: response.text || '' }

      if (response.toolCalls && response.toolCalls.length > 0) {
        assistantMsg.tool_calls = response.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        }))
      }

      messages.push(assistantMsg)

      // 无工具调用 = 完成
      if (!response.toolCalls || response.toolCalls.length === 0) {
        finalResult = response.text
        console.log('\n=== Loop Complete ===')
        break
      }

      // 执行工具
      console.log(`Tool calls: ${response.toolCalls.map(tc => tc.name).join(', ')}`)
      for (const tc of response.toolCalls) {
        const argsPreview = JSON.stringify(tc.arguments).slice(0, 80)
        console.log(`  -> ${tc.name}(${argsPreview})`)
        const result = await executeTool(tc, config)
        const preview = result.slice(0, 200)
        console.log(`  <- ${preview}${result.length > 200 ? '...' : ''}`)

        logEntry.tools.push({ name: tc.name, args: tc.arguments, result })

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: result,
        })
      }
    } catch (err) {
      console.error(`Error at iteration ${iteration}: ${err.message}`)
      const lastMsg = messages[messages.length - 1]
      if (lastMsg?.content?.includes('NEEDS_HUMAN') || lastMsg?.content?.includes('DONE:')) {
        finalResult = lastMsg.content
        break
      }
      if (iteration < config.maxIterations) {
        console.log('Retrying...')
        messages.push({ role: 'user', content: `Error occurred: ${err.message}. Please continue or report NEEDS_HUMAN if blocked.` })
      }
    }

    runLog.push(logEntry)
  }

  if (iteration >= config.maxIterations) {
    console.log('\n=== Max iterations reached ===')
    finalResult = 'NEEDS_HUMAN: Max iterations exceeded'
  }

  console.log('\n=== FINAL RESULT ===')
  console.log(finalResult || '(no output)')

  // 判断状态
  let status = 'COMPLETED'
  if (finalResult.includes('NEEDS_HUMAN')) status = 'NEEDS_HUMAN'
  else if (finalResult.includes('DONE:') || finalResult.includes('PLAN_POSTED') || finalResult.includes('PR_CREATED')
    || finalResult.includes('APPROVED') || finalResult.includes('CHANGES_REQUESTED') || finalResult.includes('DIAGNOSED')
    || finalResult.includes('FIX_PUSHED') || finalResult.includes('DESIGN_PASSED') || finalResult.includes('REQ_PASSED')
    || finalResult.includes('IMPL_PASSED') || finalResult.includes('VERIFIED') || finalResult.includes('GAPS_FOUND')) {
    status = 'SUCCESS'
  }

  console.log(`STATUS: ${status}`)
  console.log(`Iterations: ${iteration}`)
  console.log(`Tokens: ${totalTokens}`)

  // 写入日志评论
  console.log('\n--- Writing log to Issue ---')
  const logMd = buildLogMarkdown(opts, provider, runLog, totalTokens, finalResult, status)
  writeLogComment(opts.issue, logMd)

  process.exit(status === 'SUCCESS' ? 0 : status === 'NEEDS_HUMAN' ? 2 : 1)
}

main().catch(err => {
  console.error('Fatal error:', err.message)
  process.exit(1)
})
