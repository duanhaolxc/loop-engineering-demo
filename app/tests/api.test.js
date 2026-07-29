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

  it('PUT updates a bookmark and returns 200', async () => {
    const created = await request(app)
      .post('/api/bookmarks')
      .send({ title: 'Old', url: 'https://old.com' })
    const res = await request(app)
      .put(`/api/bookmarks/${created.body.id}`)
      .send({ title: 'New', url: 'https://new.com' })
      .expect(200)
    expect(res.body.title).toBe('New')
    expect(res.body.url).toBe('https://new.com')
    expect(res.body.id).toBe(created.body.id)
  })

  it('PUT without title or url returns 400', async () => {
    const created = await request(app)
      .post('/api/bookmarks')
      .send({ title: 'A', url: 'https://a.com' })
    await request(app)
      .put(`/api/bookmarks/${created.body.id}`)
      .send({ title: 'x' })
      .expect(400)
  })

  it('PUT with non-existent id returns 404', async () => {
    await request(app)
      .put('/api/bookmarks/999')
      .send({ title: 'X', url: 'https://x.com' })
      .expect(404)
  })
})
