const { repo, token } = window.DEMO_CONFIG
const API_BASE = window.DEMO_CONFIG.apiBase || ''

const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
}

const EVAL_TYPES = ['requirements', 'design', 'implementation', 'verification', 'diagnostic']
const LOOP_LOG_TYPES = ['planner', 'builder', 'fix-builder', 'guardian', 'diagnostic-evaluator']

let issues = []
let selectedIssue = null
let activeSSE = null
let pipelineRunId = null

// --- GitHub API ---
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

// --- Local API (console-server) ---
async function localAPI(method, path, body) {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await res.json()
    return data
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

// --- Toast ---
function toast(msg, type = 'ok') {
  const el = document.querySelector('#toast')
  el.textContent = msg
  el.className = `show ${type}`
  setTimeout(() => { el.className = '' }, 3000)
}

// --- Parse evaluation from comment body ---
function parseEval(body) {
  if (!body) return null
  const result = {}
  const typeMatch = body.match(/<!-- evaluator:(\w+) -->/)
  if (typeMatch) result.type = typeMatch[1]
  const verdictMatch = body.match(/(?:评估结论|综合结论|诊断结论)[：:]\s*(.+)/)
  if (verdictMatch) result.verdict = verdictMatch[1].trim()
  const scores = {}
  const dimRegex = /(?:清晰度|完整性|可行性|可验证性|Scope 明确度|Non-scope 完整性|实现路径|Edge case|依赖风险|Scope 覆盖|Non-scope 越界|测试质量|代码质量|证据引用|独立验证|CI 证据|证据链完整度|评估一致性|Gate 合规性|回归风险|综合)\s*\|\s*(\d+(?:\.\d+)?)\/10/gi
  let m
  while ((m = dimRegex.exec(body)) !== null) {
    const dim = m[0].split('|')[0]?.trim() || ''
    scores[dim] = parseFloat(m[1])
  }
  result.scores = scores
  const overallMatch = body.match(/综合.*?(\d+(?:\.\d+)?)\/10/)
  if (overallMatch) result.overall = parseFloat(overallMatch[1])
  return result
}

// --- Parse loop log from comment ---
function parseLoopLog(body) {
  if (!body) return null
  const match = body.match(/<!-- loop-log:([\w-]+) -->/)
  if (!match) return null
  const type = match[1]
  // extract summary info
  const summaryMatch = body.match(/<summary>(.+?)<\/summary>/)
  return { type, summary: summaryMatch?.[1] || type, html: body, raw: body }
}

// --- Pipeline stage ---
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
  const headerHtml = `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0">
    <h3 style="margin:0">Issues</h3>
    <button id="new-issue-btn">+ 新建</button>
  </div>`
  if (issues.length === 0) {
    panel.innerHTML = headerHtml + `<div class="empty-state"><p>暂无 Demo Issue</p><p style="margin-top:4px"><code>./scripts/reset-demo.sh</code></p></div>`
  } else {
    panel.innerHTML = headerHtml + issues.map(i => {
    const labels = (i.labels || []).map(l => l.name)
    const statusLabel = labels.find(l => l.startsWith('status:'))?.replace('status:', '') || 'backlog'
    const sel = selectedIssue?.number === i.number ? ' selected' : ''
    const statusClass = statusLabel === 'review-passed' ? 'ok' : statusLabel === 'needs-human' || statusLabel === 'blocked' ? 'err' : 'warn'
    return `<div class="issue-card${sel}" data-number="${i.number}">
      <div class="num">#${i.number}</div>
      <div class="title">${esc(i.title)}</div>
      <div class="status"><span class="badge ${statusClass}">${statusLabel}</span></div>
    </div>`
  }).join('')
  }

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

// --- Action buttons ---
function renderActions(issue, stage, comments) {
  const labels = (issue.labels || []).map(l => l.name)
  let html = '<div class="actions">'

  // 一键全流程（在 backlog 或任何阶段都可以触发）
  html += `<button class="btn primary" data-action="auto-pipeline" data-issue="${issue.number}">⚡ 一键全流程</button>`

  // Planner: 需要 status:plan-requested 或 status:backlog
  if (stage === 'backlog' || stage === 'req-eval') {
    html += `<button class="btn" data-action="trigger-loop-sse" data-loop="planner" data-issue="${issue.number}">🚀 启动 Planner</button>`
  }

  // 人类 Gate: 有方案评论 或 status:plan-review → 显示批准按钮
  const hasPlanComment = comments.some(c => c.body?.includes('<!-- planner:plan -->'))
  if (labels.includes('status:plan-review') || hasPlanComment) {
    html += `<button class="btn primary" data-action="approve-plan" data-issue="${issue.number}">✅ 批准方案</button>`
  }

  // Builder: 需要 plan-approved
  if (labels.includes('status:plan-approved')) {
    html += `<button class="btn" data-action="trigger-loop-sse" data-loop="builder" data-issue="${issue.number}">🔨 启动 Builder</button>`
  }

  // Guardian: 需要 in-review
  if (labels.includes('status:in-review')) {
    html += `<button class="btn" data-action="trigger-loop-sse" data-loop="guardian" data-issue="${issue.number}">🛡 启动 Guardian</button>`
  }

  // 评估 Gate 按钮（在对应阶段才显示）
  if (labels.includes('status:plan-review') || labels.includes('status:plan-approved')) {
    html += `<button class="btn" data-action="trigger-eval" data-eval="design-evaluator" data-issue="${issue.number}">🔬 设计评估</button>`
  }
  if (labels.includes('status:review-passed') || labels.includes('status:in-review')) {
    html += `<button class="btn" data-action="trigger-eval" data-eval="implementation-evaluator" data-issue="${issue.number}">📊 实现评估</button>`
  }
  if (labels.includes('status:review-passed') || labels.includes('impl-passed') || labels.includes('review-passed')) {
    html += `<button class="btn primary" data-action="trigger-eval" data-eval="verification-evaluator" data-issue="${issue.number}">✅ 最终验证</button>`
  }

  // 退回操作
  if (labels.includes('status:plan-review') || labels.includes('status:plan-approved')) {
    html += `<button class="btn danger" data-action="reset-backlog" data-issue="${issue.number}">↩ 退回 backlog</button>`
  }

  if (html === '<div class="actions">') html += '<span style="font-size:11px;color:var(--muted)">当前阶段无可执行操作</span>'
  html += '</div>'
  return html
}

// --- Log viewer ---
function renderLogs(comments) {
  const logs = []
  for (const c of comments) {
    if (!c.body) continue
    for (const t of LOOP_LOG_TYPES) {
      if (c.body.includes(`<!-- loop-log:${t} -->`)) {
        logs.push(parseLoopLog(c.body))
      }
    }
  }
  if (logs.length === 0) return ''

  let html = '<div class="log-viewer"><h4>📋 执行日志</h4>'
  for (const log of logs) {
    html += `<div class="log-entry">
      <details>
        <summary>${esc(log.summary)}</summary>
        <div class="log-body">${renderLogContent(log.raw)}</div>
      </details>
    </div>`
  }
  html += '</div>'
  return html
}

function renderLogContent(raw) {
  // Extract iteration blocks
  const iterRegex = /### 轮次 (\d+)\s*\n((?:.*(?:\n|$))(?:(?!### 轮次|<\/details>)))*/g
  let html = ''
  let m
  while ((m = iterRegex.exec(raw)) !== null) {
    const n = m[1]
    const content = m[2] || ''
    html += `<div class="log-iter"><h5>轮次 ${n}</h5>`

    // thought
    const thoughtMatch = content.match(/<blockquote>(.*?)<\/blockquote>/s)
    if (thoughtMatch) {
      html += `<blockquote>${thoughtMatch[1]}</blockquote>`
    }

    // tools
    const toolRegex = /<details><summary><code>(\w+)<\/code>\s*(.*?)<\/summary>\s*```\s*\n([\s\S]*?)```\s*<\/details>/g
    let tm
    while ((tm = toolRegex.exec(content)) !== null) {
      html += `<div class="log-tool">
        <details><summary><code>${esc(tm[1])}</code> ${esc(tm[2].slice(0, 80))}</summary>
        <pre>${esc(tm[3].slice(0, 2000))}</pre></details>
      </div>`
    }
    html += '</div>'
  }
  return html || raw.replace(/<[^>]+>/g, '').slice(0, 500)
}

// --- Render detail ---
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

    const planComment = comments.findLast(c => c.body?.includes('<!-- planner:plan -->'))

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

    let html = `<h2>#${issue.number} ${esc(issue.title)}</h2>`

    // Actions
    html += renderActions(issue, stage, comments)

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
      if (s.key === 'plan') cls = planComment ? 'done' : (stage === 'plan' ? 'current' : '')
      else {
        const e = evals[s.key]
        if (e) {
          const v = e.parsed?.verdict || ''
          if (v.includes('通过') || v.includes('清晰') || v.includes('可合并') || v.includes('DIAGNOSED') || v.includes('APPROVED')) cls = 'done'
          else if (v.includes('有缺口') || v.includes('需修改') || v.includes('需补充') || v.includes('需改进')) cls = 'current'
          else if (v.includes('驳回') || v.includes('阻断') || v.includes('不可')) cls = 'blocked'
          else cls = 'done'
        } else if (s.key === 'build') cls = pr ? 'done' : (stage === 'build' ? 'current' : '')
        else cls = ''
      }
      html += `<div class="pipe-step ${cls}">${s.icon} ${s.label}</div>`
    }
    html += '</div>'

    // Evaluation panels
    html += '<div class="eval-grid">'
    html += renderEvalPanel('requirements', '需求评估', evals.requirements, !evals.requirements && stage === 'req-eval')
    html += renderEvalPanel('design', '设计评估', evals.design, !evals.design && stage === 'design-eval')
    html += renderEvalPanel('implementation', '实现评估 + Review', evals.implementation, !evals.implementation && (stage === 'impl-eval' || stage === 'build'))
    html += renderEvalPanel('verification', '最终验证', evals.verification, !evals.verification && stage === 'verify')
    html += '</div>'

    // Feedback loop
    if (evals.diagnostic || stage === 'diagnose') {
      html += '<div class="feedback-loop"><h4>🔄 验证反馈闭环</h4>'
      if (evals.diagnostic) {
        html += `<div><strong>诊断报告</strong> <a href="${evals.diagnostic.html_url}" target="_blank">查看 →</a></div>`
        if (evals.diagnostic.parsed?.confidence) html += `<div style="margin-top:2px;font-size:12px;color:var(--muted)">置信度: ${evals.diagnostic.parsed.confidence}</div>`
      }
      html += '</div>'
    }

    // Evidence timeline
    html += '<div class="timeline" style="margin-top:16px"><h4 style="font-size:13px;margin-bottom:8px;color:var(--muted)">证据链时间线</h4>'
    const timelineItems = [{ kind: 'Issue 创建', at: issue.created_at, url: issue.html_url, text: issue.title, cls: '' }]
    for (const c of comments) {
      if (!c.body) continue
      for (const t of EVAL_TYPES) {
        if (c.body.includes(`<!-- evaluator:${t} -->`)) {
          const labels = { requirements: '需求评估', design: '设计评估', implementation: '实现评估', verification: '验证评估', diagnostic: '诊断报告' }
          timelineItems.push({ kind: labels[t], at: c.created_at, url: c.html_url, text: (evals[t]?.parsed?.verdict || ''), cls: t === 'diagnostic' ? 'diagnostic' : 'evidence' })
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
        timelineItems.push({ kind: `CI: ${check.name}`, at: check.completed_at || check.started_at, url: check.html_url, text: `${check.conclusion || check.status}`, cls: check.conclusion === 'success' ? 'evidence' : 'diagnostic' })
      }
    }
    if (guardianReview) {
      timelineItems.push({ kind: 'Guardian Review', at: guardianReview.submitted_at, url: guardianReview.html_url, text: guardianReview.state, cls: 'evidence' })
    }
    timelineItems.sort((a, b) => new Date(a.at) - new Date(b.at))
    for (const item of timelineItems) {
      html += `<div class="timeline-item ${item.cls}"><span class="ts">${fmtTime(item.at)}</span><div><strong>${esc(item.kind)}</strong> ${esc(item.text)} <a href="${item.url}" target="_blank">→</a></div></div>`
    }
    html += '</div>'

    // Log viewer
    html += renderLogs(comments)

    detail.innerHTML = html
    bindActionButtons()
  } catch (e) {
    detail.innerHTML = `<div class="empty-state">加载失败: ${esc(e.message)}</div>`
  }
}

function renderEvalPanel(key, title, evalData, isCurrent) {
  const dot = evalData?.parsed
    ? (evalData.parsed.verdict?.match(/通过|清晰|可合并|DIAGNOSED|APPROVED/) ? 'pass'
      : evalData.parsed.verdict?.match(/有缺口|需修改|需补充|需改进/) ? 'warn' : 'fail')
    : (isCurrent ? 'warn' : 'idle')
  const dotLabel = dot === 'pass' ? '🟢' : dot === 'warn' ? '🟡' : dot === 'fail' ? '🔴' : '⚪'

  let html = `<div class="eval-panel"><h4><span class="dot ${dot}"></span> ${dotLabel} ${title}</h4>`
  if (evalData) {
    html += `<a href="${evalData.html_url}" target="_blank" style="font-size:11px;color:var(--blue);display:block;margin-bottom:6px">查看原始报告 →</a>`
    if (evalData.parsed?.verdict) html += `<div style="font-size:12px;margin-bottom:4px;color:var(--text)">${esc(evalData.parsed.verdict)}</div>`
    if (evalData.parsed?.overall) {
      const pct = evalData.parsed.overall * 10
      const barColor = pct >= 70 ? 'green' : pct >= 40 ? 'yellow' : 'red'
      html += `<div style="font-size:32px;font-weight:700;margin:4px 0">${evalData.parsed.overall}<span style="font-size:16px;color:var(--muted)">/10</span></div>
        <div style="background:var(--border);height:6px;border-radius:3px;margin:4px 0 8px"><div class="score-bar ${barColor}" style="width:${pct}%;height:100%;border-radius:3px"></div></div>`
    }
    if (evalData.parsed?.scores && Object.keys(evalData.parsed.scores).length > 0) {
      html += '<table class="eval-table">'
      for (const [dim, score] of Object.entries(evalData.parsed.scores)) {
        const barColor = score >= 7 ? 'green' : score >= 4 ? 'yellow' : 'red'
        html += `<tr><td>${esc(dim)}</td><td><span class="score-bar ${barColor}" style="width:${score * 10}px"></span> ${score}/10</td></tr>`
      }
      html += '</table>'
    }
  } else if (isCurrent) {
    html += `<div style="color:var(--yellow);font-size:12px">⏳ 等待评估…</div>`
  } else {
    html += `<div style="color:var(--muted);font-size:12px">尚未进入此阶段</div>`
  }
  html += '</div>'
  return html
}

// --- 实时进度面板 ---
const progressPanel = {
  open(title = '执行中…') {
    const el = document.querySelector('#live-progress')
    el.classList.add('open')
    document.querySelector('#progress-title').textContent = title
    document.querySelector('#progress-body').innerHTML = ''
    document.querySelector('#progress-spinner').style.display = 'inline-block'
  },
  close() {
    document.querySelector('#live-progress').classList.remove('open')
    if (activeSSE) { activeSSE.close(); activeSSE = null }
  },
  append(cls, text) {
    const body = document.querySelector('#progress-body')
    const div = document.createElement('div')
    div.className = `line ${cls}`
    div.textContent = text
    body.appendChild(div)
    body.scrollTop = body.scrollHeight
  },
  event(text) { this.append('event', text) },
  stage(text) { this.append('stage', text) },
  thought(text) { this.append('thought', `💭 ${text.slice(0, 200)}`) },
  tool(name, args) { this.append('tool', `  ⚡ ${name}(${JSON.stringify(args).slice(0, 100)})`) },
  result(text) { this.append('result', `  ← ${text.slice(0, 150)}`) },
  error(text) { this.append('error', `❌ ${text}`) },
  done() { document.querySelector('#progress-spinner').style.display = 'none' },
}

// SSE 连接
function connectSSE(runId) {
  if (activeSSE) { activeSSE.close(); activeSSE = null }

  const es = new EventSource(`${API_BASE}/api/loop/stream/${runId}`)
  activeSSE = es
  pipelineRunId = runId

  es.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data)
      switch (data.type) {
        case 'start': progressPanel.open(`${data.loop} #${data.issue}`); break
        case 'tool_start': progressPanel.tool(data.name, data.args); break
        case 'tool_done': progressPanel.result(data.result || ''); break
        case 'thought': break // thought comes in main data stream
        case 'error': progressPanel.error(`轮次${data.iteration}: ${data.message}`); break
        case 'retry': progressPanel.event(`🔄 自动重试 (${data.attempt}/2)...`); break
        case 'fatal_error': progressPanel.error(data.message); progressPanel.done(); break
        case 'complete': progressPanel.event(`✅ 完成 (${data.iterations}轮, ${data.tokens}tokens)`); progressPanel.done(); break
        case 'log_written': progressPanel.event('📝 日志已写入 Issue'); break
      }
    } catch {}
  }

  es.addEventListener('human_gate', (e) => {
    const data = JSON.parse(e.data)
    progressPanel.stage(`⏸️ 暂停：需要人类确认「${data.label}」`)
    progressPanel.event(`请在 GitHub 上给 Issue #${data.issue} 添加 ${data.triggerLabel} 标签，或在控制台点击「批准方案」按钮`)
    progressPanel.done()
  })

  es.addEventListener('stage_start', (e) => {
    const data = JSON.parse(e.data)
    progressPanel.stage(`▶️ ${data.label || data.stage}`)
    document.querySelector('#progress-spinner').style.display = 'inline-block'
  })

  es.addEventListener('stage_done', (e) => {
    try {
      const data = JSON.parse(e.data)
      if (typeof data === 'string') {
        progressPanel.event(`  ✅ 完成`)
        return
      }
      const stage = data.stage || '未知阶段'
      if (data.ok || data.exitCode === 0) progressPanel.event(`  ✅ ${stage} 完成`)
      else progressPanel.error(`  ❌ ${stage} 失败 (exit ${data.exitCode})`)
    } catch {
      progressPanel.event(`  ✅ 完成`)
    }
  })

  es.addEventListener('pipeline_paused', (e) => {
    progressPanel.stage('⏸️ Pipeline 暂停 — 需人类介入')
    progressPanel.done()
  })

  es.addEventListener('pipeline_done', (e) => {
    progressPanel.stage('🏁 Pipeline 全部完成')
    progressPanel.done()
    setTimeout(tick, 2000)
  })

  es.addEventListener('run_done', () => {
    progressPanel.done()
    setTimeout(tick, 2000)
  })

  es.onerror = () => {
    progressPanel.done()
  }

  return es
}

// --- Action button handlers ---
function bindActionButtons() {
  document.querySelectorAll('.btn[data-action]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const action = btn.dataset.action
      const issueNum = parseInt(btn.dataset.issue)

      btn.disabled = true
      btn.textContent = '…处理中'

      try {
        let result
        switch (action) {
          case 'auto-pipeline': {
            const res = await localAPI('POST', '/api/pipeline/auto', { issue: issueNum })
            if (res.ok) {
              progressPanel.open(`⚡ 全流程 Pipeline #${issueNum}`)
              connectSSE(res.runId)
              toast('全流程已启动 — 实时进度面板已打开', 'ok')
            } else {
              toast(res.error || '启动失败', 'err')
            }
            btn.disabled = false
            btn.textContent = '⚡ 一键全流程'
            return // 不自动刷新，SSE 会在完成时触发
          }
          case 'trigger-loop-sse': {
            const loopName = btn.dataset.loop
            const res = await localAPI('POST', '/api/loop/run', { loop: loopName, issue: issueNum })
            if (res.ok) {
              progressPanel.open(`${loopName} #${issueNum}`)
              connectSSE(res.runId)
              toast(`${loopName} 已启动 — 实时进度面板已打开`, 'ok')
            } else {
              toast(res.error || '启动失败', 'err')
            }
            btn.disabled = false
            btn.textContent = btn.textContent.replace('…处理中', '')
            return
          }
          case 'trigger-planner': {
            result = await localAPI('POST', '/api/label/add', { issue: issueNum, label: 'status:plan-requested' })
            if (result.ok) {
              result = await localAPI('POST', '/api/loop/run', { loop: 'planner', issue: issueNum })
              if (result.ok) toast('Planner 已启动，等待约 60s 后刷新页面查看日志和方案', 'ok')
            }
            break
          }
          case 'approve-plan': {
            result = await localAPI('POST', '/api/label/add', { issue: issueNum, label: 'status:plan-approved' })
            if (result.ok) {
              result = await localAPI('POST', '/api/label/remove', { issue: issueNum, label: 'status:plan-review' })
              toast('方案已批准！点击「启动 Builder」继续', 'ok')
            }
            break
          }
          case 'trigger-builder': {
            result = await localAPI('POST', '/api/label/remove', { issue: issueNum, label: 'status:plan-approved' })
            result = await localAPI('POST', '/api/loop/run', { loop: 'builder', issue: issueNum })
            if (result.ok) toast('Builder 已启动，等待约 60-120s 后刷新页面', 'ok')
            break
          }
          case 'trigger-guardian': {
            result = await localAPI('POST', '/api/loop/run', { loop: 'guardian', issue: issueNum })
            if (result.ok) toast('Guardian 已启动，等待约 60s 后刷新页面', 'ok')
            break
          }
          case 'trigger-eval': {
            const evaluator = btn.dataset.eval
            result = await localAPI('POST', '/api/loop/run', { loop: evaluator, issue: issueNum })
            if (result.ok) toast(`${evaluator} 已启动，等待约 30-60s 后刷新页面查看评估结果`, 'ok')
            break
          }
          case 'reset-backlog': {
            const labels = (selectedIssue?.labels || []).map(l => l.name)
            for (const l of labels) {
              if (l.startsWith('status:') && l !== 'status:backlog') {
                await localAPI('POST', '/api/label/remove', { issue: issueNum, label: l })
              }
            }
            await localAPI('POST', '/api/label/add', { issue: issueNum, label: 'status:backlog' })
            toast('已退回 backlog', 'ok')
            break
          }
        }
        if (result && !result.ok) {
          toast(result.error || '操作失败，请检查控制台服务器是否启动', 'err')
        }
      } catch (err) {
        toast(`操作失败: ${err.message}`, 'err')
      }

      btn.disabled = false
      btn.textContent = btn.textContent.replace('…处理中', '')

      // 等待 2 秒后刷新
      if (btn.dataset.action?.includes('trigger')) {
        setTimeout(() => { if (selectedIssue) renderDetail(selectedIssue) }, 3000)
      } else {
        setTimeout(() => { if (selectedIssue) renderDetail(selectedIssue) }, 1000)
      }
    })
  })
}

// --- Status ---
function updateStatus(ok, msg) {
  const el = document.querySelector('#conn-status')
  if (ok) { el.className = 'badge ok'; el.textContent = '已连接' }
  else { el.className = 'badge err'; el.textContent = msg || '错误' }
}

// --- Main tick ---
async function tick() {
  try {
    const allIssues = await gh('/issues?state=open&per_page=50&labels=demo')
    issues = allIssues.filter(i => !i.pull_request)
    renderIssues()
    updateStatus(true)
    document.querySelector('#updated').textContent = `更新于 ${new Date().toLocaleTimeString('zh-CN')}`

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

// --- New Issue Modal (事件委托，不受 innerHTML 刷新影响) ---
document.addEventListener('click', async (e) => {
  // 打开弹窗
  if (e.target.closest('#new-issue-btn')) {
    e.preventDefault()
    document.querySelector('#new-issue-modal').classList.add('open')
    setTimeout(() => document.querySelector('#new-title')?.focus(), 100)
    return
  }

  // 取消
  if (e.target.closest('#modal-cancel')) {
    document.querySelector('#new-issue-modal').classList.remove('open')
    const titleEl = document.querySelector('#new-title')
    const bodyEl = document.querySelector('#new-body')
    if (titleEl) titleEl.value = ''
    if (bodyEl) bodyEl.value = ''
    return
  }

  // 点击遮罩关闭
  if (e.target.classList.contains('modal-overlay') && e.target.classList.contains('open')) {
    document.querySelector('#new-issue-modal').classList.remove('open')
    return
  }

  // 创建 Issue
  if (e.target.closest('#modal-create')) {
    const title = document.querySelector('#new-title')?.value?.trim()
    const description = document.querySelector('#new-body')?.value?.trim()
    if (!title) {
      toast('标题不能为空', 'err')
      return
    }

    const btn = document.querySelector('#modal-create')
    btn.disabled = true
    btn.textContent = '创建中…'

    const result = await localAPI('POST', '/api/issue/create', { title, description })
    if (result.ok) {
      toast('Issue 已创建并加入 backlog', 'ok')
      document.querySelector('#new-issue-modal').classList.remove('open')
      const titleEl = document.querySelector('#new-title')
      const bodyEl = document.querySelector('#new-body')
      if (titleEl) titleEl.value = ''
      if (bodyEl) bodyEl.value = ''
      setTimeout(tick, 1000)
    } else {
      toast(result.error || '创建失败', 'err')
    }
    btn.disabled = false
    btn.textContent = '创建并加入 backlog'
    return
  }
})

// --- Progress panel close ---
document.querySelector('#progress-close').addEventListener('click', () => progressPanel.close())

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
