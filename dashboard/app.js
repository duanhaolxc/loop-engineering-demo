const { repo, token } = window.DEMO_CONFIG

const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}

const EVAL_TYPES = ['requirements', 'design', 'implementation', 'verification', 'diagnostic']

let issues = []
let selectedIssue = null

async function gh(path) {
  const url = `https://api.github.com/repos/${repo}${path}`
  const res = await fetch(url, { headers })
  if (!res.ok) {
    if (res.status === 403) {
      const reset = res.headers.get('x-ratelimit-reset')
      const wait = reset ? Math.max(0, +reset - Date.now() / 1000) : 60
      throw new Error(`Rate limited (${Math.round(wait)}s)`)
    }
    throw new Error(`${res.status}`)
  }
  return res.json()
}

// --- Parse evaluation from comment body ---
function parseEval(body) {
  if (!body) return null
  const result = {}
  // extract evaluator type
  const typeMatch = body.match(/<!-- evaluator:(\w+) -->/)
  if (typeMatch) result.type = typeMatch[1]

  // extract verdict
  const verdictMatch = body.match(/(?:评估结论|综合结论|诊断结论)[：:]\s*(.+)/)
  if (verdictMatch) result.verdict = verdictMatch[1].trim()

  // extract scores
  const scores = {}
  const scoreRegex = /^\|?\s*(?:清晰度|完整性|可行性|可验证性|Scope 明确度|Non-scope 完整性|实现路径|Edge case|依赖风险|Scope 覆盖|Non-scope 越界|测试质量|代码质量|证据引用|独立验证|CI 证据|证据链完整度|评估一致性|Gate 合规性|回归风险|综合)\s*\|?\s*(\d+(?:\.\d+)?)\/10/gm
  // simpler: extract any X/10 scores
  const dimRegex = /(?:清晰度|完整性|可行性|可验证性|Scope 明确度|Non-scope 完整性|实现路径|Edge case|依赖风险|Scope 覆盖|Non-scope 越界|测试质量|代码质量|证据引用|独立验证|CI 证据|证据链完整度|评估一致性|Gate 合规性|回归风险|综合)\s*\|\s*(\d+(?:\.\d+)?)\/10/gi
  let m
  while ((m = dimRegex.exec(body)) !== null) {
    const dim = m[0].split('|')[0]?.trim() || m[0].match(/^[^\d|]+/)[0].trim()
    scores[dim] = parseFloat(m[1])
  }
  result.scores = scores

  // extract confidence (for diagnostic)
  const confMatch = body.match(/置信度.*?([🟢🟡🔴])\s*(高|中|低)/)
  if (confMatch) result.confidence = confMatch[0]

  // extract overall numeric score
  const overallMatch = body.match(/综合.*?(\d+(?:\.\d+)?)\/10/)
  if (overallMatch) result.overall = parseFloat(overallMatch[1])

  return result
}

// --- Determine pipeline stage for an issue ---
function getPipelineStage(issue, comments) {
  const labels = (issue.labels || []).map(l => l.name)
  const commentText = comments.map(c => c.body || '').join('\n')

  const hasReqEval = commentText.includes('<!-- evaluator:requirements -->')
  const hasPlan = commentText.includes('<!-- planner:plan -->')
  const hasDesignEval = commentText.includes('<!-- evaluator:design -->')
  const hasPR = commentText.includes('<!-- plan-sha:') || labels.some(l => l === 'status:in-review' || l === 'status:review-passed')
  const hasImplEval = commentText.includes('<!-- evaluator:implementation -->')
  const hasVerification = commentText.includes('<!-- evaluator:verification -->')
  const hasDiagnostic = commentText.includes('<!-- evaluator:diagnostic -->')

  if (labels.includes('status:needs-human') || labels.includes('status:blocked')) return 'blocked'
  if (hasDiagnostic && !labels.includes('status:review-passed') && !labels.includes('verified')) return 'diagnose'
  if (hasVerification) return 'verify'
  if (hasImplEval || labels.includes('review-passed') || labels.includes('impl-passed')) return 'impl-eval'
  if (hasPR || labels.includes('status:in-review')) return 'build'
  if (hasDesignEval || labels.includes('design-passed')) return 'design-eval'
  if (hasPlan || labels.includes('status:plan-review') || labels.includes('status:plan-approved')) return 'plan'
  if (hasReqEval || labels.includes('req-passed')) return 'req-eval'
  return 'backlog'
}

// --- Render issues list ---
function renderIssues() {
  const panel = document.querySelector('#issues-panel')
  if (issues.length === 0) {
    panel.innerHTML = `<div class="empty-state"><p>暂无 Demo Issue</p><p style="margin-top:4px"><code>./scripts/reset-demo.sh</code></p></div>`
    return
  }
  panel.innerHTML = '<h3>Issues</h3>' + issues.map(i => {
    const labels = (i.labels || []).map(l => l.name)
    const statusLabel = labels.find(l => l.startsWith('status:'))?.replace('status:', '') || 'backlog'
    const sel = selectedIssue?.number === i.number ? ' selected' : ''
    return `<div class="issue-card${sel}" data-number="${i.number}">
      <div class="num">#${i.number}</div>
      <div class="title">${esc(i.title)}</div>
      <div class="status"><span class="badge ok">${statusLabel}</span></div>
    </div>`
  }).join('')
}

// --- Render pipeline stages ---
function renderStages(stage) {
  const stages = ['backlog', 'req-eval', 'plan', 'design-eval', 'build', 'impl-eval', 'verify', 'diagnose']
  const currentIdx = stages.indexOf(stage)
  for (const el of document.querySelectorAll('.stage')) {
    const s = el.dataset.stage
    const idx = stages.indexOf(s)
    el.classList.remove('active', 'pass', 'fail', 'warn')
    if (idx < currentIdx) el.classList.add('pass')
    else if (idx === currentIdx) {
      if (stage === 'blocked') el.classList.add('fail')
      else if (stage === 'diagnose') el.classList.add('warn')
      else el.classList.add('active')
    }
  }
}

// --- Render detail for selected issue ---
async function renderDetail(issue) {
  const detail = document.querySelector('#detail')
  detail.innerHTML = '<div id="loading">加载中…</div>'

  try {
    const [comments, prs] = await Promise.all([
      gh(`/issues/${issue.number}/comments?per_page=100`),
      gh(`/pulls?state=all&per_page=30`),
    ])

    const stage = getPipelineStage(issue, comments)
    renderStages(stage)

    const pr = prs.find(p => p.head?.ref?.startsWith(`agent/issue-${issue.number}`))
    const evals = {}
    for (const c of comments) {
      if (!c.body) continue
      for (const t of EVAL_TYPES) {
        if (c.body.includes(`<!-- evaluator:${t} -->`)) {
          evals[t] = { body: c.body, html_url: c.html_url, created_at: c.created_at, parsed: parseEval(c.body) }
        }
      }
    }

    // check plan existence
    const planComment = comments.findLast(c => c.body?.includes('<!-- planner:plan -->'))

    // Check guardian review
    let guardianReview = null
    if (pr) {
      try {
        const reviews = await gh(`/pulls/${pr.number}/reviews?per_page=20`)
        guardianReview = reviews.find(r => r.body?.includes('<!-- guardian:review -->'))
      } catch {}
      try {
        const checks = await gh(`/commits/${pr.head.sha}/check-runs?per_page=20`)
        pr.checks = checks.check_runs || []
      } catch { pr.checks = [] }
    }

    // --- Build HTML ---
    let html = `<h2>#${issue.number} ${esc(issue.title)}</h2>`

    // Pipeline step indicators
    const stepOrder = [
      { key: 'requirements', label: '需求评估', icon: '🔍' },
      { key: 'plan', label: '方案', icon: '📝' },
      { key: 'design', label: '设计评估', icon: '🔬' },
      { key: 'build', label: '编码实现', icon: '🔨' },
      { key: 'implementation', label: '实现评估', icon: '📊' },
      { key: 'verification', label: '最终验证', icon: '✅' },
      { key: 'diagnostic', label: '诊断修复', icon: '🔧' },
    ]
    html += '<div class="pipeline-bar">'
    for (const s of stepOrder) {
      let cls = ''
      if (s.key === 'plan') {
        cls = planComment ? 'done' : (stage === 'plan' ? 'current' : '')
      } else {
        const e = evals[s.key]
        if (e) {
          const v = e.parsed?.verdict || ''
          if (v.includes('通过') || v.includes('可合并') || v.includes('清晰') || v.includes('DIAGNOSED')) cls = 'done'
          else if (v.includes('有缺口') || v.includes('需修改') || v.includes('需补充')) cls = 'current'
          else if (v.includes('驳回') || v.includes('阻断') || v.includes('不可')) cls = 'blocked'
          else cls = 'done'
        } else if (s.key === 'build') {
          cls = pr ? 'done' : (stage === 'build' ? 'current' : '')
        } else {
          cls = stage === s.key.replace('implementation', 'impl-eval').replace('diagnostic', 'diagnose')
            .replace('requirements', 'req-eval').replace('design', 'design-eval') ? 'current' : ''
        }
      }
      html += `<div class="pipe-step ${cls}">${s.icon} ${s.label}</div>`
    }
    html += '</div>'

    // Evaluation panels grid
    html += '<div class="eval-grid">'
    html += renderEvalPanel('requirements', '需求评估', evals.requirements, !evals.requirements && stage === 'req-eval')
    html += renderEvalPanel('design', '设计评估', evals.design, !evals.design && stage === 'design-eval')
    html += renderEvalPanel('implementation', '实现评估 + Review', evals.implementation, !evals.implementation && (stage === 'impl-eval' || stage === 'build'))
    html += renderEvalPanel('verification', '最终验证', evals.verification, !evals.verification && stage === 'verify')
    html += '</div>'

    // Feedback loop panel
    if (evals.diagnostic || stage === 'diagnose') {
      html += '<div class="feedback-loop">'
      html += '<h4>🔄 验证反馈闭环</h4>'
      if (evals.verification?.parsed && evals.verification.parsed.verdict?.includes('有缺口')) {
        html += `<div style="margin-bottom:6px">验证发现缺口 → <span style="color:var(--orange)">自动触发诊断</span></div>`
      }
      if (evals.diagnostic) {
        const d = evals.diagnostic.parsed
        html += `<div><strong>诊断报告</strong> <a href="${evals.diagnostic.html_url}" target="_blank">查看 →</a></div>`
        if (d?.verdict) html += `<div style="font-size:12px;color:var(--muted)">${esc(d.verdict)}</div>`
        if (d?.confidence) html += `<div style="font-size:12px;margin-top:2px">置信度: ${d.confidence}</div>`

        // check if fix was applied after diagnostic
        const fixComment = comments.findLast(c => c.body?.includes('<!-- fix-record -->'))
        if (fixComment) {
          html += `<div style="margin-top:8px"><strong>修复记录</strong> <a href="${fixComment.html_url}" target="_blank">查看 →</a></div>`
          const lines = (fixComment.body || '').split('\n').filter(l => l.includes('|') && !l.includes('--|'))
          for (const line of lines.slice(0, 5)) {
            html += `<div style="font-size:11px;color:var(--muted)">${esc(line.trim())}</div>`
          }
        }
      } else if (stage === 'diagnose') {
        html += '<div style="color:var(--yellow)">⏳ 等待诊断评估器分析失败原因…</div>'
      }
      html += '</div>'
    }

    // Evidence timeline
    html += '<div class="timeline" style="margin-top:16px"><h4 style="font-size:13px;margin-bottom:8px;color:var(--muted)">证据链时间线</h4>'
    const timelineItems = []

    // issue created
    timelineItems.push({ kind: 'Issue 创建', at: issue.created_at, url: issue.html_url, text: issue.title, cls: '' })

    // evaluation comments
    for (const c of comments) {
      if (!c.body) continue
      for (const t of EVAL_TYPES) {
        if (c.body.includes(`<!-- evaluator:${t} -->`)) {
          const labels = { requirements: '需求评估', design: '设计评估', implementation: '实现评估', verification: '验证评估', diagnostic: '诊断报告' }
          timelineItems.push({
            kind: labels[t],
            at: c.created_at,
            url: c.html_url,
            text: (evals[t]?.parsed?.verdict || '') + (evals[t]?.parsed?.overall ? ` (${evals[t].parsed.overall}/10)` : ''),
            cls: t === 'diagnostic' ? 'diagnostic' : 'evidence',
          })
        }
      }
      if (c.body.includes('<!-- planner:plan -->')) {
        timelineItems.push({ kind: 'Planner 方案', at: c.created_at, url: c.html_url, text: 'Scope / Non-scope / 验收标准', cls: 'evidence' })
      }
      if (c.body.includes('<!-- fix-record -->')) {
        timelineItems.push({ kind: '修复记录', at: c.created_at, url: c.html_url, text: '诊断驱动修复', cls: 'fix' })
      }
    }

    if (pr) {
      timelineItems.push({ kind: 'Builder PR', at: pr.created_at, url: pr.html_url, text: pr.title, cls: 'evidence' })
      for (const check of (pr.checks || [])) {
        timelineItems.push({
          kind: `CI: ${check.name}`,
          at: check.completed_at || check.started_at,
          url: check.html_url,
          text: `${check.conclusion || check.status}`,
          cls: check.conclusion === 'success' ? 'evidence' : 'diagnostic',
        })
      }
    }
    if (guardianReview) {
      timelineItems.push({
        kind: 'Guardian Review',
        at: guardianReview.submitted_at,
        url: guardianReview.html_url,
        text: guardianReview.state,
        cls: 'evidence',
      })
    }

    timelineItems.sort((a, b) => new Date(a.at) - new Date(b.at))
    for (const item of timelineItems) {
      html += `<div class="timeline-item ${item.cls}">
        <span class="ts">${fmtTime(item.at)}</span>
        <div><strong>${esc(item.kind)}</strong> ${esc(item.text)} <a href="${item.url}" target="_blank">→</a></div>
      </div>`
    }
    html += '</div>'

    detail.innerHTML = html
  } catch (e) {
    detail.innerHTML = `<div class="empty-state">加载失败: ${esc(e.message)}</div>`
  }
}

function renderEvalPanel(key, title, evalData, isCurrent) {
  const dot = evalData?.parsed
    ? (evalData.parsed.verdict?.match(/通过|清晰|可合并|DIAGNOSED/) ? 'pass'
      : evalData.parsed.verdict?.match(/有缺口|需修改|需补充|需改进/) ? 'warn' : 'fail')
    : (isCurrent ? 'warn' : 'idle')
  const dotLabel = dot === 'pass' ? '🟢' : dot === 'warn' ? '🟡' : dot === 'fail' ? '🔴' : '⚪'

  let html = `<div class="eval-panel">
    <h4><span class="dot ${dot}"></span> ${dotLabel} ${title}</h4>`

  if (evalData) {
    html += `<a href="${evalData.html_url}" target="_blank" style="font-size:11px;color:var(--blue);display:block;margin-bottom:6px">查看原始报告 →</a>`
    if (evalData.parsed?.verdict) {
      html += `<div style="font-size:12px;margin-bottom:4px;color:var(--text)">${esc(evalData.parsed.verdict)}</div>`
    }
    if (evalData.parsed?.overall) {
      const pct = evalData.parsed.overall * 10
      const barColor = pct >= 70 ? 'green' : pct >= 40 ? 'yellow' : 'red'
      html += `<div style="font-size:32px;font-weight:700;margin:4px 0">${evalData.parsed.overall}<span style="font-size:16px;color:var(--muted)">/10</span></div>
        <div style="background:var(--border);height:6px;border-radius:3px;margin:4px 0 8px">
          <div class="score-bar ${barColor}" style="width:${pct}%;height:100%;border-radius:3px"></div>
        </div>`
    }
    if (evalData.parsed?.scores && Object.keys(evalData.parsed.scores).length > 0) {
      html += '<table class="eval-table">'
      for (const [dim, score] of Object.entries(evalData.parsed.scores)) {
        const pct = score * 10
        const barColor = score >= 7 ? 'green' : score >= 4 ? 'yellow' : 'red'
        html += `<tr><td>${esc(dim)}</td><td><span class="score-bar ${barColor}" style="width:${pct}px"></span> ${score}/10</td></tr>`
      }
      html += '</table>'
    }
    if (evalData.parsed?.confidence) {
      html += `<div style="margin-top:6px;font-size:12px;color:var(--muted)">诊断置信度: ${evalData.parsed.confidence}</div>`
    }
  } else if (isCurrent) {
    html += `<div style="color:var(--yellow);font-size:12px">⏳ 等待评估…</div>
      <div style="font-size:11px;color:var(--muted);margin-top:4px">对应 label 触发后自动运行</div>`
  } else {
    html += `<div style="color:var(--muted);font-size:12px">尚未进入此阶段</div>`
  }

  html += '</div>'
  return html
}

// --- Update connection status ---
function updateStatus(ok, msg) {
  const el = document.querySelector('#conn-status')
  if (ok) {
    el.className = 'badge ok'; el.textContent = '已连接'
  } else {
    el.className = 'badge err'; el.textContent = msg || '连接失败'
  }
}

// --- Main tick ---
async function tick() {
  try {
    const allIssues = await gh('/issues?state=open&per_page=50&labels=demo')
    issues = allIssues.filter(i => !i.pull_request)
    renderIssues()
    updateStatus(true)
    document.querySelector('#updated').textContent = `更新于 ${new Date().toLocaleTimeString('zh-CN')}`

    // re-render detail if selected issue data changed
    if (selectedIssue) {
      const fresh = issues.find(i => i.number === selectedIssue.number)
      if (fresh) {
        selectedIssue = fresh
        await renderDetail(fresh)
      }
    }
  } catch (e) {
    updateStatus(false, e.message)
    document.querySelector('#updated').textContent = `错误: ${e.message}`
  }
}

// --- Event handlers ---
document.querySelector('#issues-panel').addEventListener('click', async (e) => {
  const card = e.target.closest('.issue-card')
  if (!card) return
  const num = parseInt(card.dataset.number)
  selectedIssue = issues.find(i => i.number === num)
  renderIssues()
  if (selectedIssue) await renderDetail(selectedIssue)
})

// --- Helpers ---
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

// --- Start ---
tick()
setInterval(tick, 15_000)
