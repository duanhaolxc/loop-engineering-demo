import { describe, it, expect, beforeEach } from 'vitest'
import { rmSync } from 'node:fs'
import { createStore } from '../src/store.js'

const FILE = '/tmp/bookmarks-test.json'

beforeEach(() => rmSync(FILE, { force: true }))

describe('createStore', () => {
  it('starts empty', () => {
    expect(createStore(FILE).list()).toEqual([])
  })

  it('add assigns incrementing ids and persists', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    const b = store.add({ title: 'B', url: 'https://b.com', tags: ['dev'] })
    expect(a.id).toBe(1)
    expect(b.id).toBe(2)
    expect(b.tags).toEqual(['dev'])
    expect(createStore(FILE).list()).toHaveLength(2)
  })

  it('remove returns true and deletes, false when missing', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    expect(store.remove(a.id)).toBe(true)
    expect(store.list()).toEqual([])
    expect(store.remove(999)).toBe(false)
  })

  it('update modifies an existing bookmark and returns it', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    const updated = store.update(a.id, { title: 'Updated', url: 'https://updated.com' })
    expect(updated).not.toBeNull()
    expect(updated.id).toBe(a.id)
    expect(updated.title).toBe('Updated')
    expect(updated.url).toBe('https://updated.com')
    expect(store.list()).toHaveLength(1)
    expect(store.list()[0].title).toBe('Updated')
  })

  it('update returns null when id does not exist', () => {
    const store = createStore(FILE)
    expect(store.update(999, { title: 'X', url: 'https://x.com' })).toBeNull()
  })
})
