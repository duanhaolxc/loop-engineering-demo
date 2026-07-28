// OpenAI Provider —— 标准 OpenAI API
// API: https://api.openai.com/v1/chat/completions

export function createOpenAIProvider(apiKey) {
  const BASE = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'
  const MODEL = process.env.OPENAI_MODEL || 'gpt-4o'

  return {
    name: 'openai',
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
        throw new Error(`OpenAI API error ${res.status}: ${text.slice(0, 500)}`)
      }

      const data = await res.json()
      const choice = data.choices?.[0]
      if (!choice) throw new Error('OpenAI returned empty response')

      const message = choice.message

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
