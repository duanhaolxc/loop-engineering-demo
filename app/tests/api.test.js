import { describe, it, expect, beforeEach } from 'vitest'
import { rmSync } from 'node:fs'
import request from 'supertest'
import { createApp } from '../src/server.js'
import { createStore } from '../src/store.js'

const FILE = '/tmp/bookmarks-api-test.json'
let app

beforeEach(() => {
  rmSync(FILE, { force: true })
  app = createApp(createStore(FILE))
})

describe('bookmarks API', () => {
  it('GET returns empty array initially', async () => {
    const res = await request(app).get('/api/bookmarks')
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('POST creates and GET lists', async () => {
    await request(app)
      .post('/api/bookmarks')
      .send({ title: 'Claude', url: 'https://claude.ai', tags: ['ai'] })
      .expect(201)
    const res = await request(app).get('/api/bookmarks')
    expect(res.body).toHaveLength(1)
    expect(res.body[0].title).toBe('Claude')
  })

  it('POST without title or url returns 400', async () => {
    await request(app).post('/api/bookmarks').send({ title: 'x' }).expect(400)
  })

  it('DELETE removes and returns 204; missing returns 404', async () => {
    const created = await request(app)
      .post('/api/bookmarks')
      .send({ title: 'A', url: 'https://a.com' })
    await request(app).delete(`/api/bookmarks/${created.body.id}`).expect(204)
    await request(app).delete(`/api/bookmarks/${created.body.id}`).expect(404)
  })

  describe('CSV export', () => {
    it('returns empty CSV with header when no bookmarks', async () => {
      const res = await request(app).get('/api/bookmarks/export/csv')
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toMatch(/^text\/csv/)
      expect(res.headers['content-disposition']).toBe('attachment; filename="bookmarks.csv"')
      expect(res.text).toBe('id,title,url,tags,createdAt')
    })

    it('returns CSV with bookmark data', async () => {
      await request(app)
        .post('/api/bookmarks')
        .send({ title: 'Claude', url: 'https://claude.ai', tags: ['ai', 'assistant'] })
        .expect(201)
      await request(app)
        .post('/api/bookmarks')
        .send({ title: 'GitHub', url: 'https://github.com', tags: ['dev'] })
        .expect(201)

      const res = await request(app).get('/api/bookmarks/export/csv')
      expect(res.status).toBe(200)
      const lines = res.text.trim().split('\n')
      expect(lines[0]).toBe('id,title,url,tags,createdAt')
      expect(lines[1]).toContain('Claude')
      expect(lines[1]).toContain('https://claude.ai')
      expect(lines[1]).toContain('ai;assistant')
      expect(lines[2]).toContain('GitHub')
      expect(lines[2]).toContain('https://github.com')
      expect(lines[2]).toContain('dev')
    })

    it('escapes special characters in CSV fields', async () => {
      await request(app)
        .post('/api/bookmarks')
        .send({
          title: 'Test, "Quoted" & More',
          url: 'https://example.com/a,b',
          tags: ['tag,1', 'tag"2'],
        })
        .expect(201)

      const res = await request(app).get('/api/bookmarks/export/csv')
      expect(res.status).toBe(200)
      // title contains comma and quotes -> should be wrapped in quotes with escaped quotes
      expect(res.text).toContain('"Test, ""Quoted"" & More"')
      // url contains comma -> should be wrapped in quotes
      expect(res.text).toContain('"https://example.com/a,b"')
      // tags with comma and quote -> joined with semicolon, then wrapped
      expect(res.text).toContain('"tag,1;tag""2"')
    })
  })
})
