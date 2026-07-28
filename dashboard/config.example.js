// 复制为 config.js。token 用只读 fine-grained PAT（仅需 repo 只读 + actions 只读），不得提交。
// Fine-grained PAT 权限：Contents (Read-only), Issues (Read-only), Pull requests (Read-only), Actions (Read-only)
window.DEMO_CONFIG = {
  repo: 'duanhaolxc/loop-engineering-demo',
  token: 'github_pat_REPLACE_ME',
  apiBase: 'http://localhost:4000',
}
