// DeepSeek Provider —— OpenAI 兼容格式
// API: https://api.deepseek.com/v1/chat/completions

export function createDeepSeekProvider(apiKey) {
  const BASE = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1'
  const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat'

  return {
    name: 'deepseek',
    model: MODEL,

    async chat(messages, tools) {
      const body = {
        model: MODEL,
        messages,
        max_tokens: 4096,
        temperature: 0.1,
      }

      if (tools && tools.length > 0) {
        body.tools = tools
        body.tool_choice = 'auto'
      }

      const res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const text = await res.text()
        throw new Error(`DeepSeek API error ${res.status}: ${text.slice(0, 500)}`)
      }

      const data = await res.json()
      const choice = data.choices?.[0]
      if (!choice) throw new Error('DeepSeek returned empty response')

      const message = choice.message

      // 解析工具调用
      let toolCalls = []
      if (message.tool_calls && message.tool_calls.length > 0) {
        toolCalls = message.tool_calls.map(tc => ({
          id: tc.id,
          name: tc.function.name,
          arguments: JSON.parse(tc.function.arguments || '{}'),
        }))
      }

      return {
        text: message.content || '',
        toolCalls,
        finishReason: choice.finish_reason,
        usage: data.usage,
      }
    },
  }
}
