// Loop 类型配置：提示词文件、工具白名单、超时等
// 模型无关 —— 不管底层用 DeepSeek/Anthropic/OpenAI，这个配置不变

export const LOOP_CONFIG = {
  planner: {
    promptFile: '.claude/loops/planner.md',
    allowedBash: ['gh issue view', 'gh issue comment', 'gh issue edit', 'ls', 'cat', 'find'],
    maxIterations: 15,
    timeoutMs: 10 * 60 * 1000, // 10 minutes
  },
  builder: {
    promptFile: '.claude/loops/builder.md',
    allowedBash: [
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh pr create', 'gh pr view', 'gh pr list',
      'git checkout', 'git branch', 'git add', 'git commit', 'git push',
      'git fetch', 'git log', 'git status', 'git config', 'git remote',
      'npm test', 'npm run lint', 'npm ci', 'npm install',
      'shasum', 'ls', 'cat', 'cd', 'pwd', 'echo', 'mkdir',
    ],
    maxIterations: 30,
    timeoutMs: 15 * 60 * 1000,
  },
  'fix-builder': {
    promptFile: '.claude/loops/fix-builder.md',
    allowedBash: [
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh pr create', 'gh pr view', 'gh pr list', 'gh pr comment',
      'git checkout', 'git branch', 'git add', 'git commit', 'git push',
      'git fetch', 'git log', 'git status', 'git config',
      'npm test', 'npm run lint',
      'ls', 'cat', 'cd', 'pwd', 'echo',
    ],
    maxIterations: 25,
    timeoutMs: 12 * 60 * 1000,
  },
  guardian: {
    promptFile: '.claude/loops/guardian.md',
    allowedBash: [
      'gh pr view', 'gh pr list', 'gh pr diff', 'gh pr checks',
      'gh pr review', 'gh pr comment', 'gh pr checkout',
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh api', 'shasum', 'ls', 'cat',
    ],
    maxIterations: 20,
    timeoutMs: 10 * 60 * 1000,
  },
  'diagnostic-evaluator': {
    promptFile: '.claude/loops/diagnostic-evaluator.md',
    allowedBash: [
      'gh pr view', 'gh pr list', 'gh pr diff', 'gh pr checks',
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh api', 'npm test', 'ls', 'cat', 'cd',
    ],
    maxIterations: 20,
    timeoutMs: 10 * 60 * 1000,
  },
  // 四个评估 Gate
  'requirements-evaluator': {
    promptFile: '.claude/evaluators/requirements-evaluator.md',
    allowedBash: ['gh issue view', 'gh issue comment', 'gh issue edit', 'gh api', 'ls', 'cat', 'find'],
    maxIterations: 12,
    timeoutMs: 5 * 60 * 1000,
  },
  'design-evaluator': {
    promptFile: '.claude/evaluators/design-evaluator.md',
    allowedBash: ['gh issue view', 'gh issue comment', 'gh issue edit', 'gh api', 'ls', 'cat'],
    maxIterations: 15,
    timeoutMs: 8 * 60 * 1000,
  },
  'implementation-evaluator': {
    promptFile: '.claude/evaluators/implementation-evaluator.md',
    allowedBash: [
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh pr view', 'gh pr list', 'gh pr diff', 'gh pr checks',
      'gh api', 'ls', 'cat',
    ],
    maxIterations: 18,
    timeoutMs: 8 * 60 * 1000,
  },
  'verification-evaluator': {
    promptFile: '.claude/evaluators/verification-evaluator.md',
    allowedBash: [
      'gh issue view', 'gh issue comment', 'gh issue edit',
      'gh pr view', 'gh pr list', 'gh pr diff', 'gh pr checks',
      'gh api', 'npm test', 'ls', 'cat', 'cd',
    ],
    maxIterations: 25,
    timeoutMs: 10 * 60 * 1000,
  },
}

// 系统提示：告诉模型它是哪个 Loop，工作方式是什么
export function buildSystemPrompt(loopType, issueNumber) {
  return `你是 Loop Engineering 系统中的 ${loopType} Loop。
你运行在 GitHub Actions CI 环境中，通过执行命令来完成任务。
工作目录是仓库根目录。

重要规则：
1. 每次运行必须重新读取 Issue/PR/代码等事实来源，不要依赖对话记忆
2. 你只能执行被授权的命令
3. 任务完成后输出一行总结：DONE: <result>
4. 如果遇到无法处理的情况，输出：NEEDS_HUMAN: <reason>
5. 不要重复执行已经成功的操作
6. git push 认证已配置好。不要用 git push，改用 gh pr create --head agent/issue-N 创建 PR，gh CLI 会自动推送代码

当前 Issue: #${issueNumber}`
}
