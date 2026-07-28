import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

export function readFile(filePath, cwd = process.cwd()) {
  const absPath = resolve(cwd, filePath)

  if (!existsSync(absPath)) {
    return `Error: File not found: ${filePath}`
  }

  try {
    const content = readFileSync(absPath, 'utf8')
    const lines = content.split('\n')
    const maxLines = 500

    if (lines.length <= maxLines) {
      // 添加行号
      return lines.map((line, i) => `${String(i + 1).padStart(4, ' ')}| ${line}`).join('\n')
    }

    // 文件太长，截断并提示
    const head = lines.slice(0, maxLines)
    const result = head.map((line, i) => `${String(i + 1).padStart(4, ' ')}| ${line}`).join('\n')
    return `${result}\n\n... (truncated, ${lines.length - maxLines} more lines. Use grep to search.)`
  } catch (err) {
    return `Error reading file: ${err.message}`
  }
}
