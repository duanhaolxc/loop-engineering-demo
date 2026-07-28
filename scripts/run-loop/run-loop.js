#!/usr/bin/env node
// Loop Engineering 通用 Agent Runner —— 模型无关
// 用法: node scripts/run-loop/run-loop.js --loop <type> --issue <number>

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..')

// --- 动态导入（ESM compatible）---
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
  // 替换占位符
  prompt = prompt.replace(/\{\{ISSUE_NUMBER\}\}/g, issueNumber)
  return { prompt, config }
}

// --- 工具执行 ---
async function executeTool(toolCall, loopConfig) {
  const { name, arguments: args } = toolCall
  const cwd = REPO_ROOT

  try {
    switch (name) {
      case 'read_file': {
        const result = readFile(args.file_path, cwd)
        return result
      }
      case 'write_file': {
        const result = writeFile(args.file_path, args.content, cwd)
        return result
      }
      case 'edit_file': {
        const result = editFile(args.file_path, args.old_string, args.new_string, cwd)
        return result
      }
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

// --- 主循环 ---
async function main() {
  const opts = parseArgs()
  const { prompt, config } = loadPrompt(opts.loop, opts.issue)

  console.log(`=== Loop Runner ===`)
  console.log(`Loop: ${opts.loop}`)
  console.log(`Issue: #${opts.issue}`)
  console.log(`Max iterations: ${config.maxIterations}`)

  // Provider
  if (opts.provider) process.env.LOOP_PROVIDER = opts.provider
  const provider = detectProvider()
  console.log(`Provider: ${provider.name} / ${provider.model}`)

  // 工具
  const tools = getToolsForLoop(opts.loop)
  console.log(`Tools: ${tools.map(t => t.function.name).join(', ')}`)

  // 构建消息
  const systemPrompt = buildSystemPrompt(opts.loop, opts.issue)
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: prompt },
  ]

  // 对话循环
  let iteration = 0
  let finalResult = ''

  while (iteration < config.maxIterations) {
    iteration++
    console.log(`\n--- Iteration ${iteration}/${config.maxIterations} ---`)

    try {
      const response = await provider.chat(messages, tools)

      // 输出模型文本
      if (response.text) {
        console.log(`[${provider.name}] ${response.text.slice(0, 300)}${response.text.length > 300 ? '...' : ''}`)
      }

      // 添加 assistant 消息
      const assistantMsg = { role: 'assistant', content: response.text || '' }

      // 转换 tool_calls 格式
      if (response.toolCalls && response.toolCalls.length > 0) {
        assistantMsg.tool_calls = response.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        }))
      }

      messages.push(assistantMsg)

      // 没有工具调用 = 模型完成了
      if (!response.toolCalls || response.toolCalls.length === 0) {
        finalResult = response.text
        console.log('\n=== Loop Complete ===')
        console.log(`Iterations: ${iteration}`)
        if (response.usage) {
          console.log(`Tokens: ${response.usage.total_tokens || response.usage.input_tokens + response.usage.output_tokens}`)
        }
        break
      }

      // 执行工具调用
      console.log(`Tool calls: ${response.toolCalls.map(tc => tc.name).join(', ')}`)

      for (const tc of response.toolCalls) {
        console.log(`  -> ${tc.name}(${Object.values(tc.arguments).join(', ').slice(0, 80)})`)
        const result = await executeTool(tc, config)
        const preview = result.slice(0, 200)
        console.log(`  <- ${preview}${result.length > 200 ? '...' : ''}`)

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: result,
        })
      }
    } catch (err) {
      console.error(`Error at iteration ${iteration}: ${err.message}`)
      // 检查是否是预期中的停止信号
      const lastMsg = messages[messages.length - 1]
      if (lastMsg?.content?.includes('NEEDS_HUMAN') || lastMsg?.content?.includes('DONE:')) {
        finalResult = lastMsg.content
        break
      }
      // 否则重试一次
      if (iteration < config.maxIterations) {
        console.log('Retrying...')
        messages.push({ role: 'user', content: `Error occurred: ${err.message}. Please continue or report NEEDS_HUMAN if blocked.` })
      }
    }
  }

  if (iteration >= config.maxIterations) {
    console.log('\n=== Max iterations reached ===')
    finalResult = 'NEEDS_HUMAN: Max iterations exceeded'
  }

  // 最终输出
  console.log('\n=== FINAL RESULT ===')
  console.log(finalResult || '(no output)')

  // 判断成功/失败
  if (finalResult.includes('NEEDS_HUMAN')) {
    console.log('STATUS: NEEDS_HUMAN')
    process.exit(2)
  }
  if (finalResult.includes('DONE:') || finalResult.includes('PLAN_POSTED') || finalResult.includes('PR_CREATED')
    || finalResult.includes('APPROVED') || finalResult.includes('CHANGES_REQUESTED') || finalResult.includes('DIAGNOSED')
    || finalResult.includes('FIX_PUSHED') || finalResult.includes('DESIGN_PASSED') || finalResult.includes('REQ_PASSED')
    || finalResult.includes('IMPL_PASSED') || finalResult.includes('VERIFIED') || finalResult.includes('GAPS_FOUND')) {
    console.log('STATUS: SUCCESS')
    process.exit(0)
  }

  console.log('STATUS: COMPLETED (unknown result)')
  process.exit(0)
}

main().catch(err => {
  console.error('Fatal error:', err.message)
  process.exit(1)
})
