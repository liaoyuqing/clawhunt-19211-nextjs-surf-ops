import { currentActor } from "@/lib/auth";
import { listAudit, countAudit } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default async function AuditPage() {
  const actor = await currentActor();
  if (!actor || actor.role !== "manager") {
    return (
      <div>
        <h1>操作审计</h1>
        <div className="card">仅店长可查看审计流水。当前身份没有权限，服务端查询接口也会返回 403。</div>
      </div>
    );
  }
  const entries = listAudit({ limit: 100 });
  return (
    <div>
      <h1>操作审计</h1>
      <p className="lead">只追加的操作流水，共 {countAudit()} 条，下列显示最近 {entries.length} 条。包含操作者、角色、动作、对象、必要前后值、请求号、服务器时间与结果（成功/拒绝）。</p>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>#</th><th>时间（UTC）</th><th>操作者</th><th>角色</th><th>动作</th><th>对象</th><th>结果</th><th>请求号</th><th>前后值</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td>{e.id}</td><td className="small">{e.createdAt}</td><td>{e.actorName || (e.actorUserId ? "#" + e.actorUserId : "匿名")}</td><td>{e.actorRole || "—"}</td>
                <td>{e.action}</td><td>{e.objectType ? e.objectType + (e.objectId ? ":" + e.objectId : "") : "—"}</td>
                <td><span className={"badge " + (e.outcome === "ok" ? "ok" : "bad")}>{e.outcome === "ok" ? "成功" : "拒绝"}{e.detail ? " · " + e.detail : ""}</span></td>
                <td className="small">{e.requestId || "—"}</td>
                <td className="small"><code>{JSON.stringify({ before: e.before, after: e.after })}</code></td>
              </tr>
            ))}
            {entries.length === 0 ? <tr><td colSpan={9} className="muted">暂无审计记录</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
