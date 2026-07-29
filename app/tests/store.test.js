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

  it('add creates bookmark with favorite defaulting to false', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    expect(a.favorite).toBe(false)
  })

  it('toggleFavorite flips favorite and returns updated bookmark', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    expect(a.favorite).toBe(false)

    const updated = store.toggleFavorite(a.id)
    expect(updated.favorite).toBe(true)

    const toggledBack = store.toggleFavorite(a.id)
    expect(toggledBack.favorite).toBe(false)
  })

  it('toggleFavorite returns null for non-existent id', () => {
    const store = createStore(FILE)
    expect(store.toggleFavorite(999)).toBeNull()
  })
})
