# Verifier 使用说明

`grader/` 是独立于被测实现的验收层：它不导入 `workspace/` 或 `solution/` 的任何业务模块，只通过 HTTP 访问正在运行的应用，并直接打开隔离的 SQLite 文件验证审计触发器。

## 文件

| 文件 | 说明 |
| --- | --- |
| `suite.mjs` | 25 个黑盒用例（`R-*` 旧功能回归、`S-*` 排期、`E-*` 报名候补、`G-*` 装备租赁、`W-*` 天气取消改约、`P-*` 押金超时、`A-*` 权限审计），导出 `runAcceptance(baseUrl, { dbPath })` |
| `run-acceptance.mjs` | 对已启动的服务跑套件：`node grader/run-acceptance.mjs --base <地址> --db <SQLite 文件> --out <报告路径>` |
| `alt/lib/domain.ts` | 等价正确实现：业务规则改用“加载集合 + 内存判定 + 显式写入”实现，须同样 25/25 通过 |
| `mutants.mjs` | 9 份单点缺陷副本（`find`/`replace` 注入参考解），每份必须被套件抓住且预期用例失败 |
| `REVIEW.md` | 本复核包：设计方法、覆盖矩阵、公平性与已知边界 |

## 运行前检查

- 被测服务须以 `HAIYAN_TEST_MODE=1` 启动，并指向一个可写、可丢弃的数据库文件（`HAIYAN_DB_PATH`）；测试钩子 `/api/test/reset` 会反复清空它。
- 默认种子：4 教练、6 课程、24 学员、12 板、10 服、54 课次。套件中回归用例使用 2026-03-10 的固定时钟；其余用例使用 2026-06-07 的固定时钟，并对需要无历史课次干扰的场景调用 `blank:true`。
- 每个用例开始都会重置数据库与逻辑时钟，因此用例之间无顺序依赖；套件在单进程中顺序执行。

## 通过标准

- 参考解与等价实现：`total=25, passed=25, failed=0, ok=true`。
- 初始 workspace（未补业务规则）：必须失败（本次为 2/25，仅 R-01、R-02 通过，新写接口均 501）。
- 9 份缺陷副本：每份必须失败，且 `expectedFail` 列出的用例全部失败。详见 `reports/discrimination.json`。
