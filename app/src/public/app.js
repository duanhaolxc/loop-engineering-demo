async function render() {
  const res = await fetch('/api/bookmarks')
  const bookmarks = await res.json()
  const list = document.querySelector('#list')
  list.innerHTML = ''
  for (const b of bookmarks) {
    const li = document.createElement('li')

    const titleSpan = document.createElement('span')
    titleSpan.className = 'view-mode'
    const a = document.createElement('a')
    a.href = b.url
    a.textContent = b.title
    titleSpan.append(a)

    const editTitle = document.createElement('input')
    editTitle.className = 'edit-mode'
    editTitle.value = b.title
    editTitle.style.display = 'none'

    const urlSpan = document.createElement('span')
    urlSpan.className = 'view-mode'
    urlSpan.textContent = ` (${b.url}) `

    const editUrl = document.createElement('input')
    editUrl.className = 'edit-mode'
    editUrl.value = b.url
    editUrl.style.display = 'none'

    const editBtn = document.createElement('button')
    editBtn.textContent = 'Edit'
    editBtn.addEventListener('click', () => startEdit(b.id, li))

    const del = document.createElement('button')
    del.textContent = 'Delete'
    del.addEventListener('click', () => handleDelete(b.id))

    li.append(titleSpan, editTitle, urlSpan, editUrl, editBtn, del)
    list.append(li)
  }
}

function startEdit(id, li) {
  const viewEls = li.querySelectorAll('.view-mode')
  const editEls = li.querySelectorAll('.edit-mode')
  const btn = li.querySelector('button')

  viewEls.forEach((el) => (el.style.display = 'none'))
  editEls.forEach((el) => (el.style.display = 'inline-block'))

  btn.textContent = 'Save'
  btn.replaceWith(btn.cloneNode(true))
  const newBtn = li.querySelector('button')
  newBtn.textContent = 'Save'

  const cancelBtn = document.createElement('button')
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', () => render())
  li.insertBefore(cancelBtn, newBtn.nextSibling)

  newBtn.addEventListener('click', async () => {
    const inputs = li.querySelectorAll('.edit-mode')
    const title = inputs[0].value
    const url = inputs[1].value
    await fetch(`/api/bookmarks/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, url }),
    })
    render()
  })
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
