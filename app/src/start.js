import { createApp } from './server.js'
import { createStore } from './store.js'

const app = createApp(createStore(process.env.DATA_FILE ?? './bookmarks.json'))
app.listen(process.env.PORT ?? 3000, () => {
  console.log(`bookmark-demo listening on :${process.env.PORT ?? 3000}`)
})
