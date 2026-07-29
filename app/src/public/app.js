async function render() {
  const res = await fetch('/api/bookmarks')
  const bookmarks = await res.json()
  const filterTag = document.querySelector('#tag-filter').value.trim()
  const filtered = filterTag
    ? bookmarks.filter(b => (b.tags || []).some(t => t.toLowerCase().includes(filterTag.toLowerCase())))
    : bookmarks
  const list = document.querySelector('#list')
  list.innerHTML = ''
  for (const b of filtered) {
    const li = document.createElement('li')
    const a = document.createElement('a')
    a.href = b.url
    a.textContent = b.title
    const del = document.createElement('button')
    del.textContent = 'Delete'
    del.addEventListener('click', () => handleDelete(b.id))
    li.append(a, del)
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

document.querySelector('#tag-filter').addEventListener('input', render)

render()
