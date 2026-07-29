import express from 'express'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))

export function createApp(store) {
  const app = express()
  app.use(express.json())
  app.use(express.static(join(__dirname, 'public')))

  app.get('/api/bookmarks', (req, res) => {
    res.json(store.list())
  })

  app.post('/api/bookmarks', (req, res) => {
    const { title, url, tags } = req.body ?? {}
    if (!title || !url) {
      return res.status(400).json({ error: 'title and url are required' })
    }
    res.status(201).json(store.add({ title, url, tags }))
  })

  app.put('/api/bookmarks/:id', (req, res) => {
    const { title, url } = req.body ?? {}
    if (title === undefined && url === undefined) {
      return res.status(400).json({ error: 'title or url is required' })
    }
    const updated = store.update(Number(req.params.id), { title, url })
    if (!updated) {
      return res.status(404).json({ error: 'bookmark not found' })
    }
    res.json(updated)
  })

  app.delete('/api/bookmarks/:id', (req, res) => {
    const ok = store.remove(Number(req.params.id))
    res.status(ok ? 204 : 404).end()
  })

  return app
}
