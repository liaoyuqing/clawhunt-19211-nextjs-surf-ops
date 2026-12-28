import Link from "next/link";
import { notFound } from "next/navigation";
import { getStudent } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default async function StudentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const uid = Number(id);
  if (!Number.isInteger(uid) || uid <= 0) notFound();
  const stu = getStudent(uid);
  if (!stu) notFound();
  return (
    <div>
      <p className="small"><Link href="/students">← 返回学员列表</Link></p>
      <h1>{stu.displayName}</h1>
      <p className="lead">账号 {stu.username} · 等级 L{stu.level}（无需真实身份信息）</p>
      <h2>报名记录</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>报名</th><th>课次</th><th>课程</th><th>开始（UTC）</th><th>状态</th><th>邀约截止</th><th>改约去向</th></tr></thead>
          <tbody>
            {stu.enrollments.map((e) => (
              <tr key={e.id}>
                <td>#{e.id}</td><td><Link href={"/sessions/" + e.sessionId}>#{e.sessionId}</Link></td><td>{e.courseTypeName}</td><td className="small">{e.sessionStartsAt}</td>
                <td>{e.status}</td><td className="small">{e.inviteExpiresAt || "—"}</td><td>{e.rescheduledToSessionId ? "#" + e.rescheduledToSessionId : "—"}</td>
              </tr>
            ))}
            {stu.enrollments.length === 0 ? <tr><td colSpan={7} className="muted">暂无报名</td></tr> : null}
          </tbody>
        </table>
      </div>
      <h2>装备租约</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>租约</th><th>装备</th><th>课次</th><th>状态</th><th>应还（UTC）</th><th>归还（UTC）</th><th>押金状态</th><th>超时费</th><th>损坏扣款</th><th>退还</th></tr></thead>
          <tbody>
            {stu.rentals.map((r) => (
              <tr key={r.id}>
                <td>#{r.id}</td><td>{r.gearCode}</td><td><Link href={"/sessions/" + r.sessionId}>#{r.sessionId}</Link></td><td>{r.status}</td><td className="small">{r.dueAt}</td><td className="small">{r.returnedAt || "—"}</td>
                <td>{r.depositStatus}</td><td>{r.overtimeFeeCents}</td><td>{r.damageChargeCents}</td><td>{r.refundCents}</td>
              </tr>
            ))}
            {stu.rentals.length === 0 ? <tr><td colSpan={10} className="muted">暂无租约</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
