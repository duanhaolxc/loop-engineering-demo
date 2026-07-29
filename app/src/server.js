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

  app.delete('/api/bookmarks/:id', (req, res) => {
    const ok = store.remove(Number(req.params.id))
    res.status(ok ? 204 : 404).end()
  })

  app.get('/api/bookmarks/export/csv', (req, res) => {
    const bookmarks = store.list()
    const esc = (v) => {
      const s = String(v ?? '')
      if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
        return '"' + s.replace(/"/g, '""') + '"'
      }
      return s
    }
    const header = 'id,title,url,tags,createdAt'
    const rows = bookmarks.map((b) =>
      [b.id, b.title, b.url, (b.tags || []).join(';'), b.createdAt].map(esc).join(',')
    )
    const csv = [header, ...rows].join('\n')
    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', 'attachment; filename="bookmarks.csv"')
    res.send(csv)
  })

  return app
}
