const { repo, token } = window.DEMO_CONFIG

const LANES = [
  'status:backlog', 'status:plan-requested', 'status:plan-review',
  'status:plan-approved', 'status:in-review', 'status:changes-requested',
  'status:review-passed', 'status:needs-human', 'status:blocked',
]

const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}

let lastFetchOk = true

async function gh(path) {
  const url = `https://api.github.com/repos/${repo}${path}`
  const res = await fetch(url, { headers })
  if (!res.ok) {
    if (res.status === 403) {
      const reset = res.headers.get('x-ratelimit-reset')
      const wait = reset ? Math.max(0, +reset - Date.now() / 1000) : 60
      throw new Error(`Rate limited, resets in ${Math.round(wait)}s`)
    }
    throw new Error(`${res.status} ${path}`)
  }
  return res.json()
}

function statusOf(issue) {
  const names = (issue.labels || []).map((l) => l.name)
  return LANES.find((l) => names.includes(l)) ?? 'status:backlog'
}

function laneLabel(lane) {
  return lane.replace('status:', '')
}

async function renderBoard() {
  const issues = (await gh('/issues?state=open&per_page=50&labels=demo'))
    .filter((i) => !i.pull_request)

  const board = document.querySelector('#board')
  board.innerHTML = ''

  if (issues.length === 0) {
    board.innerHTML = `<div id="empty-state"><h3>暂无 Demo Issue</h3><p>运行 <code>./scripts/reset-demo.sh</code> 创建演示 Issue。</p></div>`
    return
  }

  for (const lane of LANES) {
    const col = document.createElement('div')
    col.className = 'lane'
    col.innerHTML = `<h2>${laneLabel(lane)}</h2>`

    const inLane = issues.filter((i) => statusOf(i) === lane)
    for (const issue of inLane) {
      const card = document.createElement('div')
      card.className = 'card'
      card.innerHTML = `<div class="num">#${issue.number}</div><div class="title">${esc(issue.title)}</div>`
      card.addEventListener('click', () => showDetail(issue))
      col.append(card)
    }
    board.append(col)
  }
}

async function renderLoops() {
  try {
    const { workflow_runs } = await gh('/actions/runs?per_page=15&event=push&event=pull_request&event=issues')
    const els = document.querySelectorAll('.loop')
    for (const el of els) {
      const runs = workflow_runs.filter((r) => r.name === el.dataset.loop)
      const latest = runs[0]
      el.classList.remove('active', 'done', 'failed')
      if (!latest) continue

      if (latest.status === 'in_progress' || latest.status === 'queued') {
        el.classList.add('active')
      } else if (latest.conclusion === 'success') {
        el.classList.add('done')
      } else if (latest.conclusion === 'failure' || latest.conclusion === 'cancelled') {
        el.classList.add('failed')
      }
    }
  } catch {
    // workflow fetch is optional, don't break the board
  }
}

async function showDetail(issue) {
  const detail = document.querySelector('#detail')
  detail.classList.add('open')
  const body = document.querySelector('#detail-body')
  body.innerHTML = `<h3 style="margin-bottom:12px">#${issue.number} ${esc(issue.title)}</h3><p style="color:#57606a">加载证据链…</p>`

  try {
    const [comments, prs] = await Promise.all([
      gh(`/issues/${issue.number}/comments?per_page=100`),
      gh(`/pulls?state=all&per_page=30`),
    ])
    const pr = prs.find((p) => p.head && p.head.ref === `agent/issue-${issue.number}`)

    const items = []

    // find planner plan comment
    const plan = comments.findLast((c) => c.body && c.body.includes('<!-- planner:plan -->'))
    if (plan) {
      items.push({
        kind: 'Planner 方案',
        at: plan.created_at,
        url: plan.html_url,
        text: '含 Scope / Non-scope / 验收标准',
      })
    }

    // regular comments (non-marker)
    for (const c of comments) {
      if (!c.body) continue
      if (c.body.includes('<!-- planner:plan -->')) continue
      if (c.body.includes('<!-- guardian:review -->')) continue
      const preview = c.body.replace(/\n/g, ' ').slice(0, 100)
      items.push({ kind: '讨论', at: c.created_at, url: c.html_url, text: preview })
    }

    if (pr) {
      const planSha = (pr.body || '').match(/<!-- plan-sha:([a-f0-9]+) -->/)
      let prText = pr.title
      if (planSha) prText += ` (plan-sha: ${planSha[1]})`

      items.push({ kind: 'Builder PR', at: pr.created_at, url: pr.html_url, text: prText })

      try {
        const checks = await gh(`/commits/${pr.head.sha}/check-runs?per_page=20`)
        for (const run of checks.check_runs || []) {
          items.push({
            kind: `CI: ${run.name}`,
            at: run.completed_at || run.started_at,
            url: run.html_url,
            text: `${run.conclusion || run.status} ${run.details_url ? '' : ''}`,
          })
        }
      } catch {
        // checks may fail if commit not found
      }

      try {
        const reviews = await gh(`/pulls/${pr.number}/reviews?per_page=20`)
        for (const r of reviews) {
          if (!r.body || !r.body.includes('<!-- guardian:review -->')) continue
          items.push({
            kind: `Guardian Review (${r.state})`,
            at: r.submitted_at,
            url: r.html_url,
            text: r.body.slice(0, 200).replace(/<!-- guardian:review -->/, '').trim(),
          })
        }
      } catch {
        // reviews may fail
      }
    }

    items.sort((a, b) => new Date(a.at) - new Date(b.at))

    if (items.length === 0) {
      body.innerHTML = `<h3 style="margin-bottom:12px">#${issue.number} ${esc(issue.title)}</h3><p style="color:#57606a">暂无证据记录，请推进 Loop 流程。</p>`
    } else {
      body.innerHTML = `<h3 style="margin-bottom:12px">#${issue.number} ${esc(issue.title)}</h3>` +
        items.map((i) => `
          <div class="evidence">
            <div class="kind">${esc(i.kind)}</div>
            <div class="text">${esc(i.text)}</div>
            <div style="display:flex;justify-content:space-between;margin-top:4px">
              <span style="font-size:11px;color:#8b949e">${fmtTime(i.at)}</span>
              <a href="${i.url}" target="_blank">查看原始记录 &rarr;</a>
            </div>
          </div>`).join('')
    }
  } catch (e) {
    body.innerHTML = `<h3 style="margin-bottom:12px">#${issue.number} ${esc(issue.title)}</h3><p style="color:var(--red)">加载失败: ${esc(e.message)}</p>`
  }
}

document.querySelector('#close').addEventListener('click', () => {
  document.querySelector('#detail').classList.remove('open')
})

async function tick() {
  try {
    await Promise.all([renderBoard(), renderLoops()])
    document.querySelector('#updated').textContent = `更新于 ${new Date().toLocaleTimeString('zh-CN')}`
    lastFetchOk = true
  } catch (e) {
    if (lastFetchOk) {
      document.querySelector('#updated').textContent = `API 错误: ${e.message}`
      lastFetchOk = false
    }
  }
}

function esc(s) {
  if (!s) return ''
  const div = document.createElement('div')
  div.textContent = s
  return div.innerHTML
}

function fmtTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

tick()
setInterval(tick, 10_000)
