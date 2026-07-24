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
})
