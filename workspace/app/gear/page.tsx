import Link from "next/link";
import { currentActor } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import { listGear, listRentals, listSessions, listStudents } from "@/lib/queries";
import ActionButton from "@/components/ActionButton";
import OperationForm from "@/components/OperationForm";

export const dynamic = "force-dynamic";

const GEAR_LABEL: Record<string, string> = { available: "可发放", maintenance: "待修", retired: "报废", lost: "遗失" };

export default async function GearPage() {
  const actor = await currentActor();
  const gear = listGear();
  const rentals = listRentals();
  const activeRentals = rentals.filter((r) => r.status === "checked_out");
  const recentReturned = rentals.filter((r) => r.status === "returned").slice(-12).reverse();
  const students = listStudents();
  const sessions = listSessions();
  const canOperate = actor?.role === "gear_staff" || actor?.role === "manager";

  return (
    <div>
      <h1>装备库存与租赁</h1>
      <p className="lead">按件建档的冲浪板与冲浪服；每件带唯一编号、尺寸、押金与状态。租赁只对已确认课次发放，领用与应还按课次半开区间占用。</p>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>编号</th><th>类别</th><th>尺寸</th><th>押金（分）</th><th>状态</th><th>在租笔数</th><th>装备员/店长操作</th></tr></thead>
          <tbody>
            {gear.map((g) => (
              <tr key={g.id}>
                <td>{g.code}</td><td>{g.kind === "board" ? "冲浪板" : "冲浪服"}</td><td>{g.size}</td><td>{g.depositCents}</td>
                <td><span className={"badge " + (g.status === "available" ? "ok" : g.status === "maintenance" ? "warn" : "bad")}>{GEAR_LABEL[g.status] || g.status}</span></td>
                <td>{g.activeRentals}</td>
                <td>
                  {actor?.role === "gear_staff" || actor?.role === "manager" ? (
                    <span className="row" style={{ gap: 6 }}>
                      {g.status === "maintenance" ? <ActionButton label="修复转可发放" endpoint={"/api/gear/" + g.id + "/status"} body={{ status: "available" }} /> : null}
                      {g.status === "available" ? <ActionButton label="转待修" endpoint={"/api/gear/" + g.id + "/status"} body={{ status: "maintenance" }} variant="ghost" /> : null}
                      {g.status === "available" || g.status === "maintenance" ? <ActionButton label="报废" endpoint={"/api/gear/" + g.id + "/status"} body={{ status: "retired" }} variant="warn" confirmText="确认将该装备报废？" /> : null}
                    </span>
                  ) : <span className="muted small">仅装备员或店长可操作</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>在租租约与归还验收</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>租约</th><th>装备</th><th>学员</th><th>课次</th><th>应还（UTC）</th><th>借出外观</th><th>押金</th><th>归还验收（装备员）</th></tr></thead>
          <tbody>
            {activeRentals.map((r) => (
              <tr key={r.id}>
                <td>#{r.id}</td><td>{r.gearCode}</td><td>{r.studentName}</td><td><Link href={"/sessions/" + r.sessionId}>#{r.sessionId}</Link></td>
                <td className="small">{r.dueAt}</td><td>{r.conditionOut}</td><td>{r.depositCents}</td>
                <td>
                  {actor?.role === "gear_staff" ? (
                    <OperationForm
                      endpoint={"/api/rentals/" + r.id + "/return"}
                      submitLabel="归还验收"
                      fields={[{ name: "conditionIn", label: "验收结果", type: "select", required: true, defaultValue: "intact", options: [
                        { value: "intact", label: "完好" }, { value: "damaged", label: "损坏" }, { value: "lost", label: "遗失" },
                      ] }]}
                    />
                  ) : <span className="muted small">仅装备员可验收</span>}
                </td>
              </tr>
            ))}
            {activeRentals.length === 0 ? <tr><td colSpan={8} className="muted">当前没有使用中的租约</td></tr> : null}
          </tbody>
        </table>
      </div>

      {actor?.role === "gear_staff" ? (
        <OperationForm
          title="发放装备（装备员逐件核发）"
          endpoint="/api/rentals"
          submitLabel="核发并冻结押金"
          fields={[
            { name: "sessionId", label: "已确认课次", type: "select", required: true, options: sessions.filter((s) => s.status === "scheduled").map((s) => ({ value: s.id, label: "#" + s.id + " " + s.courseTypeName + " " + s.startsAt.slice(0, 16) })) },
            { name: "studentUserId", label: "已确认学员", type: "select", required: true, options: students.map((s) => ({ value: s.userId, label: s.displayName + " (" + s.username + ")" })) },
            { name: "gearItemId", label: "装备（可发放）", type: "select", required: true, options: gear.filter((g) => g.status === "available").map((g) => ({ value: g.id, label: g.code + " " + g.size + " 押金" + g.depositCents })) },
            { name: "conditionOut", label: "借出外观记录", required: true, defaultValue: "板面无明显损伤" },
          ]}
        />
      ) : <p className="muted small">当前身份：{actor ? actor.displayName + "（" + ROLE_LABELS[actor.role] + "）" : "未登录"}。发放与归还验收仅装备员可提交。</p>}

      <h2>最近归还流水</h2>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>租约</th><th>装备</th><th>学员</th><th>归还（UTC）</th><th>归还状态</th><th>押金状态</th><th>超时费</th><th>损坏扣款</th><th>退还</th><th>天气免超时</th></tr></thead>
          <tbody>
            {recentReturned.map((r) => (
              <tr key={r.id}>
                <td>#{r.id}</td><td>{r.gearCode}</td><td>{r.studentName}</td><td className="small">{r.returnedAt || "—"}</td><td>{r.conditionIn}</td><td>{r.depositStatus}</td>
                <td>{r.overtimeFeeCents}</td><td>{r.damageChargeCents}</td><td>{r.refundCents}</td><td>{r.feeExempt ? "是" : "否"}</td>
              </tr>
            ))}
            {recentReturned.length === 0 ? <tr><td colSpan={10} className="muted">暂无归还记录</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
