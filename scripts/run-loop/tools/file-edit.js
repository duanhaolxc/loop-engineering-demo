import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

export function editFile(filePath, oldString, newString, cwd = process.cwd()) {
  const absPath = resolve(cwd, filePath)

  if (!existsSync(absPath)) {
    return `Error: File not found: ${filePath}`
  }

  if (oldString === newString) {
    return 'Error: old_string and new_string are identical.'
  }

  try {
    const content = readFileSync(absPath, 'utf8')

    // 检查 old_string 是否存在
    const count = content.split(oldString).length - 1
    if (count === 0) {
      return `Error: old_string not found in ${filePath}. Make sure to match the exact text including whitespace.`
    }
    if (count > 1) {
      return `Error: old_string found ${count} times in ${filePath}. Provide more context to make it unique.`
    }

    const newContent = content.replace(oldString, newString)
    writeFileSync(absPath, newContent, 'utf8')
    return `File edited: ${filePath} (1 replacement, ${newContent.length} bytes total)`
  } catch (err) {
    return `Error editing file: ${err.message}`
  }
}
