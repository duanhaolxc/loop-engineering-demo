// 自动检测可用的 LLM Provider
// 优先级：DEEPSEEK_API_KEY > ANTHROPIC_API_KEY > OPENAI_API_KEY

import { createDeepSeekProvider } from './deepseek.js'
import { createAnthropicProvider } from './anthropic.js'
import { createOpenAIProvider } from './openai.js'

export function detectProvider() {
  const available = []

  if (process.env.DEEPSEEK_API_KEY) {
    available.push({
      name: 'deepseek',
      provider: createDeepSeekProvider(process.env.DEEPSEEK_API_KEY),
      priority: 1,
    })
  }

  if (process.env.ANTHROPIC_API_KEY) {
    available.push({
      name: 'anthropic',
      provider: createAnthropicProvider(process.env.ANTHROPIC_API_KEY),
      priority: 2,
    })
  }

  if (process.env.OPENAI_API_KEY) {
    available.push({
      name: 'openai',
      provider: createOpenAIProvider(process.env.OPENAI_API_KEY),
      priority: 3,
    })
  }

  if (available.length === 0) {
    console.error('No LLM provider available. Set one of: DEEPSEEK_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY')
    process.exit(1)
  }

  // 如果指定了 provider，优先使用
  const forced = process.env.LOOP_PROVIDER
  if (forced) {
    const match = available.find(p => p.name === forced)
    if (match) {
      console.log(`Using forced provider: ${match.name}`)
      return match.provider
    }
    console.warn(`Provider ${forced} not available, falling back to auto-detect`)
  }

  // 按优先级排序
  available.sort((a, b) => a.priority - b.priority)
  const selected = available[0]
  console.log(`Auto-detected provider: ${selected.name}`)
  return selected.provider
}
