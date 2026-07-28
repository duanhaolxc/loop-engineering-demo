// 工具定义 + Loop 类型白名单

// 所有可用工具的 schema（OpenAI/DeepSeek 格式）
export const ALL_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file from the filesystem. Always use this before editing any file.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Absolute or relative path to the file' },
        },
        required: ['file_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write content to a file. Creates the file if it does not exist, overwrites if it does.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path to the file to write' },
          content: { type: 'string', description: 'Content to write' },
        },
        required: ['file_path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace a string in a file with a new string.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path to the file to edit' },
          old_string: { type: 'string', description: 'Text to replace' },
          new_string: { type: 'string', description: 'Replacement text' },
        },
        required: ['file_path', 'old_string', 'new_string'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description: 'Search for a pattern in files. Returns matching files and line numbers.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Search pattern (literal string or regex)' },
          path: { type: 'string', description: 'Directory or file to search in (default: .)' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'glob',
      description: 'Find files matching a glob pattern.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob pattern, e.g. "src/**/*.js"' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_bash',
      description: 'Execute a bash command. Only whitelisted commands are allowed per loop type.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'The bash command to execute' },
        },
        required: ['command'],
      },
    },
  },
]

// 每个 Loop 类型允许的工具
export const LOOP_TOOLS = {
  planner: ['read_file', 'grep', 'glob', 'run_bash'],
  builder: ['read_file', 'write_file', 'edit_file', 'grep', 'glob', 'run_bash'],
  'fix-builder': ['read_file', 'write_file', 'edit_file', 'grep', 'glob', 'run_bash'],
  guardian: ['read_file', 'grep', 'glob', 'run_bash'],
  'diagnostic-evaluator': ['read_file', 'grep', 'glob', 'run_bash'],
  'requirements-evaluator': ['read_file', 'grep', 'glob', 'run_bash'],
  'design-evaluator': ['read_file', 'grep', 'glob', 'run_bash'],
  'implementation-evaluator': ['read_file', 'grep', 'glob', 'run_bash'],
  'verification-evaluator': ['read_file', 'grep', 'glob', 'run_bash'],
}

// 获取指定 Loop 可用的工具
export function getToolsForLoop(loopType) {
  const allowed = LOOP_TOOLS[loopType]
  if (!allowed) {
    console.warn(`Unknown loop type: ${loopType}, allowing all tools`)
    return ALL_TOOLS
  }
  return ALL_TOOLS.filter(t => allowed.includes(t.function.name))
}
