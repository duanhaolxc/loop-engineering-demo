# Loop Engineering Demo 演示脚本（约 10 分钟）

> **前置条件**：看板已打开（`npx serve dashboard -l 4000`）、终端已就绪、仓库已 push 到 GitHub 且已配置 `ANTHROPIC_API_KEY` secret 和 `HUMAN_ACTOR` variable。

## 1. 背景介绍（1 min）

"这是 Loop Engineering 的 Demo。我把研发流程拆成了 3 个 Agent Loop：Planner 负责调查方案、Builder 负责实现、Guardian 负责 Review。

核心理念是：**Agent 之间不聊天，只通过 GitHub 的状态和证据交换信息。** 每个 Loop 有 6 个明确约束：Trigger、Context、Authority、Verifier、Stop、Write-back。

人类不是退出循环，而是从执行者变成授权者。"

展示看板页面，3 个 Issue 位于 `backlog` 列。

## 2. Planner Loop — 正常路径（2 min）

```bash
ISSUE=$(gh issue list --label demo --search "删除书签" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:backlog" --add-label "status:plan-requested"
```

- 看板上 Planner 灯亮（蓝色脉冲），Issue 卡片移到 `plan-requested` 列
- 等待 workflow 完成（约 30-60s）
- 展示 Planner 产出：方案评论含 `<!-- planner:plan -->`、Scope、Non-scope、验收标准
- Issue 卡片移到 `plan-review` 列

## 3. Planner Loop — Stop 路径：歧义拒绝（1.5 min）

```bash
ISSUE=$(gh issue list --label demo --search "搜索" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:backlog" --add-label "status:plan-requested"
```

- Planner 检测到需求歧义，**拒绝猜测**
- 回复澄清问题，列出可能的几种解读
- Issue 移到 `needs-human`，Planner 停止

"注意，Planner 没有猜一个答案然后继续。它检测到歧义后立即停止并把决定权交还人类。这才是负责任的 Loop。"

## 4. Builder Loop — 人类 Gate + 代码实现（3 min）

回到 Issue 1。人类（必须是 `HUMAN_ACTOR` 本人）贴 `plan-approved`：

```bash
ISSUE=$(gh issue list --label demo --search "删除书签" --json number -q '.[0].number')
gh issue edit "$ISSUE" --remove-label "status:plan-review" --add-label "status:plan-approved"
```

- 强调：`plan-approved` 是人类专属 Gate。workflow 校验 sender，机器人操作会被拒绝
- Builder 被唤醒：看板 Builder 灯亮
- Builder：
  1. 重新读取 Issue、方案、代码
  2. 建分支 `agent/issue-N`
  3. 按 Scope 实现修复
  4. 运行 lint + test，CI 必须绿
  5. 计算 plan-sha 写入 PR body
  6. 开 PR + 改 label → `in-review`
- 展示 PR：Diff 精确对应方案 Scope

## 5. Guardian Loop — 证据化 Review（1.5 min）

- PR 带 `status:in-review` label 触发 Guardian
- Guardian：
  1. 读取 PR Diff + 方案 + CI 结果
  2. 比对 plan-sha（方案是否被篡改）
  3. 逐个检查：Scope 是否实现、Non-scope 是否被触碰、CI 是否绿
  4. 提交 Review（必含行号引用等证据）
- 通过：label → `review-passed`
- 看板 Timeline 展示完整证据链：方案 → PR → CI → Review

## 6. 彩蛋：授权失效演示（1 min）

- 人在 Guardian 运行前编辑方案评论（改一个字）
- Guardian 检测 plan-sha 不一致
- 输出：`PLAN_INVALIDATED`
- Issue 回退 `plan-review`
- 评论提示「方案已变更，原授权失效，请人类重新确认」

"这就是版本绑定授权的含义：代码变了，旧授权自动失效。"

## 7. 收尾总结

三条核心主张：
1. **状态机驱动**：Agent 不等人催，状态变化就是信号
2. **证据闭环**：Plan → PR → CI → Review，每步有据可查
3. **人是授权者**：方案 Gate、代码版本 Gate，关键决策保留在人手里

"Loop Engineering 不是让 AI 一直跑，而是把目标、状态、权限、证据和停止条件设计成一个可以反复运行的系统。"
