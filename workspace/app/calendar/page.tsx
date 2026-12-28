import Link from "next/link";
import { currentActor } from "@/lib/auth";
import { listBeaches, listCoaches, listCourseTypes, listSessions, listTemplates } from "@/lib/queries";
import OperationForm from "@/components/OperationForm";

export const dynamic = "force-dynamic";

const statusBadge = (status: string) => {
  if (status === "cancelled") return <span className="badge bad">已取消</span>;
  return <span className="badge ok">可预约</span>;
};

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const level = one("level") ? Number(one("level")) : undefined;
  const coachId = one("coachId") ? Number(one("coachId")) : undefined;
  const beachId = one("beachId") ? Number(one("beachId")) : undefined;
  const weekStart = one("weekStart") || undefined;
  const sessions = listSessions({ level, coachId, beachId, weekStart });
  const coaches = listCoaches();
  const beaches = listBeaches();
  const courseTypes = listCourseTypes();
  const templates = listTemplates();
  const actor = await currentActor();
  const canManage = actor?.role === "manager";

  return (
    <div>
      <h1>课程周历</h1>
      <p className="lead">按等级、教练、沙滩与周起始筛选课次；点击课次编号查看详情与报名情况。</p>
      <form className="card row" method="get">
        <label>等级
          <select name="level" defaultValue={level ? String(level) : ""}>
            <option value="">全部</option><option value="1">入门</option><option value="2">进阶</option><option value="3">高阶</option>
          </select>
        </label>
        <label>教练
          <select name="coachId" defaultValue={coachId ? String(coachId) : ""}>
            <option value="">全部</option>
            {coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>沙滩
          <select name="beachId" defaultValue={beachId ? String(beachId) : ""}>
            <option value="">全部</option>
            {beaches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label>周起始（ISO 日期/时间）
          <input name="weekStart" defaultValue={weekStart || ""} />
        </label>
        <button type="submit">筛选</button>
      </form>
      <div className="card table-wrap">
        <p className="muted small" style={{ marginTop: 0 }}>共 {sessions.length} 个课次（按开始时间升序）</p>
        <table>
          <thead><tr><th>课次</th><th>开始（UTC）</th><th>结束（UTC）</th><th>课程 / 等级</th><th>教练</th><th>沙滩</th><th>容量</th><th>已确认</th><th>候补</th><th>状态</th></tr></thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/sessions/${s.id}`}>#{s.id}</Link></td>
                <td className="small">{s.startsAt.replace("T", " ").slice(0, 16)}</td>
                <td className="small">{s.endsAt.replace("T", " ").slice(0, 16)}</td>
                <td>{s.courseTypeName} <span className="muted small">L{s.courseLevel}</span></td>
                <td>{s.coachName}</td>
                <td>{s.beachName}</td>
                <td>{s.capacity}</td>
                <td>{s.confirmedCount}</td>
                <td>{s.waitlistCount}</td>
                <td>{statusBadge(s.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>周模板与按周排期</h2>
      <p className="muted small">模板修改只影响之后新生成的周，不回溯已生成课次。当前模板 {templates.length} 条。</p>
      <div className="table-wrap card">
        <table>
          <thead><tr><th>模板</th><th>星期（0=周一）</th><th>开始</th><th>时长</th><th>课程</th><th>教练</th><th>沙滩</th><th>容量</th></tr></thead>
          <tbody>
            {templates.map((t) => (
              <tr key={t.id}><td>#{t.id}</td><td>{t.weekday}</td><td>{t.startTime}</td><td>{t.durationMin} 分钟</td><td>{t.courseTypeName}</td><td>{t.coachName}</td><td>{t.beachName}</td><td>{t.capacity}</td></tr>
            ))}
            {templates.length === 0 ? <tr><td colSpan={8} className="muted">尚无模板</td></tr> : null}
          </tbody>
        </table>
      </div>
      {canManage ? (
        <div className="grid">
          <OperationForm
            title="新建课程周模板"
            endpoint="/api/templates"
            submitLabel="创建模板"
            fields={[
              { name: "courseTypeId", label: "课程类型", type: "select", required: true, options: courseTypes.map((c) => ({ value: c.id, label: c.name + "（L" + c.level + "）" })) },
              { name: "coachId", label: "教练", type: "select", required: true, options: coaches.map((c) => ({ value: c.id, label: c.name })) },
              { name: "beachId", label: "沙滩", type: "select", required: true, options: beaches.map((b) => ({ value: b.id, label: b.name })) },
              { name: "weekday", label: "星期（0=周一，6=周日）", type: "number", required: true, defaultValue: 1 },
              { name: "startTime", label: "开始时间（UTC HH:MM）", required: true, defaultValue: "06:00" },
              { name: "durationMin", label: "时长（分钟）", type: "number", required: true, defaultValue: 120 },
              { name: "capacity", label: "容量", type: "number", required: true, defaultValue: 4 },
            ]}
          />
          <OperationForm
            title="按周生成课次"
            endpoint="/api/schedule/generate"
            submitLabel="生成该周"
            fields={[{ name: "weekStart", label: "周内任意一天（ISO 日期或时间）", required: true, defaultValue: "2026-03-16" }]}
          />
          <OperationForm
            title="新建单次课次"
            endpoint="/api/sessions"
            submitLabel="创建课次"
            fields={[
              { name: "courseTypeId", label: "课程类型", type: "select", required: true, options: courseTypes.map((c) => ({ value: c.id, label: c.name + "（L" + c.level + "）" })) },
              { name: "coachId", label: "教练", type: "select", required: true, options: coaches.map((c) => ({ value: c.id, label: c.name })) },
              { name: "beachId", label: "沙滩", type: "select", required: true, options: beaches.map((b) => ({ value: b.id, label: b.name })) },
              { name: "startsAt", label: "开始（本地时间）", type: "datetime-local", required: true, defaultValue: "2026-03-16T14:00" },
              { name: "endsAt", label: "结束（本地时间）", type: "datetime-local", required: true, defaultValue: "2026-03-16T16:00" },
              { name: "capacity", label: "容量", type: "number", required: true, defaultValue: 4 },
            ]}
          />
        </div>
      ) : (
        <p className="muted small">排期模板与按周生成仅店长可操作。</p>
      )}
    </div>
  );
}
