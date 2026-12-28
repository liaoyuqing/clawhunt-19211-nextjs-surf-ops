# 海盐冲浪俱乐部运营台 · 题包 #19211

一道原创的 **Next.js 全栈功能开发** 训练/评测题：在一个已有页面、数据库、固定种子与只读查询的冲浪俱乐部运营台上，补齐排期与教练分配、报名候补、装备按次租赁、天气/浪况取消自动改约、押金超时结算、角色权限与只追加审计六块业务闭环。

- 任务说明：[TASK.md](TASK.md)
- 来源与授权：[rights/PROVENANCE.md](rights/PROVENANCE.md)、[rights/LICENSE-MIT.txt](rights/LICENSE-MIT.txt)、[rights/LICENSE-CC-BY-4.0.txt](rights/LICENSE-CC-BY-4.0.txt)
- 复核记录：[grader/REVIEW.md](grader/REVIEW.md)、[REVIEW.md](REVIEW.md)

## 目录结构

| 路径 | 内容 |
| --- | --- |
| `TASK.md` | 完整题面、接口契约、业务规则、公开常量、验收与授权说明 |
| `workspace/` | 做题者的初始工程：Next.js 15.5.31 + React 19.1.10 + TypeScript 5.7.3 + Node 内置 SQLite；可直接启动、旧功能可用、新写接口返回 501 |
| `solution/` | 参考解 overlay：`lib/action.ts`（统一事务/幂等/审计管线）、`lib/domain.ts`（业务规则）与 16 个 Route Handler；叠加到 workspace 即完整实现 |
| `grader/` | 黑盒 verifier：`suite.mjs`（25 个用例）、`run-acceptance.mjs` CLI、`alt/`（等价正确实现）、`mutants.mjs`（9 份单点缺陷副本）、`REVIEW.md` |
| `scripts/` | `check-bundle`、`check-repro`、`check-acceptance`、`check-discrimination`、`check-rights` 与公共编排模块 |
| `reports/` | 实跑报告：`pack.json`、`repro.json`、`acceptance.json`、`discrimination.json`、`rights.json` 以及构建日志 |
| `rights/` | 来源说明与两份许可证 |

## 环境要求

- Node.js **22.5 及以上**（使用内置 `node:sqlite`；已在 v22.22.2 实测）。
- npm 10+（已在 11.12.1 实测）；首次安装依赖需要访问 npm 仓库，运行与测试不需要外网。
- 可写的临时目录与回环端口；不需要 Docker、数据库服务、云账号、管理员权限或买方资料。

## 快速开始

```text
cd workspace
npm ci
npm run typecheck        # 预期：退出 0，无输出
npm run build            # 预期：退出 0，生成 .next
npm run start            # 预期：日志出现 Ready，服务监听默认端口 3120
```

浏览器访问该端口的 `/login` 即可用合成账号体验：`manager`、`frontdesk`、`coach1`～`coach4`、`gear`、`student01`～`student24`（无口令）。数据库默认在 `workspace/data/haiyan.db`，可用 `HAIYAN_DB_PATH` 改路径；`HAIYAN_TEST_MODE=1` 时启用 `/api/test/clock` 与 `/api/test/reset` 两个测试钩子。

## 评测命令与预期

在仓库根目录执行（首次运行会自动检测 `workspace/node_modules`，缺失时在 `workspace/` 执行 `npm ci`）：

```text
node scripts/check-bundle.mjs          # 四件套、依赖入口、卫生扫描；退出 0 → reports/pack.json
node scripts/check-rights.mjs          # 许可证与来源说明核对；退出 0 → reports/rights.json
node scripts/check-repro.mjs           # 两次干净构建与启动；退出 0 → reports/repro.json
node scripts/check-acceptance.mjs      # 参考解黑盒验收；退出 0 → reports/acceptance.json
node scripts/check-discrimination.mjs  # 初始+参考解+等价解+9 份缺陷副本；退出 0 → reports/discrimination.json
```

本机实跑结果见 `reports/`（均为脚本真实输出，未手写估计）：

- `check-acceptance`：25 个用例全部通过（PASSED=25 FAILED=0 OK=true）。
- `check-discrimination`：参考解 25/25 通过、等价实现 25/25 通过、初始 workspace 被拒绝、9 份缺陷副本全部被抓住且预期用例失败。
- `check-repro`：初始工程两次干净构建与启动，旧功能正常、16 个新写接口探针均返回 501、两次种子指纹一致。
- `check-bundle`、`check-rights`：结构与授权检查通过。

耗时视机器而定：`check-repro` 约 2–3 分钟（两次构建），`check-acceptance` 约 1–2 分钟，`check-discrimination` 约 10–20 分钟（12 次构建；本机与其他任务并行时实测更长），首次还含 npm 安装；每份变体都会在系统临时目录复制 workspace、叠加 overlay、执行 `next build` 并启动独立数据库，结束即清理。

## 题包使用方式

- 作为**训练/评测题**发放：只给 `TASK.md`、`workspace/` 与 `rights/PROVENANCE.md`（及两份许可证），不要给 `solution/`、`grader/`、`scripts/`、`reports/`。
- 自测参考解：`node scripts/check-acceptance.mjs`；测等价实现：`node scripts/check-acceptance.mjs --variant alt`；测初始工程：`node scripts/check-acceptance.mjs --variant initial`。
- 替换实现：把 `solution/` 整体覆盖到 `workspace/` 副本即可；verifier 只通过 HTTP 与 SQLite 触发器文件做黑盒断言，不导入被测业务代码。

## 已知边界（如实）

- 题包使用 Node 内置 `node:sqlite`，未引入 Prisma；verifier 使用 Node 原生 `fetch` + `node:sqlite`，未引入 Vitest/Playwright 浏览器端到端。页面交互以服务端渲染 HTML 与全部写接口的行为为验收对象。
- 独立复核由 AI 交付代理按评测视角完成，未取得人类第三方工程师签字；详见 `grader/REVIEW.md`。
- 不覆盖真实气象/浪况接口、支付、短信、保险、线下救援或云部署；这些不在订单要求内。

授权：代码 MIT，题面/数据/文档 CC BY 4.0，均允许用于 AI 训练与评测并改写加工。
