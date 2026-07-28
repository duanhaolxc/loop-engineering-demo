// Anthropic Provider —— Messages API
// API: https://api.anthropic.com/v1/messages

export function createAnthropicProvider(apiKey) {
  const BASE = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1'
  const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6'

  // 转换 OpenAI 格式 tools → Anthropic 格式
  function convertTools(tools) {
    if (!tools || tools.length === 0) return []
    return tools.map(t => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }))
  }

  // 转换消息格式 → Anthropic content blocks
  function convertMessages(messages) {
    const anthropicMessages = []
    let systemPrompt = ''

    for (const msg of messages) {
      if (msg.role === 'system') {
        systemPrompt += msg.content + '\n'
        continue
      }

      const content = []

      // 文本内容
      if (msg.content) {
        content.push({ type: 'text', text: msg.content })
      }

      // 工具调用 (assistant)
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          content.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function?.name || tc.name,
            input: tc.function?.arguments || tc.arguments || {},
          })
        }
      }

      // 工具结果 (tool role)
      if (msg.role === 'tool') {
        anthropicMessages.push({
          role: 'user',
          content: [{
            type: 'tool_result',
            tool_use_id: msg.tool_call_id,
            content: msg.content,
          }],
        })
        continue
      }

      if (content.length > 0) {
        anthropicMessages.push({ role: msg.role, content })
      }
    }

    return { messages: anthropicMessages, system: systemPrompt.trim() || undefined }
  }

  return {
    name: 'anthropic',
    model: MODEL,

    async chat(messages, tools) {
      const { messages: antMessages, system } = convertMessages(messages)
      const antTools = convertTools(tools)

      const body = {
        model: MODEL,
        messages: antMessages,
        max_tokens: 4096,
      }

      if (system) body.system = system
      if (antTools.length > 0) body.tools = antTools

      const res = await fetch(`${BASE}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const text = await res.text()
        throw new Error(`Anthropic API error ${res.status}: ${text.slice(0, 500)}`)
      }

      const data = await res.json()

      // 解析内容
      let text = ''
      const toolCalls = []

      for (const block of data.content || []) {
        if (block.type === 'text') {
          text += block.text
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            arguments: block.input || {},
          })
        }
      }

      return {
        text,
        toolCalls,
        finishReason: data.stop_reason,
        usage: data.usage,
      }
    },
  }
}
