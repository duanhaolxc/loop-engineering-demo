import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'

export function writeFile(filePath, content, cwd = process.cwd()) {
  const absPath = resolve(cwd, filePath)

  // 安全检查：不允许写入 .env、credentials 等敏感文件
  const filename = filePath.toLowerCase()
  const blocked = ['.env', 'credentials', 'secret', '.pem', '.key', 'id_rsa']
  if (blocked.some(b => filename.includes(b))) {
    return `Error: Writing to files matching "${blocked.join(', ')}" is blocked for security.`
  }

  try {
    // 确保目录存在
    const dir = dirname(absPath)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }

    const existed = existsSync(absPath)
    writeFileSync(absPath, content, 'utf8')
    return existed
      ? `File updated: ${filePath} (${content.length} bytes)`
      : `File created: ${filePath} (${content.length} bytes)`
  } catch (err) {
    return `Error writing file: ${err.message}`
  }
}
