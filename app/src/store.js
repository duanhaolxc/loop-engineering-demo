import { readFileSync, writeFileSync } from 'node:fs'

export function createStore(file) {
  function load() {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return { bookmarks: [], nextId: 1 }
    }
  }

  function save(data) {
    writeFileSync(file, JSON.stringify(data, null, 2))
  }

  return {
    list() {
      return load().bookmarks
    },
    add({ title, url, tags = [] }) {
      const data = load()
      const bookmark = {
        id: data.nextId,
        title,
        url,
        tags,
        createdAt: new Date().toISOString(),
      }
      data.bookmarks.push(bookmark)
      data.nextId += 1
      save(data)
      return bookmark
    },
    remove(id) {
      const data = load()
      const before = data.bookmarks.length
      data.bookmarks = data.bookmarks.filter((b) => b.id !== id)
      if (data.bookmarks.length === before) return false
      save(data)
      return true
    },
    update(id, { title, url, tags }) {
      const data = load()
      const idx = data.bookmarks.findIndex((b) => b.id === id)
      if (idx === -1) return null
      const updated = { ...data.bookmarks[idx] }
      if (title !== undefined) updated.title = title
      if (url !== undefined) updated.url = url
      if (tags !== undefined) updated.tags = tags
      data.bookmarks[idx] = updated
      save(data)
      return updated
    },
  }
}
