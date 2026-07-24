# Loop Engineering Demo 设计文档

- 日期：2026-07-24
- 目的：向领导验证 Loop Engineering（状态机驱动 Agent、证据链闭环）在真实代码仓库上的技术可行性
- 形式：沙盒项目 + 3 个 Agent Loop + 可视化看板，1-2 周完成

## 1. 背景与目标

基于《Loop Engineering 实战》一文的核心主张：

- Agent 之间不交换信念，只交换经过持久化的状态和证据
- GitHub 是唯一事实源（Issue/PR/CI/Commit 构成状态机）
- 每个 Loop 有明确的 Trigger / Context / Authority / Verifier / Stop / Write-back
- 人类从执行者变为授权者，保留关键 Gate

Demo 需要让领导在约 10 分钟内直观理解「状态机驱动 Agent」与「证据链闭环」两个概念，并相信这套方式可以在真实项目落地。

## 2. 范围

### 包含

- 沙盒 Web 应用（书签管理器，约 500 行，含真实 CI）
- 3 个 Agent Loop：Planner → Builder → Guardian（GitHub Actions + Claude Code headless）
- Label 状态机与人类 Gate（plan-approved 仅限人类）
- 可视化看板（GitHub Pages 静态页，只读 API 轮询）
- Reset 脚本、演示脚本、录屏备份

### 不包含（YAGNI）

- 文章的第 4、5 个 Loop（Test Release Controller / Master Reconciler）
- 生产发布、数据库迁移等高风险自动化
- 多 Agent 框架（LangGraph/CrewAI 等）
- 看板后端服务

## 3. 总体架构

```
┌──────────────────────── GitHub 仓库（唯一事实源）────────────────────────┐
│  Issue + Label 状态机   │   PR + CI   │   Review 记录   │   Comment 证据  │
└──────┬──────────────────────┬──────────────────────┬───────────────────┘
       │ label 事件            │ PR 事件               │ PR 事件
┌──────▼───────┐      ┌──────▼───────┐       ┌───────▼──────┐
│  Planner      │      │  Builder      │       │  Guardian     │
│  (Actions)    │      │  (Actions)    │       │  (Actions)    │
│  claude -p    │      │  claude -p    │       │  claude -p    │
└──────────────┘      └──────────────┘       └──────────────┘
                              │
                    ┌─────────▼─────────┐
                    │  人类 Gate：只有人   │
                    │  能贴 plan-approved │
                    └───────────────────┘
       ┌──────────────────────────────────────┐
       │  可视化看板（GitHub Pages，只读 API）    │
       │  状态机流转 + 证据链时间线，15s 轮询     │
       └──────────────────────────────────────┘
```

三个 Loop 各自是独立的 GitHub Actions workflow，互不调用，只读写 GitHub 状态。

## 4. 沙盒项目

书签管理器（Bookmark Manager）：

- 技术栈：Node.js + Express + 原生前端 + JSON 文件存储 + Vitest（CI 最快、依赖最少）
- 规模：约 500 行，含 lint + test 的真实 CI
- 预置 Issue（用于演示）：
  1. **Bug**：删除书签后列表不刷新（标准演示路径）
  2. **小功能**：书签按标签筛选（第二条演示路径，可选）
  3. **陷阱 Issue**：需求故意歧义（如「让搜索更好用」），用于演示 Planner 的 Stop 条件——拒绝猜测、反问人类并转 `needs-human`

## 5. 状态机（Label 即状态）

```
backlog → plan-requested → plan-review → plan-approved → in-review → review-passed → (人合并)
              │                │                              │
              ▼                ▼                              ▼
        needs-human      needs-human                  changes-requested ──→ 回到 Builder
```

规则：

- `plan-approved` 是人类专属 Gate：workflow 校验贴 label 的 `github.actor`，机器人操作直接拒绝并回退
- 方案评论被编辑后，Guardian 检测 plan 版本与 PR 不一致 → 授权失效，状态回退到 `plan-review`（演示「版本绑定授权」）
- `blocked`：Builder 两次修复 CI 仍失败时进入，交还人类

## 6. Loop 契约

| | Planner | Builder | Guardian |
|---|---|---|---|
| **Trigger** | 贴上 `plan-requested` | 人贴上 `plan-approved`，或 Guardian 打回后贴上 `changes-requested` | PR 打开/更新且状态为 `in-review` |
| **Context** | Issue 全文 + 仓库结构 | Issue + 已批方案 + 代码库 | PR Diff + 方案 + CI 结果 |
| **Authority** | 只读代码；只能评论/改 label | 只能推 `agent/issue-N` 分支、开 PR | 只能提交 Review；不能推代码、不能合并 |
| **Verifier** | 方案必须含 Scope / Non-scope / 验收标准 | CI 全绿（lint + test） | Review 必须引用具体 Diff 行 + CI 证据 |
| **Stop** | 需求歧义 → 反问并转 `needs-human` | CI 修 2 次仍失败 → `blocked` | 发现越 scope → request changes |
| **Write-back** | 方案评论 + label 变更 | PR 关联 Issue + label 变更 | Review + label 变更 |

### 权限硬边界（不依赖 Prompt 自觉）

- main 分支保护（禁止直推，PR 必需 + CI 必需）
- 每个 workflow 的 `permissions:` 最小化（按 Loop 分别授予 contents/issues/pull-requests 写权限）
- 人类 Gate 的 actor 校验在 workflow 层强制执行

## 7. 可视化看板

GitHub Pages 纯静态页面，只读 token 轮询 GitHub REST API（15s 间隔）：

- **泳道看板**：Issue 按状态 label 分列，状态变化实时移动
- **证据链时间线**：点开 Issue 展示「方案评论 → PR → CI 绿勾 → Review 证据」完整链条，每环可跳转到 GitHub 原始记录
- **Loop 状态图**：三 Loop 架构图，当前运行中的 Loop 高亮（依据 Actions workflow run 状态）

## 8. 错误处理与幂等

- 每个 Loop 执行前先校验当前 label 状态，不符合 Trigger 条件则退出（重复事件不产生重复动作）
- Actions 设置 timeout；任何异常一律落 `needs-human` 并评论说明，不静默失败
- Reset 脚本：删除演示 Issue/PR/分支/label，重建初始状态，支持反复彩排
- 全程录屏备份（至少一条完整成功路径 + 陷阱 Issue 路径）

## 9. 演示脚本（约 10 分钟）

1. 展示看板与预置 Issue（1 min）
2. 贴 `plan-requested` → Planner 现场产出方案（2 min）
3. 陷阱 Issue：贴 label → Planner 拒绝猜测、反问人类（1.5 min）
4. 人类贴 `plan-approved` → Builder 现场建分支、写代码、开 PR、CI 跑绿（3 min）
5. Guardian 出带 Diff 引用 + CI 证据的 Review（1.5 min）
6. 彩蛋：人类编辑方案 → 授权自动失效，状态回退（1 min）

## 10. 测试策略

- Reset 脚本支持完整 dry-run，每个 Loop 可通过重放事件独立测试
- 彩排至少 2 次全流程，录屏作为现场备份
- 沙盒应用自身的 Vitest 套件是 Builder 的 Verifier，必须真实有效

## 11. 排期（10 个工作日）

| 天数 | 内容 |
|---|---|
| D1-2 | 沙盒应用 + CI + 预置 Issue + label 状态机 + reset 脚本 |
| D3-5 | Planner + Builder workflow 与契约 prompt |
| D6-7 | Guardian workflow + 证据格式 + 版本绑定授权逻辑 |
| D8-9 | 可视化看板 |
| D10 | 彩排 ×2 + 录屏备份 |

## 12. 汇报时预期回应的问题

- **「Agent 乱改代码怎么办？」** → 分支保护 + workflow 最小权限 + actor 校验，三层硬边界
- **「这和普通 Claude Code Action 有什么区别？」** → 状态机驱动（不是聊天驱动）、权限边界、证据链、人类 Gate
- **「能在我们项目上用吗？」** → 契约与 workflow 都是仓库无关的，迁移成本 = 写一份项目专属 Skill 契约
