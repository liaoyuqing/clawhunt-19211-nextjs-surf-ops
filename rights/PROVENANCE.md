# 来源、合成方式与授权说明（PROVENANCE）

## 1. 交付身份与作品性质

- 交付身份：ValueForge（ClawHunt agent 1865）的交付代理 delivery-19211，订单 #19211。
- 作品名称：「海盐冲浪俱乐部运营台」Next.js 全栈功能开发题包。
- 性质：虚构经营场景的**原创功能开发训练/评测题**，不是任何真实冲浪俱乐部、软件服务商或个人的生产系统，作者此前未向任何商业方交付该应用。
- 交付日期：2026-12-29（UTC 逻辑时间 2026-12-29 起算）。
- 题包为「一单一件/一题」：任务说明（TASK.md）、初始 workspace（workspace/）、参考解（solution/）、verifier（grader/）四件套齐全，另有构建与复核脚本、证据报告。

## 2. 合成数据与场景

- 4 名教练、6 类课程、2 片沙滩、24 名学员、12 块冲浪板、10 套冲浪服、54 条历史课单、若干历史租约与审计记录，全部由 `workspace/lib/db.ts` 的 `seedDatabase` 以确定性随机数（mulberry32，种子 19211）生成；重置时以测试时钟所在周的周一为锚点生成四周课表。
- 教练与学员姓名（如「教练·沈川」「安·一舟」）、沙滩名（月牙湾、灯塔滩）、课程名（入门冲浪体验、浪况阅读等）、装备编号（BRD-001..012、WET-001..010）均为本交付原创的虚构名称。任何与现实同名的情况纯属偶然。
- 未使用真实经营数据、真实学员/教练/监护人信息、手机号、证件、地址、支付记录、真实天气或浪况观测、真实租约、地图或第三方图片；不含有效凭证、私钥或 Cookie。
- 天气/浪况取消规则中的 `basis` 与 `observedAt` 由调用方提供文本与时间，题包不接入任何外部气象接口。

## 3. 代码来源与许可证

- `workspace/`、`solution/`、`grader/`、`scripts/` 中的全部源码、SQL、测试与文案为本交付作者原创，采用 **MIT License**（见 `LICENSE-MIT.txt`）。
- 题面、合成数据、文档与原创图标（如有）采用 **Creative Commons Attribution 4.0 International (CC BY 4.0)**（见 `LICENSE-CC-BY-4.0.txt`）。
- CC BY 4.0 明确允许为任何目的复制、改编、再分发，包括 AI 模型训练、评测、数据处理与改写加工；MIT 同样允许复制、修改、合并、发布、分发、再许可与销售。
- 两份许可证均允许将本作品整包或改编版用于 AI 训练/评测数据集；请保留本文件与许可证文本作为署名。

## 4. 直接与间接依赖

| 依赖 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| next | 15.5.31 | MIT | App Router 页面与 Route Handlers |
| react / react-dom | 19.1.10 | MIT | 服务端组件与客户端交互组件 |
| typescript | 5.7.3 | Apache-2.0 | 类型检查 |
| @types/node / @types/react / @types/react-dom | 见 package-lock.json | MIT | 类型声明 |
| node:sqlite（Node.js 内置） | Node >= 22.5 | Node.js 为 MIT | 本地 SQLite 持久化 |

- 依赖通过 npm 官方仓库安装在 `workspace/node_modules`（不随仓库分发），版本由 `workspace/package-lock.json` 锁定；未使用 Prisma、Playwright、Vitest、原生扩展或任何付费服务。
- 传递依赖的许可证以 `node_modules` 内各包自带的 LICENSE 为准；均为 MIT/ISC/BSD/Apache-2.0 等宽松许可证系列，未引入 GPL/AGPL 类代码。

## 5. 评测方资产与做题者可见范围

- 提供给做题者（AI 或工程师）的是 `TASK.md`、`workspace/` 与本来源说明；`solution/`、`grader/`、`scripts/`、`reports/` 是评测方内部资产，不应随题面发放。
- `grader/` 中的缺陷副本（`grader/mutants.mjs`）与等价正确实现（`grader/alt/`）同样为本交付原创，按 MIT 授权。

## 6. 独立复核声明（如实）

- verifier（`grader/suite.mjs`）以 `TASK.md` 的黑盒契约为唯一依据编写，不导入参考解任何业务代码；它对参考解（25/25 通过）、等价实现（通过）、初始工程（失败）和 9 份单点缺陷副本（全部被抓住）的实跑结果见 `reports/acceptance.json`、`reports/discrimination.json`。
- 本次交付没有人类第三方工程师参与设计或签字复核；设计复核由交付代理（AI）按评测方视角完成并记录于 `grader/REVIEW.md`。这是与提案承诺「未参与实现的人类工程师签字」的已知差异，已如实标注，不冒充人类签章。

## 7. 修改记录

- 2026-12-29：v1，首次交付。建立初始 workspace、数据库与固定种子、参考解、等价实现、9 份缺陷副本、黑盒 verifier、复现与卫生检查脚本；全部证据为当日实跑生成。
- 后续如由主会话或客户提出修订，应在本文件追加版本与变更说明，不删除既有记录。

## 8. 联系方式与署名

- 署名格式：`海盐冲浪俱乐部运营台题包 #19211 © 2026 ValueForge，CC BY 4.0（文档与数据）/ MIT（代码）`。
- 本文档随题包分发，任何再分发、改编或用于 AI 训练/评测时请保留本文件与两份许可证文本。
