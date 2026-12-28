import Link from "next/link";
import { notFound } from "next/navigation";
import { currentActor } from "@/lib/auth";
import { getSessionView, listCoaches, listEnrollments, listRentals } from "@/lib/queries";
import { nowIso } from "@/lib/clock";
import { ROLE_LABELS } from "@/lib/constants";
import ActionButton from "@/components/ActionButton";
import OperationForm from "@/components/OperationForm";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  confirmed: "已确认", waitlist: "候补中", invited: "已邀约", cancelled: "已取消",
  declined: "已拒约", expired: "邀约过期", rescheduled: "已改约", reschedule_pending: "待改约",
};

function tone(status: string): string {
  if (status === "confirmed" || status === "rescheduled") return "ok";
  if (status === "waitlist" || status === "invited" || status === "reschedule_pending") return "warn";
  return "bad";
}

export default async function SessionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sid = Number(id);
  if (!Number.isInteger(sid) || sid <= 0) notFound();
  const session = getSessionView(sid);
  if (!session) notFound();
  const enrollments = listEnrollments(sid);
  const rentals = listRentals({ sessionId: sid });
  const coaches = listCoaches();
  const actor = await currentActor();
  const now = nowIso();
  const notStarted = now < session.startsAt;
  const myActive = actor ? enrollments.find((e) => e.studentUserId === actor.id && ["confirmed", "waitlist", "invited", "reschedule_pending"].includes(e.status)) : undefined;
  const myEnrollments = actor ? enrollments.filter((e) => e.studentUserId === actor.id) : [];
  const isSessionCoach = actor?.role === "coach" && coaches.some((c) => c.userId === actor.id && c.id === session.coachId);
  const canCancelWeather = actor?.role === "manager" || isSessionCoach;

  return (
    <div>
      <p className="small"><Link href="/calendar">← 返回课程周历</Link></p>
      <h1>课次 #{session.id} · {session.courseTypeName}</h1>
      <p className="lead">
        {session.status === "cancelled" ? <span className="badge bad">已取消</span> : <span className="badge ok">可预约</span>} {" "}
        等级 L{session.courseLevel} · {session.coachName} · {session.beachName}
      </p>
      <div className="card">
        <dl className="kv">
          <dt>开始（UTC）</dt><dd>{session.startsAt}</dd>
          <dt>结束（UTC）</dt><dd>{session.endsAt}</dd>
          <dt>容量 / 已确认 / 候补</dt><dd>{session.capacity} / {session.confirmedCount} / {session.waitlistCount}</dd>
          <dt>逻辑当前时间</dt><dd>{now}</dd>
          {session.status === "cancelled" ? (<><dt>取消依据</dt><dd>{session.cancelBasis}</dd><dt>观测时刻</dt><dd>{session.observedAt}</dd><dt>取消时间</dt><dd>{session.cancelledAt}</dd></>) : null}
        </dl>
        {actor ? <p className="muted small" style={{ marginBottom: 0 }}>当前身份：{actor.displayName}（{ROLE_LABELS[actor.role]}）</p> : <p className="muted small"><Link href="/login">登录</Link> 后可报名或查看可用操作。</p>}
      </div>

      <h2>报名与候补</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>报名号</th><th>学员</th><th>等级</th><th>状态</th><th>邀约时间</th><th>邀约截止</th><th>改约去向</th><th>操作</th></tr></thead>
          <tbody>
            {enrollments.map((e) => (
              <tr key={e.id}>
                <td>#{e.id}</td>
                <td>{e.studentName} <span className="muted small">({e.studentUserId})</span></td>
                <td>L{e.studentLevel}</td>
                <td><span className={"badge " + tone(e.status)}>{STATUS_LABEL[e.status] || e.status}</span></td>
                <td className="small">{e.invitedAt || "—"}</td>
                <td className="small">{e.inviteExpiresAt || "—"}</td>
                <td className="small">{e.rescheduledToSessionId ? "#" + e.rescheduledToSessionId : "—"}</td>
                <td>
                  {actor && actor.id === e.studentUserId && e.status === "invited" ? (
                    <span className="row" style={{ gap: 6 }}>
                      <ActionButton label="确认占座" endpoint={"/api/enrollments/" + e.id + "/confirm"} body={{}} />
                      <ActionButton label="婉拒" endpoint={"/api/enrollments/" + e.id + "/decline"} body={{}} variant="ghost" />
                    </span>
                  ) : null}
                  {actor && ["confirmed", "waitlist", "invited", "reschedule_pending"].includes(e.status) && (actor.id === e.studentUserId || actor.role === "front_desk") ? (
                    <ActionButton label={actor.role === "front_desk" ? "前台取消" : "取消报名"} endpoint={"/api/enrollments/" + e.id + "/cancel"} body={{}} variant="ghost" confirmText="确认取消这条报名记录？" />
                  ) : null}
                  {actor && actor.id === e.studentUserId && e.status === "invited" ? (
                    <ActionButton label="取消报名" endpoint={"/api/enrollments/" + e.id + "/cancel"} body={{}} variant="ghost" confirmText="确认取消这条报名记录？" />
                  ) : null}
                </td>
              </tr>
            ))}
            {enrollments.length === 0 ? <tr><td colSpan={8} className="muted">暂无报名记录</td></tr> : null}
          </tbody>
        </table>
      </div>

      {actor?.role === "student" && session.status === "scheduled" && notStarted && !myActive ? (
        <OperationForm title="我要报名这个课次" endpoint={"/api/sessions/" + session.id + "/enroll"} submitLabel="报名（满员自动进入候补）" fields={[]} />
      ) : null}
      {actor?.role === "student" && myEnrollments.length > 0 ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>我的报名记录</h3>
          {myEnrollments.map((e) => (
            <p key={e.id} className="small" style={{ margin: "4px 0" }}>
              #{e.id}：{STATUS_LABEL[e.status] || e.status}
              {e.status === "invited" ? "（请在邀约截止前确认，不锁座、先确认先得）" : ""}
            </p>
          ))}
        </div>
      ) : null}

      {actor?.role === "front_desk" ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>候补邀约（前台）</h3>
          <p className="muted small">按候补先后向符合等级要求的学员发邀约；邀约 30 分钟内有效且不晚于开课，不锁座。</p>
          <ActionButton label="邀约下一位候补学员" endpoint={"/api/sessions/" + session.id + "/invite"} body={{}} />
        </div>
      ) : null}

      {actor?.role === "manager" ? (
        <div className="grid">
          <OperationForm
            title="调整容量（店长）"
            endpoint={"/api/sessions/" + session.id + "/capacity"}
            method="PATCH"
            submitLabel="保存容量"
            fields={[{ name: "capacity", label: "新容量", type: "number", required: true, defaultValue: session.capacity }]}
          />
          <OperationForm
            title="改派教练（店长）"
            endpoint={"/api/sessions/" + session.id + "/reassign"}
            submitLabel="改派教练"
            fields={[{ name: "coachId", label: "新教练（原教练不可用且新教练无冲突）", type: "select", required: true, options: coaches.map((c) => ({ value: c.id, label: c.name })) }]}
          />
        </div>
      ) : null}

      {canCancelWeather ? (
        <OperationForm
          title="天气或浪况取消（店长或本课教练）"
          endpoint={"/api/sessions/" + session.id + "/cancel"}
          submitLabel="登记取消并自动改约"
          fixed={{}}
          fields={[
            { name: "basis", label: "取消依据（天气/浪况观测说明）", required: true, defaultValue: "近岸浪高与风况超出教学安全范围" },
            { name: "observedAt", label: "依据观测时刻（本地时间）", type: "datetime-local", required: true, defaultValue: "2026-03-10T07:00" },
          ]}
        />
      ) : null}

      <h2>装备租约</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>租约号</th><th>装备</th><th>学员</th><th>状态</th><th>应还（UTC）</th><th>归还（UTC）</th><th>押金</th><th>押金状态</th><th>超时费</th><th>损坏扣款</th><th>退还</th><th>天气免超时</th></tr></thead>
          <tbody>
            {rentals.map((r) => (
              <tr key={r.id}>
                <td>#{r.id}</td><td>{r.gearCode}</td><td>{r.studentName}</td>
                <td><span className={"badge " + (r.status === "returned" ? "ok" : "warn")}>{r.status === "returned" ? "已归还" : "使用中"}</span></td>
                <td className="small">{r.dueAt}</td><td className="small">{r.returnedAt || "—"}</td>
                <td>{r.depositCents}</td><td>{r.depositStatus}</td><td>{r.overtimeFeeCents}</td><td>{r.damageChargeCents}</td><td>{r.refundCents}</td><td>{r.feeExempt ? "是" : "否"}</td>
              </tr>
            ))}
            {rentals.length === 0 ? <tr><td colSpan={12} className="muted">暂无租约</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
