async function render() {
  const res = await fetch('/api/bookmarks')
  const bookmarks = await res.json()
  const list = document.querySelector('#list')
  list.innerHTML = ''
  for (const b of bookmarks) {
    const li = document.createElement('li')
    li.dataset.id = b.id

    const link = document.createElement('a')
    link.href = b.url
    link.textContent = b.title

    const titleInput = document.createElement('input')
    titleInput.type = 'text'
    titleInput.value = b.title
    titleInput.style.display = 'none'

    const urlInput = document.createElement('input')
    urlInput.type = 'url'
    urlInput.value = b.url
    urlInput.style.display = 'none'

    const editBtn = document.createElement('button')
    editBtn.textContent = 'Edit'
    editBtn.addEventListener('click', () => {
      link.style.display = 'none'
      titleInput.style.display = 'inline'
      urlInput.style.display = 'inline'
      editBtn.style.display = 'none'
      saveBtn.style.display = 'inline'
      cancelBtn.style.display = 'inline'
      delBtn.style.display = 'none'
    })

    const saveBtn = document.createElement('button')
    saveBtn.textContent = 'Save'
    saveBtn.style.display = 'none'
    saveBtn.addEventListener('click', async () => {
      const title = titleInput.value.trim()
      const url = urlInput.value.trim()
      if (!title || !url) return
      await fetch(`/api/bookmarks/${b.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title, url }),
      })
      render()
    })

    const cancelBtn = document.createElement('button')
    cancelBtn.textContent = 'Cancel'
    cancelBtn.style.display = 'none'
    cancelBtn.addEventListener('click', () => {
      link.style.display = 'inline'
      link.href = b.url
      link.textContent = b.title
      titleInput.style.display = 'none'
      titleInput.value = b.title
      urlInput.style.display = 'none'
      urlInput.value = b.url
      editBtn.style.display = 'inline'
      saveBtn.style.display = 'none'
      cancelBtn.style.display = 'none'
      delBtn.style.display = 'inline'
    })

    const delBtn = document.createElement('button')
    delBtn.textContent = 'Delete'
    delBtn.addEventListener('click', () => handleDelete(b.id))

    li.append(link, titleInput, urlInput, editBtn, saveBtn, cancelBtn, delBtn)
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
