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
    update(id, { title, url }) {
      const data = load()
      const bookmark = data.bookmarks.find((b) => b.id === id)
      if (!bookmark) return null
      if (title !== undefined) bookmark.title = title
      if (url !== undefined) bookmark.url = url
      save(data)
      return bookmark
    },
  }
}
