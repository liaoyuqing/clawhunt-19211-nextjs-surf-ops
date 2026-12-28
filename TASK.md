# 海盐冲浪俱乐部运营台 · Next.js 全栈功能开发题

> 本题为原创虚构场景：俱乐部「海盐冲浪」的店长、前台、教练、装备员与学员均为合成角色，课程、装备、报名与审计数据均由脚本生成，不含任何真实经营数据、个人隐私或有效凭证。

## 一、任务说明

现有的 `workspace/` 是一个可独立启动的 Next.js 15（App Router）+ TypeScript + SQLite 运营台。它已经有：

- 合成账号登录/退出（`POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/me`），Cookie 名为 `haiyan_session`；
- 课程周历（`/calendar`）与筛选、课次详情（`/sessions/[id]`）、学员档案（`/students`、`/students/[id]`）、装备只读清单（`/gear`）、操作审计页（`/audit`，仅店长）；
- 数据库结构、固定种子数据（4 名教练、6 类课程、2 片沙滩、24 名学员、12 块冲浪板、10 套冲浪服、54 条历史课单与若干历史租约）、只追加审计表及触发器、`lib/queries.ts` 只读查询；
- 页面上的操作控件与部分只读接口，但**所有新的写接口目前都返回 501 `not_implemented`**（见 `app/api/**` 的桩文件）。

你的任务：在不破坏既有页面、筛选、登录与审计读取的前提下，补齐六块运营闭环的服务端业务规则与接口，让 `lib/domain.ts`、`lib/action.ts` 或你选择的分层方式实现下方契约。题目不要求真实气象、支付、短信、摄像头或任何外部服务；全部规则用逻辑时钟与合成数据验证。

**做题者只应拿到 `TASK.md`、`workspace/` 与授权说明。`solution/`、`grader/`、`scripts/` 是评测方资产，不提供给你。**

## 二、运行环境与命令

```text
cd workspace
npm ci                 # 仅需 Node 22.5+ 与 npm，依赖为 next 15.5.31 / react 19.1.10 / typescript 5.7.3
npm run typecheck      # tsc --noEmit，必须退出 0
npm run build          # next build，必须退出 0
npm run start          # 默认端口 3120；也可用 next start -p <空闲端口>
```

- 运行时数据库默认 `workspace/data/haiyan.db`，可用环境变量 `HAIYAN_DB_PATH` 指向任意可写文件；目录不存在时自动创建。
- 随机/时间相关规则一律通过 `lib/clock.ts` 的 `nowIso()`；设置 `HAIYAN_TEST_MODE=1` 后时钟由 `meta.clock_now` 控制，便于稳定复现。
- 公开业务常量固定在 `lib/constants.ts`（请勿改值）：`INVITE_WINDOW_MINUTES=30`、`RESCHEDULE_WINDOW_DAYS=7`、`OVERTIME_GRACE_MINUTES=15`、`OVERTIME_HOURLY_FEE_CENTS=500`、`DAMAGE_CHARGE_PERCENT=50`。

### 测试钩子（初始工程已实现，必须保留可用）

仅在 `HAIYAN_TEST_MODE=1` 时可用，否则返回 404 `not_found`：

- `POST /api/test/reset`，body `{ "now"?: ISO 时间, "blank"?: boolean }`。清空全部表、重置自增序列并按 `now`（缺省为当前逻辑时钟）重建固定种子；`blank:true` 时只生成用户、学员、教练、沙滩、课程类型、装备与一条 `seed.init` 审计，不生成课次、报名与租约。返回 `{ ok: true, seeded: true, blank, now }`。
- `POST /api/test/clock`，body `{ "now": ISO 时间 }`，把逻辑时钟调到该时刻，返回 `{ ok: true, now }`。

测试会用 `blank:true` 搭建没有历史课次干扰的场景，也会用默认种子验证旧功能。**不得删除或改写这两个钩子的行为，不得改动种子账号 ID：manager=1、frontdesk=2、gear=3、coach1..coach4 的用户 ID 为 10..13、教练表 ID 1..4、student01..student24 的用户 ID 为 101..124、课程类型 1..6、沙滩 1..2、冲浪板 1..12（BRD-001..012）、冲浪服 101..110（WET-001..010）。**

## 三、通用约定

- 所有写接口使用 JSON 请求体，响应为 JSON：成功 `{ "ok": true, ... }`；失败 `{ "ok": false, "error": "<错误码>", "message": "..." }` 并带相应 HTTP 状态码（401 未登录、403 越权、400 输入非法、404 不存在、409 业务冲突）。错误码见各节。
- 每个写接口接受可选字符串 `requestId`（1..200 字符）。同一操作者对同一主操作（按接口固定 action 名）使用相同 `requestId` 再次调用时，必须**返回首次成功时的状态码与响应体**，且不重复产生数据、不重复扣款、不重复写审计；失败或非 2xx 的响应不缓存，同一 `requestId` 可在之后重试。建议在事务内使用 `idempotency(actor_user_id, action, request_id, status_code, response_body, created_at)` 表。
- 所有写操作必须在服务端逐动作校验角色、归属与课次关系，不能只靠页面隐藏按钮；成功与失败（401/403/400/404/409）都要写一条 `audit_log`。
- 数据库为单进程 SQLite；并发请求下不得超卖、不得重复占席、不得出现负库存。事务边界建议用 `BEGIN IMMEDIATE`。
- **不得修改** `audit_log` 的 `audit_no_update` / `audit_no_delete` 触发器，不得新增修改/删除审计的接口。
- 除既有依赖外不得引入需要联网或原生编译的依赖；不要接入外部服务、真实账号或真实数据。

### 实体字段（只读查询 `lib/queries.ts` 已给出，写接口返回值须使用同名字段）

- 课次 Session：`id, courseTypeId, courseTypeName, courseLevel, coachId, coachName, beachId, beachName, startsAt, endsAt, capacity, confirmedCount, waitlistCount, status('scheduled'|'cancelled'), cancelBasis, observedAt, cancelledAt, templateId, createdAt`。时间均为 UTC ISO 字符串。
- 报名 Enrollment：`id, sessionId, studentUserId, status, invitedAt, inviteExpiresAt, rescheduledToSessionId, rescheduledToEnrollmentId, createdAt, updatedAt`，状态取 `confirmed|waitlist|invited|cancelled|declined|expired|rescheduled|reschedule_pending`；有效状态为 `confirmed|waitlist|invited|reschedule_pending`，同一学员同一课次至多一条有效报名（数据库已有唯一部分索引）。
- 租约 Rental：`id, gearItemId, gearCode, gearKind, gearSize, sessionId, studentUserId, enrollmentId, startsAt, endsAt, dueAt, checkedOutAt, returnedAt, conditionOut, conditionIn, status('checked_out'|'returned'), depositCents, depositStatus('frozen'|'settled'|'compensation_pending'), overtimeFeeCents, damageChargeCents, refundCents, feeExempt`。
- 装备 Gear：`id, code, kind('board'|'wetsuit'), size, depositCents, status('available'|'maintenance'|'retired'|'lost'), activeRentals`。
- 审计条目：`id, actorUserId, actorRole, actorName, action, objectType, objectId, before, after, requestId, outcome('ok'|'denied'), detail, createdAt`；`before/after` 为可空 JSON 值。

### 接口与权限总表

| 接口 | 角色 | 主 action 名 |
| --- | --- | --- |
| `POST /api/sessions` | 店长 | `session.create` |
| `PATCH /api/sessions/:id/capacity` | 店长 | `session.capacity` |
| `POST /api/sessions/:id/reassign` | 店长 | `session.reassign` |
| `POST /api/sessions/:id/cancel` | 店长或本课教练 | `session.cancel` |
| `POST /api/templates`、`PATCH /api/templates/:id` | 店长 | `template.create` / `template.update` |
| `POST /api/schedule/generate` | 店长 | `schedule.generate` |
| `POST /api/sessions/:id/enroll` | 学员（仅本人） | `enrollment.create` |
| `POST /api/sessions/:id/invite` | 前台 | `invitation.invite` |
| `POST /api/enrollments/:id/confirm` | 学员（仅本人） | `enrollment.confirm` |
| `POST /api/enrollments/:id/decline` | 学员本人或前台 | `enrollment.decline` |
| `POST /api/enrollments/:id/cancel` | 学员本人或前台 | `enrollment.cancel` |
| `POST /api/gear/:id/status` | 装备员或店长 | `gear.status` |
| `POST /api/rentals` | 装备员 | `rental.checkout` |
| `POST /api/rentals/:id/return` | 装备员 | `rental.return` |
| `POST /api/users/:id/role` | 店长 | `user.role` |
| `GET /api/audit` | 店长 | 只读，不写审计 |

`GET /api/sessions`、`GET /api/sessions/:id`、`GET /api/gear`、`GET /api/students` 为公开只读；`GET /api/rentals` 需登录；`GET /api/audit` 仅店长且支持查询参数 `action`、`outcome`、`objectType`、`limit`（1..500，默认 100），返回 `{ ok:true, entries, total }`。`GET /api/students` 返回 `{ ok:true, students:[{userId, username, displayName, level, confirmedCount, activeRentals}] }`。

## 四、六块业务规则

### 1. 课程排期与教练分配

**创建课次** `POST /api/sessions`，body `{ courseTypeId, coachId, beachId, startsAt, endsAt, capacity }`。`capacity` 为 1..50 的整数；`endsAt > startsAt` 否则 400 `invalid_time_range`；结束时刻不晚于当前逻辑时间返回 400 `session_in_past`；引用不存在返回 400 `invalid_courseTypeId` / `invalid_coachId` / `invalid_beachId` / `invalid_capacity` / `invalid_startsAt` / `invalid_endsAt`。教练或沙滩与其他 `scheduled` 课次按半开区间 `[startsAt, endsAt)` 重叠时分别返回 409 `coach_conflict` / `beach_conflict`，相邻（前一场结束时刻等于后一场开始时刻）允许。成功返回 201 `{ ok:true, session }`。已取消课次不占教练与沙滩。

**调整容量** `PATCH /api/sessions/:id/capacity`，body `{ capacity }`。已取消课次返回 409 `session_closed`；`capacity` 为 1..50；低于当前已确认人数返回 409 `capacity_below_confirmed`（details 带 `confirmedCount`）；成功返回 200 `{ ok:true, session }`，候补不自动确认。

**改派教练** `POST /api/sessions/:id/reassign`，body `{ coachId }`。已取消 → 409 `session_closed`；课次已开始（`now >= startsAt`）→ 409 `session_started`；新教练与**其他** scheduled 课次在半开区间重叠 → 409 `coach_conflict`；新教练不存在 → 400 `invalid_coachId`。成功整单更新教练，已有报名与候补原样保留，返回 200 `{ ok:true, session }`；改派为同一教练视为无变化成功。

**周模板** `POST /api/templates`，body `{ courseTypeId, coachId, beachId, weekday(0=周一..6=周日), startTime("HH:MM", UTC), durationMin(15..480), capacity(1..50) }` → 201 `{ ok:true, template }`（字段 `id, courseTypeId, courseTypeName, coachId, coachName, beachId, beachName, weekday, startTime, durationMin, capacity`）。`PATCH /api/templates/:id` 可改任意子集，返回 200 `{ ok:true, template }`。**模板修改不回溯**已生成课次。

**按周生成** `POST /api/schedule/generate`，body `{ weekStart }`（任意合法 ISO 时间或日期，取其所在 UTC 周的周一 00:00）。对每个模板：若该周已存在 `template_id` 相同且 `startsAt` 落在 `[周一, 周一+7天)` 的课次（无论其状态），跳过并记 `{ templateId, startsAt, reason:"week_generated" }`；否则仅在模板 `weekday` 那天生成一场，开始时刻为周一 + weekday 天 + startTime，长度 `durationMin`；若与既有 scheduled 课次教练冲突记 `coach_conflict`、沙滩冲突记 `beach_conflict` 并跳过。成功插入的课次写入 `template_id`。返回 200 `{ ok:true, weekStart: <周一 ISO>, created:[id...], createdCount, skipped:[{templateId, startsAt, reason}], skippedCount }`，并写一条 `schedule.generate` 审计。

### 2. 学员报名与候补

**报名** `POST /api/sessions/:id/enroll`（仅学员本人；可选 body `{ studentId }`，若给出且不等于当前用户 → 403 `forbidden`）。课次已取消 → 409 `session_closed`；已开始 → 409 `session_started`；学员等级低于课程等级 → 400 `level_too_low`（details 带学生等级与要求等级）；已有有效记录（confirmed/waitlist/invited/reschedule_pending）→ 409 `already_enrolled`。已确认人数小于容量时新报名为 `confirmed`，否则为 `waitlist`（候补不占容量）。成功 201 `{ ok:true, enrollment }`；并发下同一学员只成一单、确认人数不超过容量。

**邀约** `POST /api/sessions/:id/invite`（前台）。课次关闭/已开始 → 409 `session_closed` / `session_started`。先把该课次所有 `invited` 且 `inviteExpiresAt <= now` 的报名置为 `expired`（每条写 `invitation.expire` 审计，`expiredCount` 返回过期条数）；随后**仅当** confirmed 人数小于容量时，取 `id` 最小且学员等级达标的 `waitlist` 报名置为 `invited`：`invitedAt=now`，`inviteExpiresAt=min(now+30 分钟, startsAt)`，写 `invitation.issue` 审计。返回 200 `{ ok:true, invited: <报名或 null>, expiredCount, session }`。多次调用可以同时存在多封邀约（不锁座）。

**确认** `POST /api/enrollments/:id/confirm`（仅该报名所属学员，非本人或非学员 → 403 `forbidden`）。非 `invited` → 409 `not_invited`；课次已取消 → 409 `session_closed`。若 `now >= inviteExpiresAt`：置为 `expired`，若课次仍开放、有余量且存在候补则自动向下一名发出邀约，返回 409 `{ ok:false, error:"invite_expired", ... }`（此状态变化必须落库并写审计，不能回滚）。若 confirmed 人数已达到容量：返回 409 `no_seat`，邀约保持 `invited` 直到过期或婉拒。否则置为 `confirmed`，返回 200 `{ ok:true, enrollment }`，写 `enrollment.confirm` 审计。先确认者先得，并发确认不得超容量。

**婉拒** `POST /api/enrollments/:id/decline`（学员本人或前台；非本人学员 → 403）。仅 `invited` 或 `waitlist` 可婉拒（否则 409 `not_declinable`），置为 `declined`。若原为 `invited`、课次仍开放且 confirmed 人数小于容量，自动向下一名合格候补发出邀约（写 `invitation.issue` 审计）。返回 200 `{ ok:true, enrollment, nextInvited: <报名或 null> }`。

**取消** `POST /api/enrollments/:id/cancel`（学员本人或前台）。仅有效状态可取消，置为 `cancelled` 并释放席次；否则 409 `not_active`。返回 200 `{ ok:true, enrollment }`。此接口不要求自动邀约。

### 3. 装备库存与按次租赁

**装备状态** `POST /api/gear/:id/status`，body `{ status: "available"|"maintenance"|"retired" }`（装备员或店长）。非法值 → 400 `invalid_status`；`lost` 装备 → 409 `gear_lost`；`retired` 装备 → 409 `gear_retired`；存在 checked_out 租约 → 409 `gear_in_use`。允许流转：`available ↔ maintenance`、`available/maintenance → retired`；其余 → 409 `invalid_transition`。成功 200 `{ ok:true, gear }`。

**发放领用** `POST /api/rentals`（仅装备员），body `{ sessionId, studentUserId, gearItemId, conditionOut? }`（`conditionOut` 缺省 `"intact"`，1..200 字符）。课次非 scheduled → 409 `session_closed`；`now >= endsAt` → 409 `session_ended`；该学员在该课次没有 `confirmed` 报名 → 409 `not_enrolled`；装备状态非 `available` → 409 `gear_unavailable`；同一装备存在其他 `checked_out` 租约且 `[startsAt, endsAt)` 重叠 → 409 `gear_conflict`（details 带 `conflictRentalId`）。成功创建租约：`startsAt/endsAt` 取课次起止，`dueAt=endsAt`，`checkedOutAt=now`，`status="checked_out"`，`depositCents=装备押金`，`depositStatus="frozen"`，`feeExempt=false`，返回 201 `{ ok:true, rental }` 并写 `rental.checkout` 审计。并发领用同一装备至多一笔成功。

**归还验收** `POST /api/rentals/:id/return`（仅装备员），body `{ conditionIn: "intact"|"damaged"|"lost" }`。非 `checked_out` → 409 `not_rented`；非法验收值 → 400 `invalid_conditionIn`。结算：`overtimeFee`：若租约 `feeExempt` 为真则 0；否则令 `overdue = now - dueAt - 15 分钟`，`overdue<=0` 为 0，否则 `ceil(overdue / 1 小时) × 500` 并封顶 `depositCents`。`damageCharge`：damaged 为押金的 50%，其余 0。`refund`：lost 为 0，否则 `max(0, deposit - overtimeFee - damageCharge)`。`depositStatus`：lost 为 `compensation_pending`，其余 `settled`。更新租约为 `returned`、写入 `returnedAt=now` 与各项金额；装备：damaged → `maintenance`，lost → `lost`，intact 保持原状态。返回 200 `{ ok:true, rental, gear }`，写 `rental.return` 审计（detail 在免超时时注明 `weather_fee_exempt`）。同一 `requestId` 重复归还不重复计费、不重复写审计。

### 4. 天气或浪况取消与自动改约

`POST /api/sessions/:id/cancel`（店长或**本课**教练；其他教练 403）。body `{ basis, observedAt }`。已取消 → 409 `session_closed`；已开始 → 409 `session_started`；`basis` 去空白后 2..500 字否则 400 `invalid_basis`；`observedAt` 为合法 ISO 且不晚于 `now` 否则 400 `invalid_observedAt` / `observed_at_in_future`。成功将课次置为 `cancelled`，记录 `cancelBasis, observedAt, cancelledAt=now, cancelledBy=操作者`。

- 该课次 `invited` 的报名全部置为 `expired`；`waitlist` 保持候补，不获新席、不改状态。
- 对该课次每条 `confirmed` 报名（按 id 升序）在同一事务内寻找**最早新席**：候选必须为 `scheduled` 课次、不是原课次、课程等级与原课次相同、`startsAt > now`、`startsAt >= 原 startsAt`、`startsAt <= 原 startsAt + 7 天`、当前 confirmed 人数小于容量、该学员在候选课次没有有效报名，且**原课次教练**在候选课次区间没有其他 scheduled 课次占用。按 `startsAt`、`id` 升序取第一条。
  - 找到：在候选课次新增一条 `confirmed` 报名（`source="reschedule"`）；原报名置 `rescheduled` 并记录 `rescheduledToEnrollmentId, rescheduledToSessionId`；该学员在原课次的 `checked_out` 租约改绑到候选课次（更新 `sessionId/startsAt/endsAt/dueAt`，`dueAt=候选 endsAt`），`feeExempt=true`；写 `enrollment.reschedule` 与 `rental.rebind` 审计。
  - 找不到：原报名置 `reschedule_pending`（不占任何课次席位）；该学员在原课次的 `checked_out` 租约保持绑定但 `feeExempt=true`；写 `enrollment.reschedule_pending` 与 `rental.fee_exempt` 审计。
- 不向已取消课次新增任何课次或候补记录；不重复报名、不收费。返回 200 `{ ok:true, session, rescheduled:[{enrollmentId, studentUserId, newEnrollmentId, newSessionId}], pending:[{enrollmentId, studentUserId}], waitlistNotPromoted:true, reboundRentals:[id...] }`。
- 同一 `requestId` 重放返回首次结果且不新增报名/租约；不同 `requestId` 对已取消课次返回 409 `session_closed`。

### 5. 押金与超时结算要点

公开常量见第二节；结算公式与舍入规则见 3 的归还验收。要点：15 分钟宽限内不收费；超过宽限后不足 1 小时按 1 小时；每小时 500 分；总超时费封顶该租约押金（冲浪板 2000 分、冲浪服 800 分）；损坏扣款为押金的 50%；遗失不退押金、转 `compensation_pending`；天气取消或自动改约后的租约 `feeExempt=true`，不收超时费；结算与押金、装备状态在同一事务，按 `requestId` 幂等。

### 6. 角色权限与只追加审计

- 角色固定五种：`manager, front_desk, coach, gear_staff, student`；服务端每次请求从会话 Cookie 实时解析角色。角色变更只允许店长通过 `POST /api/users/:id/role`，body `{ role }`：目标必须是运营账号（`manager|front_desk|gear_staff`），学员或教练账号 → 409 `fixed_role`；不能改自己 → 409 `self_role_change`；role 非法 → 400 `invalid_role`；成功 200 `{ ok:true, user }`，新角色立即生效，写 `user.role` 审计（before/after 带角色）。
- 每个写接口成功必须追加审计，动作名见接口总表与各节规范（子动作如 `invitation.expire`、`invitation.issue`、`enrollment.reschedule`、`rental.rebind` 等照写）。失败时写一条拒绝审计：`outcome="denied"`，`detail` 为错误码，`actorUserId/actorRole` 为当前登录者（未登录为 null），`requestId` 若能从请求体读到则记录，`objectType/objectId` 尽量对应目标，`createdAt=now`。审计内容不得包含会话 Cookie 或无关隐私。
- `audit_log` 的 `UPDATE`/`DELETE` 必须被数据库触发器以 `audit_log is append-only` 拒绝；不得提供修改审计的接口。店长读取的 `GET /api/audit` 返回按 `id DESC` 的条目并支持过滤。

## 五、页面与交互

初始工程的页面（`/login`、`/calendar`、`/sessions/[id]`、`/students`、`/students/[id]`、`/gear`、`/audit`）与控件已经存在，它们调用上述接口。你可以改进界面与提示，但必须保持：这些路由返回 200（不存在资源除外）、未登录可访问页面壳、登录后导航显示当前角色、操作结果能反馈成功或错误码。评测以 HTTP 接口与页面 HTML 的黑盒断言为准，不依赖特定视觉样式；移动端可用性请自行保持（现有样式已含响应式规则）。

## 六、验收与自测

仓库根目录已提供评测脚本：

```text
node scripts/check-bundle.mjs          # 四件套/入口/依赖/卫生检查
node scripts/check-repro.mjs           # 初始工程两次干净启动：旧功能可用、新功能 501、指纹一致
node scripts/check-acceptance.mjs      # 参考解 25 条黑盒验收（含回归、权限、并发、幂等）
node scripts/check-discrimination.mjs  # 参考解/等价解全过；初始工程与 9 份单点缺陷副本必挂
node scripts/check-rights.mjs          # 来源与授权检查
```

（首次运行需在 `workspace/` 执行 `npm ci`；脚本会自动检测并安装依赖。）

`grader/suite.mjs` 是独立 verifier：25 个用例覆盖旧功能回归、排期冲突、模板不回溯、报名与候补并发、邀约过期递补、装备半开区间与并发发放、损坏/遗失结算、天气取消改约与免超时、押金进位封顶与幂等、角色权限与拒绝审计、审计表只追加。它只通过 HTTP 访问被测服务，并直接打开隔离的 SQLite 文件验证触发器。

## 七、来源与授权

- 代码（`workspace/`、`solution/`、`grader/`、`scripts/`）为本交付原创，采用 MIT 许可证（见 `rights/LICENSE-MIT.txt`）。
- 题面、合成数据、文档与图标采用 CC BY 4.0（见 `rights/LICENSE-CC-BY-4.0.txt`），明确允许用于 AI 模型训练、评测、再分发与改写加工。
- 名称、人物、课程、装备、天气/浪况样例与业务流水均为合成；无真实个人、生产、支付或第三方素材；依赖仅有 Next.js、React、TypeScript 与 Node 内置 `node:sqlite`。详见 `rights/PROVENANCE.md`。
