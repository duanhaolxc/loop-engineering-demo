# Loop Engineering Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在沙盒 GitHub 仓库上搭建 3 个由 label 状态机驱动的 Claude Code Agent Loop（Planner → Builder → Guardian），加证据链可视化看板，用于向领导演示 Loop Engineering 的技术可行性。

**Architecture:** GitHub 仓库是唯一事实源。每个 Loop 是一个独立 GitHub Actions workflow，由 label/PR 事件触发，运行 `claude -p`（headless Claude Code）执行契约 prompt。Agent 之间不通信，只读写 Issue/PR/CI 状态。人类通过 `status:plan-approved` label 行使 Gate。看板是本地静态页面，轮询 GitHub REST API。

**Tech Stack:** Node.js 20 + Express 4 + Vitest 2 + supertest（沙盒应用）；GitHub Actions + `@anthropic-ai/claude-code` CLI（Loop）；原生 HTML/JS（看板）。

## Global Constraints

- 仓库目录：`~/Desktop/loop-engineering-demo`（即本 git 仓库，后续 push 到 GitHub）
- Node 版本：20（`.nvmrc` 与 Actions 统一）
- 所有 label 前缀 `status:`，颜色固定，由 `scripts/setup-labels.sh` 统一创建
- 人类 Gate 的允许操作者存于 repo variable `HUMAN_ACTOR`；API key 存于 secret `ANTHROPIC_API_KEY`
- 每个 Loop 的产出必须带 HTML 注释标记：`<!-- planner:plan -->`、`<!-- plan-sha:<sha256前12位> -->`、`<!-- guardian:review -->`，用于幂等检查
- 所有 workflow 必须同时支持事件触发和 `workflow_dispatch`（带 `issue_number` 输入）以便彩排重放
- ES modules（`"type": "module"`），包管理用 npm

## 跨任务接口约定（各任务实现者必读）

| 约定 | 值 | 定义于 | 消费于 |
|---|---|---|---|
| store API | `createStore(file)` → `{ list(), add({title,url,tags}), remove(id) }` | Task 1 | Task 2 |
| 状态 label | `status:backlog / plan-requested / plan-review / plan-approved / in-review / changes-requested / review-passed / needs-human / blocked` | Task 3 | Task 5/6/7/8 |
| 演示 label | `demo`（预置 Issue 标记，reset 脚本据此清理） | Task 3 | Task 4 |
| plan 标记 | 方案评论含 `<!-- planner:plan -->` | Task 5 | Task 6/7 |
| plan 哈希 | `<!-- plan-sha:<12hex> -->`，sha256(方案评论 body) 前 12 位 | Task 6 写入 PR body | Task 7 校验 |
| 分支命名 | `agent/issue-<N>` | Task 6 | Task 4（清理） |
| Loop prompt 文件 | `.claude/loops/{planner,builder,guardian}.md`，`{{ISSUE_NUMBER}}` 占位 | Task 5/6/7 | 同名 workflow |
| 看板配置 | `dashboard/config.js`（gitignored）：`window.DEMO_CONFIG = { repo: "owner/name", token: "..." }` | Task 8 提供 config.example.js | Task 8 |

---

### Task 1: 沙盒应用 — JSON 存储层（TDD）

**Files:**
- Create: `app/package.json`
- Create: `app/src/store.js`
- Test: `app/tests/store.test.js`
- Create: `.nvmrc`

**Interfaces:**
- Produces: `createStore(file)` → `{ list(): Bookmark[], add({title, url, tags?}): Bookmark, remove(id): boolean }`；`Bookmark = { id:number, title:string, url:string, tags:string[], createdAt:string }`

- [ ] **Step 1: 初始化 package.json 与 Node 版本**

`.nvmrc`:
```
20
```

`app/package.json`:
```json
{
  "name": "bookmark-demo",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node src/start.js",
    "test": "vitest run",
    "lint": "eslint ."
  },
  "dependencies": {
    "express": "^4.19.2"
  },
  "devDependencies": {
    "eslint": "^9.9.0",
    "supertest": "^7.0.0",
    "vitest": "^2.0.5"
  }
}
```

Run: `cd app && npm install`

- [ ] **Step 2: 写失败测试**

`app/tests/store.test.js`:
```js
import { describe, it, expect, beforeEach } from 'vitest'
import { rmSync } from 'node:fs'
import { createStore } from '../src/store.js'

const FILE = '/tmp/bookmarks-test.json'

beforeEach(() => rmSync(FILE, { force: true }))

describe('createStore', () => {
  it('starts empty', () => {
    expect(createStore(FILE).list()).toEqual([])
  })

  it('add assigns incrementing ids and persists', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    const b = store.add({ title: 'B', url: 'https://b.com', tags: ['dev'] })
    expect(a.id).toBe(1)
    expect(b.id).toBe(2)
    expect(b.tags).toEqual(['dev'])
    expect(createStore(FILE).list()).toHaveLength(2)
  })

  it('remove returns true and deletes, false when missing', () => {
    const store = createStore(FILE)
    const a = store.add({ title: 'A', url: 'https://a.com' })
    expect(store.remove(a.id)).toBe(true)
    expect(store.list()).toEqual([])
    expect(store.remove(999)).toBe(false)
  })
})
```

- [ ] **Step 3: 运行确认失败**

Run: `cd app && npx vitest run tests/store.test.js`
Expected: FAIL，`Cannot find module '../src/store.js'`

- [ ] **Step 4: 实现 store.js**

`app/src/store.js`:
```js
import { readFileSync, writeFileSync } from 'node:fs'

export function createStore(file) {
  function load() {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return { bookmarks: [], nextId: 1 }
    }
  }

  function save(data) {
    writeFileSync(file, JSON.stringify(data, null, 2))
  }

  return {
    list() {
      return load().bookmarks
    },
    add({ title, url, tags = [] }) {
      const data = load()
      const bookmark = {
        id: data.nextId,
        title,
        url,
        tags,
        createdAt: new Date().toISOString(),
      }
      data.bookmarks.push(bookmark)
      data.nextId += 1
      save(data)
      return bookmark
    },
    remove(id) {
      const data = load()
      const before = data.bookmarks.length
      data.bookmarks = data.bookmarks.filter((b) => b.id !== id)
      if (data.bookmarks.length === before) return false
      save(data)
      return true
    },
  }
}
```

- [ ] **Step 5: 运行确认通过**

Run: `cd app && npx vitest run tests/store.test.js`
Expected: PASS，3 passed

- [ ] **Step 6: Commit**

```bash
git add .nvmrc app/package.json app/package-lock.json app/src/store.js app/tests/store.test.js
git commit -m "feat(app): JSON bookmark store with tests"
```

---

### Task 2: 沙盒应用 — Express API + 前端（含预置 bug）

**Files:**
- Create: `app/src/server.js`
- Create: `app/src/start.js`
- Test: `app/tests/api.test.js`
- Create: `app/src/public/index.html`
- Create: `app/src/public/app.js`

**Interfaces:**
- Consumes: `createStore`（Task 1）
- Produces: `createApp(store)` → express app；API：`GET/POST /api/bookmarks`、`DELETE /api/bookmarks/:id`
- 预置 bug（Task 4 Issue #1 的素材）：前端 `app.js` 的 `handleDelete` 调用 API 后**不重新渲染列表**

- [ ] **Step 1: 写 API 失败测试**

`app/tests/api.test.js`:
```js
import { describe, it, expect, beforeEach } from 'vitest'
import { rmSync } from 'node:fs'
import request from 'supertest'
import { createApp } from '../src/server.js'
import { createStore } from '../src/store.js'

const FILE = '/tmp/bookmarks-api-test.json'
let app

beforeEach(() => {
  rmSync(FILE, { force: true })
  app = createApp(createStore(FILE))
})

describe('bookmarks API', () => {
  it('GET returns empty array initially', async () => {
    const res = await request(app).get('/api/bookmarks')
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
  })

  it('POST creates and GET lists', async () => {
    await request(app)
      .post('/api/bookmarks')
      .send({ title: 'Claude', url: 'https://claude.ai', tags: ['ai'] })
      .expect(201)
    const res = await request(app).get('/api/bookmarks')
    expect(res.body).toHaveLength(1)
    expect(res.body[0].title).toBe('Claude')
  })

  it('POST without title or url returns 400', async () => {
    await request(app).post('/api/bookmarks').send({ title: 'x' }).expect(400)
  })

  it('DELETE removes and returns 204; missing returns 404', async () => {
    const created = await request(app)
      .post('/api/bookmarks')
      .send({ title: 'A', url: 'https://a.com' })
    await request(app).delete(`/api/bookmarks/${created.body.id}`).expect(204)
    await request(app).delete(`/api/bookmarks/${created.body.id}`).expect(404)
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd app && npx vitest run tests/api.test.js`
Expected: FAIL，`Cannot find module '../src/server.js'`

- [ ] **Step 3: 实现 server.js 与 start.js**

`app/src/server.js`:
```js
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

  return app
}
```

`app/src/start.js`:
```js
import { createApp } from './server.js'
import { createStore } from './store.js'

const app = createApp(createStore(process.env.DATA_FILE ?? './bookmarks.json'))
app.listen(process.env.PORT ?? 3000, () => {
  console.log(`bookmark-demo listening on :${process.env.PORT ?? 3000}`)
})
```

- [ ] **Step 4: 运行确认通过**

Run: `cd app && npx vitest run`
Expected: PASS，7 passed（含 store 3 个）

- [ ] **Step 5: 写前端（含预置 bug）**

`app/src/public/index.html`:
```html
<!doctype html>
<html lang="zh">
  <head>
    <meta charset="utf-8" />
    <title>Bookmark Demo</title>
    <style>
      body { font-family: system-ui; max-width: 640px; margin: 2rem auto; }
      li { display: flex; gap: .5rem; align-items: center; margin: .25rem 0; }
      input { padding: .4rem; }
      button { padding: .4rem .8rem; }
    </style>
  </head>
  <body>
    <h1>Bookmarks</h1>
    <form id="add-form">
      <input id="title" placeholder="title" required />
      <input id="url" placeholder="https://..." required />
      <button type="submit">Add</button>
    </form>
    <ul id="list"></ul>
    <script type="module" src="/app.js"></script>
  </body>
</html>
```

`app/src/public/app.js`:
```js
async function render() {
  const res = await fetch('/api/bookmarks')
  const bookmarks = await res.json()
  const list = document.querySelector('#list')
  list.innerHTML = ''
  for (const b of bookmarks) {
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

render()
```

- [ ] **Step 6: 手工验证 + lint 配置**

`app/eslint.config.js`:
```js
export default [
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      'no-unused-vars': 'error',
      'no-undef': 'off',
    },
  },
  { ignores: ['node_modules/**'] },
]
```

Run: `cd app && npm run lint && DATA_FILE=/tmp/demo.json npm start`（curl 验证 `POST /api/bookmarks` 后 `GET` 可见；Ctrl-C 停止）

- [ ] **Step 7: Commit**

```bash
git add app/src app/tests/api.test.js app/eslint.config.js
git commit -m "feat(app): express API, frontend, seeded delete-refresh bug"
```

---

### Task 3: CI + 仓库加固（label 状态机 / 分支保护 / secrets）

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `scripts/setup-labels.sh`

**Interfaces:**
- Produces: CI check 名称 `test`（分支保护依赖）；全部 `status:*` label（见跨任务接口表）

- [ ] **Step 1: 写 CI workflow**

`.github/workflows/ci.yml`:
```yaml
name: ci
on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: app
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
          cache-dependency-path: app/package-lock.json
      - run: npm ci
      - run: npm run lint
      - run: npm test
```

- [ ] **Step 2: 写 label 初始化脚本**

`scripts/setup-labels.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail

labels=(
  "demo|fef2c0|Demo seed issue"
  "status:backlog|e4e669|Backlog"
  "status:plan-requested|1d76db|Planner loop trigger"
  "status:plan-review|fbca04|Plan awaiting human approval"
  "status:plan-approved|0e8a16|HUMAN GATE: approved plan, builder trigger"
  "status:in-review|5319e7|PR awaiting guardian review"
  "status:changes-requested|d93f0b|Guardian requested changes, builder re-trigger"
  "status:review-passed|0e8a16|Guardian passed, ready for human merge"
  "status:needs-human|b60205|Agent stopped, human required"
  "status:blocked|b60205|Builder exhausted retries"
)

for entry in "${labels[@]}"; do
  IFS='|' read -r name color desc <<<"$entry"
  gh label create "$name" --color "$color" --description "$desc" --force
done
echo "labels ready"
```

Run: `chmod +x scripts/setup-labels.sh`

- [ ] **Step 3: Push 仓库到 GitHub 并验证 CI 绿**

```bash
git add .github scripts
git commit -m "ci: lint+test workflow, label setup script"
gh repo create loop-engineering-demo --public --source . --push
./scripts/setup-labels.sh
gh run list --workflow ci.yml --limit 1
```

Expected: CI run 状态 `success`。若失败，修复后重推。

- [ ] **Step 4: 分支保护 + secrets/vars**

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

gh api repos/$REPO/branches/main/protection -X PUT --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["test"] },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false
}
JSON

gh secret set ANTHROPIC_API_KEY          # 交互粘贴 key
gh variable set HUMAN_ACTOR --body "$(gh api user -q .login)"
```

Expected: `gh api repos/$REPO/branches/main/protection --jq .required_status_checks.contexts` 输出 `["test"]`。

---

### Task 4: 预置 Issues + Reset 脚本

**Files:**
- Create: `scripts/issues/01-delete-refresh-bug.md`
- Create: `scripts/issues/02-tag-filter.md`
- Create: `scripts/issues/03-ambiguous-search.md`
- Create: `scripts/reset-demo.sh`

**Interfaces:**
- Consumes: label `demo`（Task 3）
- Produces: reset 后 3 个 open Issue（`demo` + `status:backlog`），无 `agent/*` 分支、无相关 PR

- [ ] **Step 1: 写三个 Issue 模板**

`scripts/issues/01-delete-refresh-bug.md`:
```markdown
## 问题
在书签列表点击 Delete 删除一条书签后，页面列表不刷新，被删的书签仍然显示，刷新页面后才消失。

## 用户影响
用户无法确认删除是否成功，可能重复点击。

## 期望行为
删除成功后列表立即移除该条目，无需手动刷新页面。

## 范围说明
仅修复前端刷新问题，不改动 API。
```

`scripts/issues/02-tag-filter.md`:
```markdown
## 需求
书签创建时已支持 tags 字段，但页面无法按标签筛选。

## 期望行为
列表上方增加一个标签筛选输入框，输入标签后仅显示包含该标签的书签；清空输入框恢复全部。

## 范围说明
前端筛选即可，不需要新 API 参数；不需要多标签组合筛选。
```

`scripts/issues/03-ambiguous-search.md`:
```markdown
## 需求
搜索不太好用，改进一下。
```

（故意歧义，用于演示 Planner Stop。）

- [ ] **Step 2: 写 reset 脚本**

`scripts/reset-demo.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail

REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

echo "== closing agent PRs and deleting branches =="
gh pr list --state open --json number,headRefName \
  --jq '.[] | select(.headRefName | startswith("agent/")) | .number' \
  | xargs -r -n1 gh pr close --delete-branch

echo "== deleting demo issues =="
gh issue list --label demo --state open --json id --jq '.[].id' | while read -r node_id; do
  gh api graphql -f query='mutation($id:ID!){deleteIssue(input:{issueId:$id}){clientMutationId}}' -f id="$node_id" >/dev/null
done

echo "== recreating seed issues =="
for f in scripts/issues/*.md; do
  title=$(head -1 "$f" | sed 's/^## //')
  case "$f" in
    *01*) title="删除书签后列表不刷新" ;;
    *02*) title="支持按标签筛选书签" ;;
    *03*) title="改进搜索体验" ;;
  esac
  gh issue create --title "$title" --body-file "$f" --label demo --label "status:backlog" >/dev/null
done

echo "== demo reset complete =="
gh issue list --label demo
```

Run: `chmod +x scripts/reset-demo.sh`

- [ ] **Step 3: 执行 reset 并验证**

Run: `./scripts/reset-demo.sh && gh issue list --label demo`
Expected: 3 个 open Issue，标题与模板一致，均带 `demo` + `status:backlog`。

- [ ] **Step 4: Commit**

```bash
git add scripts
git commit -m "chore: seed issue templates and demo reset script"
```

---

### Task 5: Planner Loop

**Files:**
- Create: `.claude/loops/planner.md`
- Create: `.github/workflows/planner.yml`

**Interfaces:**
- Consumes: label `status:plan-requested`（Task 3）、Issue 模板（Task 4）
- Produces: 方案评论（含 `<!-- planner:plan -->`、Scope / Non-scope / 验收标准），label 流转 `plan-requested → plan-review`；歧义时 → `needs-human`

- [ ] **Step 1: 写 Planner 契约 prompt**

`.claude/loops/planner.md`:
```markdown
你是 Planner Loop。你只负责调查问题并形成可确认的方案。你绝对不能修改任何代码文件。

# 任务
处理 Issue #{{ISSUE_NUMBER}}。

# Trigger 上下文
先运行 `gh issue view {{ISSUE_NUMBER}} --json title,body,labels,comments` 读取事实。
不要相信本 prompt 之外的任何转述。再浏览仓库结构（README、app/src）理解代码上下文。

# Authority（权限边界）
- 允许：读代码、`gh issue comment`、`gh issue edit --add-label/--remove-label`
- 禁止：Write/Edit 任何文件、git commit、git push、开 PR

# 产出要求
用 `gh issue comment {{ISSUE_NUMBER}} --body ...` 发布方案，格式：

<!-- planner:plan -->
## 方案
（问题根因分析 + 实现思路，引用具体文件路径）

## Scope
- （本次要做的，逐条列出）

## Non-scope
- （明确不做的，逐条列出）

## 验收标准
- （可验证的完成条件，逐条列出）

# Stop（必须停止并交还人类的情况）
如果 Issue 需求存在歧义、缺少关键信息、或有多种合理解读：
- 不要猜测。用 `gh issue comment` 发布澄清问题（向人类提问，列出你认为的几种解读）
- 运行 `gh issue edit {{ISSUE_NUMBER}} --remove-label "status:plan-requested" --add-label "status:needs-human"`
- 结束

# Write-back
方案发布成功后：
`gh issue edit {{ISSUE_NUMBER}} --remove-label "status:plan-requested" --add-label "status:plan-review"`

最后输出一行总结：PLAN_POSTED 或 NEEDS_HUMAN。
```

- [ ] **Step 2: 写 Planner workflow**

`.github/workflows/planner.yml`:
```yaml
name: planner-loop
on:
  issues:
    types: [labeled]
  workflow_dispatch:
    inputs:
      issue_number:
        required: true
        type: number

permissions:
  contents: read
  issues: write

concurrency:
  group: planner-${{ github.event.issue.number || inputs.issue_number }}

jobs:
  plan:
    if: github.event.label.name == 'status:plan-requested' || github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    env:
      ISSUE_NUMBER: ${{ github.event.issue.number || inputs.issue_number }}
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    steps:
      - uses: actions/checkout@v4

      - id: dup
        name: Idempotency — skip if plan already posted
        run: |
          found=$(gh api repos/${{ github.repository }}/issues/$ISSUE_NUMBER/comments \
            --jq '[.[].body | contains("<!-- planner:plan -->")] | any')
          echo "skip=$found" >> "$GITHUB_OUTPUT"

      - name: Install Claude Code
        if: steps.dup.outputs.skip != 'true'
        run: npm install -g @anthropic-ai/claude-code

      - name: Run Planner Loop
        if: steps.dup.outputs.skip != 'true'
        run: |
          prompt=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/planner.md)
          claude -p "$prompt" \
            --allowedTools "Read,Grep,Glob,Bash(gh issue *),Bash(ls *),Bash(cat *)" \
            --output-format text
```

- [ ] **Step 3: 验证 Planner —— 正常路径**

```bash
git add .claude .github/workflows/planner.yml
git commit -m "feat(loops): planner loop with stop-on-ambiguity contract"
git push

ISSUE=$(gh issue list --label demo --search "删除书签" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:backlog" --add-label "status:plan-requested"
gh run list --workflow planner.yml --limit 1   # 等待 success
gh issue view "$ISSUE" --comments              # 应看到 <!-- planner:plan --> 方案
gh issue view "$ISSUE" --json labels -q '.labels[].name'  # 应含 status:plan-review
```

- [ ] **Step 4: 验证 Planner —— 歧义 Stop 路径**

```bash
ISSUE=$(gh issue list --label demo --search "搜索" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:backlog" --add-label "status:plan-requested"
# 等待 workflow 完成后：
gh issue view "$ISSUE" --json labels -q '.labels[].name'  # 应含 status:needs-human
gh issue view "$ISSUE" --comments                          # 应看到澄清问题而非方案
```

Expected: 两条路径均符合预期。若 Planner 越权写代码，收紧 allowedTools 后重跑。验证完执行 `./scripts/reset-demo.sh` 恢复。

---

### Task 6: Builder Loop（含人类 Gate 校验 + plan 哈希绑定）

**Files:**
- Create: `.claude/loops/builder.md`
- Create: `.github/workflows/builder.yml`

**Interfaces:**
- Consumes: `status:plan-approved` / `status:changes-requested` label、Planner 方案评论（Task 5）
- Produces: 分支 `agent/issue-<N>`、PR（body 含 `<!-- plan-sha:12hex -->`）、label `→ in-review`；人类 Gate：仅 `HUMAN_ACTOR` 可触发

- [ ] **Step 1: 写 Builder 契约 prompt**

`.claude/loops/builder.md`:
```markdown
你是 Builder Loop。你只负责实现【已确认的方案】。你不能扩大范围。

# 任务
实现 Issue #{{ISSUE_NUMBER}} 的方案。

# Trigger 上下文（必须全部重新读取，不要相信转述）
1. `gh issue view {{ISSUE_NUMBER}} --json title,body,labels,comments` —— 找到含 `<!-- planner:plan -->` 的方案评论
2. 阅读方案涉及的全部代码文件
3. `git fetch origin main && git log origin/main -5` —— 确认基于最新 main

# Authority（权限边界）
- 允许：Read/Write/Edit 代码、`git` 分支操作、`gh pr create`、`gh issue edit` 改 label
- 禁止：推送到 main、修改 `status:plan-approved` 之外的状态语义、做 Non-scope 里列出的任何事
- 分支命名必须是 agent/issue-{{ISSUE_NUMBER}}

# 工作流程
1. 基于 origin/main 创建分支：`git checkout -b agent/issue-{{ISSUE_NUMBER}} origin/main`
2. 严格按方案的 Scope 实现。每做一件事前问自己：这在 Scope 里吗？不在就停下来不做。
3. 运行 `cd app && npm test && npm run lint`，必须全绿
4. 计算方案哈希：PLAN_SHA=$(gh issue view {{ISSUE_NUMBER}} --json comments --jq '[.comments[].body | select(contains("<!-- planner:plan -->"))][-1]' | shasum -a 256 | cut -c1-12)
5. 提交并推送分支，然后开 PR：
   gh pr create --title "fix: issue #{{ISSUE_NUMBER}} ..." --body "...(摘要)...

   <!-- plan-sha:${PLAN_SHA} -->
   Closes #{{ISSUE_NUMBER}}" --label "status:in-review"

# Verifier（完成证据）
- CI 全绿是硬性要求。若 CI 失败，读取失败日志修复后重新推送。最多修复 2 次。
- 2 次后仍失败：gh issue edit {{ISSUE_NUMBER}} --remove-label "status:plan-approved" --add-label "status:blocked"，评论说明失败原因，结束。

# Stop（必须停止并交还人类）
- 方案评论与本 Issue 状态明显矛盾（如需求已变更）
- 实现需要触碰 Non-scope 条目
遇到以上情况：评论说明，label 改为 status:needs-human，结束。

# Write-back
PR 创建成功后：
gh issue edit {{ISSUE_NUMBER}} --remove-label "status:plan-approved" --add-label "status:in-review"
（若是 changes-requested 回流，则移除 status:changes-requested）

最后输出一行总结：PR_CREATED=<url> 或 BLOCKED 或 NEEDS_HUMAN。
```

- [ ] **Step 2: 写 Builder workflow（含人类 Gate 硬校验）**

`.github/workflows/builder.yml`:
```yaml
name: builder-loop
on:
  issues:
    types: [labeled]
  workflow_dispatch:
    inputs:
      issue_number:
        required: true
        type: number

permissions:
  contents: write
  issues: write
  pull-requests: write

concurrency:
  group: builder-${{ github.event.issue.number || inputs.issue_number }}

jobs:
  build:
    if: >-
      github.event.label.name == 'status:plan-approved' ||
      github.event.label.name == 'status:changes-requested' ||
      github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    env:
      ISSUE_NUMBER: ${{ github.event.issue.number || inputs.issue_number }}
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    steps:
      - uses: actions/checkout@v4

      - name: Human Gate — plan-approved must come from a human
        if: github.event_name == 'issues' && github.event.label.name == 'status:plan-approved'
        run: |
          if [ "${{ github.event.sender.login }}" != "${{ vars.HUMAN_ACTOR }}" ]; then
            echo "plan-approved from non-human actor: ${{ github.event.sender.login }}"
            gh issue comment "$ISSUE_NUMBER" --body "⛔ \`status:plan-approved\` 只能由人类添加，本次触发已拒绝。"
            gh issue edit "$ISSUE_NUMBER" --remove-label "status:plan-approved" --add-label "status:plan-review"
            exit 1
          fi

      - id: dup
        name: Idempotency — skip if PR already open for this issue
        run: |
          found=$(gh pr list --state open --head "agent/issue-$ISSUE_NUMBER" --json number --jq 'length > 0')
          echo "skip=$found" >> "$GITHUB_OUTPUT"

      - name: Install Claude Code
        if: steps.dup.outputs.skip != 'true'
        run: npm install -g @anthropic-ai/claude-code

      - name: Configure git identity
        if: steps.dup.outputs.skip != 'true'
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

      - name: Run Builder Loop
        if: steps.dup.outputs.skip != 'true'
        run: |
          prompt=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/builder.md)
          claude -p "$prompt" \
            --allowedTools "Read,Write,Edit,Grep,Glob,Bash(git *),Bash(gh *),Bash(npm *),Bash(cd *),Bash(ls *),Bash(cat *),Bash(shasum *)" \
            --output-format text
```

- [ ] **Step 3: 端到端验证 Builder（正常路径）**

```bash
git add .claude/loops/builder.md .github/workflows/builder.yml
git commit -m "feat(loops): builder loop with human gate and plan-sha binding"
git push

./scripts/reset-demo.sh
ISSUE=$(gh issue list --label demo --search "删除书签" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:backlog" --add-label "status:plan-requested"
# 等 planner 完成、确认 plan-review 后：
gh issue edit "$ISSUE" --remove-label "status:plan-review" --add-label "status:plan-approved"
gh run list --workflow builder.yml --limit 1   # 等 success
gh pr list --head "agent/issue-$ISSUE"          # 应看到 PR，带 status:in-review
gh pr view --json body -q .body | grep 'plan-sha'  # 应匹配
gh pr checks                                     # 等 CI 绿
```

- [ ] **Step 4: 验证人类 Gate（负路径）**

用一个非 HUMAN_ACTOR 的 token（或临时把 `HUMAN_ACTOR` 改成不存在的用户）给另一 Issue 贴 `plan-approved`：
Expected: workflow 失败、Issue 收到拒绝评论、label 回退 `plan-review`。验证后恢复 `HUMAN_ACTOR` 并 `./scripts/reset-demo.sh`。

---

### Task 7: Guardian Loop（证据化 Review + 授权失效检测）

**Files:**
- Create: `.claude/loops/guardian.md`
- Create: `.github/workflows/guardian.yml`

**Interfaces:**
- Consumes: PR（含 `plan-sha`，Task 6）、Planner 方案评论（Task 5）、CI 结果（Task 3）
- Produces: PR Review（含 `<!-- guardian:review -->`，引用 Diff 行 + CI 证据），label `→ review-passed / changes-requested`；plan 被篡改时 label 回退 `plan-review`

- [ ] **Step 1: 写 Guardian 契约 prompt**

`.claude/loops/guardian.md`:
```markdown
你是 Guardian Loop。你负责 Review 当前 PR 并维护问题状态。你不能修改任何代码，不能推送，不能合并。

# 任务
Review Issue #{{ISSUE_NUMBER}} 关联的 PR（分支 agent/issue-{{ISSUE_NUMBER}}）。

# Trigger 上下文（必须全部重新读取）
1. `gh pr view --json number,body,headRefOid,files,reviews,labels`
2. `gh pr diff` —— 完整 Diff
3. `gh issue view {{ISSUE_NUMBER}} --json title,body,comments` —— 原始需求与方案（含 <!-- planner:plan --> 的评论）
4. `gh pr checks` —— CI 结果
5. 方案哈希一致性：重新计算方案评论 body 的 sha256 前 12 位，与 PR body 中 <!-- plan-sha:... --> 比对。
   若不一致：说明方案在授权后被修改，授权失效。
   执行：`gh issue edit {{ISSUE_NUMBER}} --remove-label "status:in-review" --add-label "status:plan-review"`，
   评论说明「方案已变更，原授权失效，请人类重新确认」，结束。

# Authority（权限边界）
- 允许：`gh pr review`、`gh pr comment`、`gh issue edit` 改 label
- 禁止：Write/Edit、git push、gh pr merge、gh pr close

# Review 标准
- Diff 是否实现了方案 Scope 的每一条？是否触碰了 Non-scope？
- CI 是否全绿（引用具体 check 名称与结论作为证据）
- 代码质量：明显 bug、安全问题、测试缺失

# 产出
通过 gh pr review 提交，body 必须以 <!-- guardian:review --> 开头，且：
- 每个结论必须引用证据：`app/src/public/app.js:42` 形式的行号，或 CI check 名称
- 通过：`gh pr review --approve --body "..."`，然后
  `gh issue edit {{ISSUE_NUMBER}} --remove-label "status:in-review" --add-label "status:review-passed"`
- 不通过：`gh pr review --request-changes --body "..."`，然后
  `gh issue edit {{ISSUE_NUMBER}} --remove-label "status:in-review" --add-label "status:changes-requested"`

# Stop
- 需求不清、方案与 Issue 矛盾、或发现高风险问题（数据丢失、安全）：
  评论说明，label 改为 status:needs-human，结束。

最后输出一行总结：APPROVED / CHANGES_REQUESTED / PLAN_INVALIDATED / NEEDS_HUMAN。
```

- [ ] **Step 2: 写 Guardian workflow**

`.github/workflows/guardian.yml`:
```yaml
name: guardian-loop
on:
  pull_request:
    types: [opened, synchronize, labeled]
  workflow_dispatch:
    inputs:
      issue_number:
        required: true
        type: number

permissions:
  contents: read
  issues: write
  pull-requests: write
  checks: read

concurrency:
  group: guardian-${{ github.event.pull_request.number || inputs.issue_number }}

jobs:
  review:
    if: >-
      contains(github.event.pull_request.labels.*.name, 'status:in-review') ||
      github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    env:
      ISSUE_NUMBER: ${{ inputs.issue_number || '' }}
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Resolve issue number from PR branch
        if: env.ISSUE_NUMBER == ''
        run: |
          branch="${{ github.event.pull_request.head.ref }}"
          echo "ISSUE_NUMBER=${branch#agent/issue-}" >> "$GITHUB_ENV"

      - name: Wait for CI on PR head
        run: |
          gh pr checks --watch --interval 15 --fail-fast || true
          gh pr checks
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        timeout-minutes: 10

      - id: dup
        name: Idempotency — skip if guardian already reviewed this head SHA
        run: |
          head="${{ github.event.pull_request.head.sha || '' }}"
          found=$(gh pr view --json reviews \
            --jq --arg head "$head" '[.reviews[] | select(.commit.oid == $head and (.body | contains("<!-- guardian:review -->")))] | length > 0')
          echo "skip=$found" >> "$GITHUB_OUTPUT"

      - name: Install Claude Code
        if: steps.dup.outputs.skip != 'true'
        run: npm install -g @anthropic-ai/claude-code

      - name: Run Guardian Loop
        if: steps.dup.outputs.skip != 'true'
        run: |
          prompt=$(sed "s/{{ISSUE_NUMBER}}/$ISSUE_NUMBER/g" .claude/loops/guardian.md)
          claude -p "$prompt" \
            --allowedTools "Read,Grep,Glob,Bash(gh pr *),Bash(gh issue *),Bash(gh api *),Bash(shasum *),Bash(ls *),Bash(cat *)" \
            --output-format text
```

注意：本地验证时 workflow_dispatch 路径需要在仓库默认分支 checkout 后先 `gh pr checkout agent/issue-N`，Guardian prompt 中的 `gh pr` 命令依赖 PR 上下文；在 workflow 的 Run 步骤前补一步：

```yaml
      - name: Checkout PR head for diff context
        if: steps.dup.outputs.skip != 'true'
        run: gh pr checkout "agent/issue-$ISSUE_NUMBER" || gh pr view
```

- [ ] **Step 3: 端到端验证 Guardian（正常路径）**

```bash
git add .claude/loops/guardian.md .github/workflows/guardian.yml
git commit -m "feat(loops): guardian loop with evidence-cited review and plan invalidation"
git push

./scripts/reset-demo.sh
# 走完整链路：plan-requested → 人批 plan-approved → builder 开 PR（自动触发 guardian）
gh run list --limit 5          # 观察 planner/builder/guardian 依次 success
gh pr view --json reviews -q '.reviews[-1].body'   # 应含 <!-- guardian:review --> 与行号引用
gh issue list --label demo     # 目标 Issue 应为 status:review-passed
```

- [ ] **Step 4: 验证授权失效（彩蛋路径）**

Builder 开 PR 后、Guardian 运行前，手工编辑方案评论（`gh api repos/{owner}/{repo}/issues/comments/{comment-id} -X PATCH -f body=...`，改一个字）：
Expected: Guardian 输出 PLAN_INVALIDATED，Issue label 回退 `status:plan-review`，PR 评论提示授权失效。验证后 `./scripts/reset-demo.sh`。

---

### Task 8: 可视化看板

**Files:**
- Create: `dashboard/index.html`
- Create: `dashboard/app.js`
- Create: `dashboard/config.example.js`
- Modify: `.gitignore`（追加 `dashboard/config.js`）

**Interfaces:**
- Consumes: GitHub REST API（issues/comments/actions/runs），repo 坐标与只读 token 来自 `dashboard/config.js`
- Produces: 本地 `npx serve dashboard` 可访问的看板页面，10s 轮询

- [ ] **Step 1: 写看板页面**

`dashboard/index.html`:
```html
<!doctype html>
<html lang="zh">
  <head>
    <meta charset="utf-8" />
    <title>Loop Engineering Demo Board</title>
    <style>
      :root { --col: #f6f8fa; --border: #d0d7de; }
      body { font-family: system-ui; margin: 0; background: #fff; }
      header { padding: 12px 20px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 16px; }
      header h1 { font-size: 18px; margin: 0; }
      #loops { display: flex; gap: 8px; margin-left: auto; }
      .loop { padding: 4px 12px; border-radius: 12px; border: 1px solid var(--border); font-size: 13px; color: #57606a; }
      .loop.active { background: #1d76db; color: #fff; border-color: #1d76db; animation: pulse 1.2s infinite; }
      @keyframes pulse { 50% { opacity: .55; } }
      #board { display: flex; gap: 12px; padding: 16px 20px; overflow-x: auto; }
      .lane { min-width: 230px; background: var(--col); border-radius: 8px; padding: 8px; }
      .lane h2 { font-size: 13px; margin: 4px 6px 10px; color: #57606a; }
      .card { background: #fff; border: 1px solid var(--border); border-radius: 6px; padding: 10px; margin-bottom: 8px; cursor: pointer; }
      .card:hover { border-color: #1d76db; }
      .card .num { color: #57606a; font-size: 12px; }
      #detail { position: fixed; right: 0; top: 0; bottom: 0; width: 420px; background: #fff; border-left: 1px solid var(--border); padding: 20px; overflow-y: auto; display: none; }
      #detail.open { display: block; }
      .evidence { border-left: 3px solid #1d76db; padding: 6px 10px; margin: 8px 0; font-size: 13px; }
      .evidence a { color: #1d76db; }
      .evidence .kind { font-weight: 600; }
      #close { float: right; }
    </style>
  </head>
  <body>
    <header>
      <h1>Loop Engineering Demo</h1>
      <span id="updated" style="color:#57606a;font-size:12px"></span>
      <div id="loops">
        <span class="loop" data-loop="planner-loop">Planner</span>
        <span class="loop" data-loop="builder-loop">Builder</span>
        <span class="loop" data-loop="guardian-loop">Guardian</span>
      </div>
    </header>
    <div id="board"></div>
    <aside id="detail"><button id="close">✕</button><div id="detail-body"></div></aside>
    <script src="/config.js"></script>
    <script type="module" src="/app.js"></script>
  </body>
</html>
```

- [ ] **Step 2: 写看板逻辑**

`dashboard/app.js`:
```js
const { repo, token } = window.DEMO_CONFIG
const LANES = [
  'status:backlog', 'status:plan-requested', 'status:plan-review',
  'status:plan-approved', 'status:in-review', 'status:changes-requested',
  'status:review-passed', 'status:needs-human', 'status:blocked',
]

const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }

async function gh(path) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers })
  if (!res.ok) throw new Error(`${res.status} ${path}`)
  return res.json()
}

function statusOf(issue) {
  const names = issue.labels.map((l) => l.name)
  return LANES.find((l) => names.includes(l)) ?? 'status:backlog'
}

async function renderBoard() {
  const issues = (await gh('/issues?state=open&per_page=100&labels=demo'))
    .filter((i) => !i.pull_request)
  const board = document.querySelector('#board')
  board.innerHTML = ''
  for (const lane of LANES) {
    const col = document.createElement('div')
    col.className = 'lane'
    col.innerHTML = `<h2>${lane.replace('status:', '')}</h2>`
    for (const issue of issues.filter((i) => statusOf(i) === lane)) {
      const card = document.createElement('div')
      card.className = 'card'
      card.innerHTML = `<div class="num">#${issue.number}</div><div>${issue.title}</div>`
      card.addEventListener('click', () => showDetail(issue))
      col.append(card)
    }
    board.append(col)
  }
}

async function renderLoops() {
  const { workflow_runs } = await gh('/actions/runs?per_page=10')
  const running = new Set(
    workflow_runs.filter((r) => r.status === 'in_progress' || r.status === 'queued')
      .map((r) => r.name),
  )
  for (const el of document.querySelectorAll('.loop')) {
    el.classList.toggle('active', running.has(el.dataset.loop))
  }
}

async function showDetail(issue) {
  const detail = document.querySelector('#detail')
  detail.classList.add('open')
  const body = document.querySelector('#detail-body')
  body.innerHTML = `<h3>#${issue.number} ${issue.title}</h3><p>加载证据链…</p>`

  const [comments, prs] = await Promise.all([
    gh(`/issues/${issue.number}/comments?per_page=100`),
    gh(`/pulls?state=all&per_page=100`),
  ])
  const pr = prs.find((p) => p.head.ref === `agent/issue-${issue.number}`)

  const items = []
  const plan = comments.findLast((c) => c.body.includes('<!-- planner:plan -->'))
  if (plan) items.push({ kind: '方案（Planner）', at: plan.created_at, url: plan.html_url, text: '含 Scope / Non-scope / 验收标准' })
  for (const c of comments.filter((c) => !c.body.includes('<!--'))) {
    items.push({ kind: '讨论', at: c.created_at, url: c.html_url, text: c.body.slice(0, 80) })
  }
  if (pr) {
    items.push({ kind: 'PR（Builder）', at: pr.created_at, url: pr.html_url, text: pr.title })
    const checks = await gh(`/commits/${pr.head.sha}/check-runs`)
    for (const run of checks.check_runs) {
      items.push({ kind: `CI: ${run.name}`, at: run.completed_at ?? run.started_at, url: run.html_url, text: run.conclusion ?? run.status })
    }
    const reviews = await gh(`/pulls/${pr.number}/reviews`)
    for (const r of reviews.filter((r) => r.body.includes('<!-- guardian:review -->'))) {
      items.push({ kind: `Review（Guardian）`, at: r.submitted_at, url: r.html_url, text: r.state })
    }
  }
  items.sort((a, b) => new Date(a.at) - new Date(b.at))

  body.innerHTML = `<h3>#${issue.number} ${issue.title}</h3>` + items.map((i) => `
    <div class="evidence">
      <div class="kind">${i.kind}</div>
      <div>${i.text}</div>
      <a href="${i.url}" target="_blank">查看原始记录 →</a>
    </div>`).join('')
}

document.querySelector('#close').addEventListener('click', () =>
  document.querySelector('#detail').classList.remove('open'))

async function tick() {
  try {
    await Promise.all([renderBoard(), renderLoops()])
    document.querySelector('#updated').textContent = `更新于 ${new Date().toLocaleTimeString()}`
  } catch (e) {
    document.querySelector('#updated').textContent = `API 错误: ${e.message}`
  }
}

tick()
setInterval(tick, 10_000)
```

- [ ] **Step 3: 配置与忽略**

`dashboard/config.example.js`:
```js
// 复制为 config.js。token 用只读 fine-grained PAT（仅需 repo 只读 + actions 只读），不得提交。
window.DEMO_CONFIG = { repo: 'OWNER/loop-engineering-demo', token: 'github_pat_...' }
```

`.gitignore` 追加：
```
dashboard/config.js
node_modules/
bookmarks.json
```

- [ ] **Step 4: 验证看板**

```bash
cp dashboard/config.example.js dashboard/config.js  # 填入真实 repo 与只读 token
npx serve dashboard -l 4000
# 浏览器打开 http://localhost:4000：看板显示 3 个 Issue 在 backlog 列
# 给某 Issue 贴 status:plan-requested，10s 内卡片移动且 Planner 灯亮
```

- [ ] **Step 5: Commit**

```bash
git add dashboard/index.html dashboard/app.js dashboard/config.example.js .gitignore
git commit -m "feat(dashboard): state machine kanban with evidence timeline"
```

---

### Task 9: 端到端彩排 + 录屏 + 演示脚本

**Files:**
- Create: `docs/demo-script.md`

**Interfaces:**
- Consumes: 全部前序任务

- [ ] **Step 1: 完整彩排 ×2**

每次执行：
```bash
./scripts/reset-demo.sh
npx serve dashboard -l 4000   # 看板全程可见
```
按 `docs/demo-script.md`（下一步写）走完全流程，记录每一步耗时与意外。任何问题修复后重新彩排。

- [ ] **Step 2: 写演示脚本**

`docs/demo-script.md`:
```markdown
# 演示脚本（约 10 分钟）

前置：看板打开、终端打开、3 个 Issue 在 backlog。

1. **背景（1 min）**：研发流程拆成 3 个 Agent Loop，彼此不聊天，只通过 GitHub 状态协作。
2. **Planner（2 min）**：给「删除书签后列表不刷新」贴 status:plan-requested → 看板 Planner 灯亮 → 方案评论出现（含 Scope/Non-scope/验收标准）→ 卡片移到 plan-review。
3. **Stop 演示（1.5 min）**：给「改进搜索体验」贴 plan-requested → Planner 拒绝猜测、反问人类 → 卡片移到 needs-human。
4. **人类 Gate + Builder（3 min）**：给 Issue 1 贴 status:plan-approved（强调只有人能贴）→ Builder 建分支、写代码、CI 跑绿、开 PR。
5. **Guardian（1.5 min）**：Guardian 自动 Review，引用 Diff 行号 + CI 证据 → review-passed。
6. **彩蛋（1 min）**：编辑方案评论 → Guardian 检测 plan-sha 不一致 → 授权自动失效，回退 plan-review。
7. **收尾**：人类合并 PR。三条核心主张：状态机驱动、证据闭环、人是授权者不是执行者。
```

- [ ] **Step 3: 录屏备份**

QuickTime / `screencapture` 录两条完整路径：① 成功全链路 ② 陷阱 Issue + 授权失效。存 `~/Desktop/loop-demo-backup/`。

- [ ] **Step 4: 最终 Commit**

```bash
git add docs/demo-script.md
git commit -m "docs: demo walkthrough script"
git push
```

---

## Self-Review 记录

- **Spec 覆盖**：spec §4 沙盒（Task 1-2）、§5 状态机（Task 3-4）、§6 三 Loop + 硬边界（Task 5-7）、§7 看板（Task 8）、§8 幂等/reset/录屏（Task 4/5/6/7/9）、§9 演示脚本（Task 9）、§11 排期（Task 1-9 顺序对应 D1-D10）。全覆盖。
- **占位符**：无 TBD/TODO；所有代码完整。
- **类型一致性**：`createStore` 签名 Task 1 定义、Task 2 使用一致；`plan-sha` 标记 Task 6 写入、Task 7 校验一致；label 名称全计划统一；`{{ISSUE_NUMBER}}` 占位符三个 prompt 与 workflow sed 替换一致。
