let showFavoritesOnly = false

document.querySelector('#show-favorites').addEventListener('change', (e) => {
  showFavoritesOnly = e.target.checked
  render()
})

async function render() {
  const res = await fetch('/api/bookmarks')
  const bookmarks = await res.json()
  const list = document.querySelector('#list')
  list.innerHTML = ''

  const filtered = showFavoritesOnly ? bookmarks.filter((b) => b.favorite) : bookmarks

  for (const b of filtered) {
    const li = document.createElement('li')
    const star = document.createElement('button')
    star.textContent = b.favorite ? '★' : '☆'
    star.addEventListener('click', async () => {
      await fetch(`/api/bookmarks/${b.id}/favorite`, { method: 'PATCH' })
      render()
    })
    const a = document.createElement('a')
    a.href = b.url
    a.textContent = b.title
    const del = document.createElement('button')
    del.textContent = 'Delete'
    del.addEventListener('click', () => handleDelete(b.id))
    li.append(star, a, del)
    list.append(li)
  }
}

async function handleDelete(id) {
  await fetch(`/api/bookmarks/${id}`, { method: 'DELETE' })
  // NOTE: 删除成功后未重新渲染 —— 预置 bug，对应演示 Issue #1
}

document.querySelector('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const title = document.querySelector('#title').value
  const url = document.querySelector('#url').value
  await fetch('/api/bookmarks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, url }),
  })
  e.target.reset()
  render()
})

render()
