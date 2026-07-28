// 安全 Bash 执行 —— 基于 Loop 类型的命令白名单
import { execSync } from 'node:child_process'

/**
 * 检查命令是否在允许列表中
 * 白名单条目是命令前缀，例如 "gh issue view" 允许 "gh issue view 123 --json title"
 */
function isAllowed(command, allowlist) {
  const trimmed = command.trim()
  if (trimmed === '') return false

  for (const allowed of allowlist) {
    if (trimmed === allowed || trimmed.startsWith(allowed + ' ')) {
      return true
    }
  }
  return false
}

/**
 * 执行 bash 命令
 * @param {string} command - 要执行的命令
 * @param {string[]} allowlist - 允许的命令前缀列表
 * @param {string} cwd - 工作目录
 * @returns {{ stdout: string, stderr: string, exitCode: number }}
 */
export function executeBash(command, allowlist, cwd = process.cwd()) {
  // 安全检查
  if (!isAllowed(command, allowlist)) {
    return {
      stdout: '',
      stderr: `BLOCKED: Command "${command.split(' ')[0]}" is not allowed for this loop. Allowed prefixes: ${allowlist.join(', ')}`,
      exitCode: 1,
    }
  }

  // 禁止危险操作（额外防护层）
  const dangerous = ['rm -rf', 'DROP TABLE', 'DELETE FROM', 'force push', '--no-verify']
  for (const d of dangerous) {
    if (command.toLowerCase().includes(d.toLowerCase())) {
      return {
        stdout: '',
        stderr: `BLOCKED: Dangerous command pattern detected: "${d}"`,
        exitCode: 1,
      }
    }
  }

  try {
    const stdout = execSync(command, {
      cwd,
      timeout: 120_000, // 2 minutes per command
      maxBuffer: 10 * 1024 * 1024, // 10MB
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return { stdout: stdout.trim(), stderr: '', exitCode: 0 }
  } catch (err) {
    return {
      stdout: err.stdout?.trim() || '',
      stderr: err.stderr?.trim() || err.message,
      exitCode: err.status || 1,
    }
  }
}
