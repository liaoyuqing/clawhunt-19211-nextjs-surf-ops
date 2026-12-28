import Link from "next/link";
import { currentActor } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import { countAudit, listGear, listSessions, listStudents } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const actor = await currentActor();
  const sessions = listSessions();
  const students = listStudents();
  const gear = listGear();
  return (
    <div>
      <h1>海盐冲浪俱乐部运营台</h1>
      <p className="lead">一个虚构冲浪俱乐部的课程、教练、学员、装备租赁与押金运营台。全部数据为合成样本，可在本机独立启动。</p>
      {actor ? (
        <div className="card">
          当前身份：<strong>{actor.displayName}</strong>（{ROLE_LABELS[actor.role]}）。从顶部导航进入课程周历、学员、装备与审计；页面按角色显示可用操作，服务端接口再做权限校验。
        </div>
      ) : (
        <div className="card">
          尚未登录。<Link href="/login">前往登录合成账号</Link>（例如 manager、frontdesk、coach1、gear、student01）。
        </div>
      )}
      <div className="grid">
        <div className="card"><h3>课次</h3><p style={{ fontSize: 28, margin: "4px 0" }}>{sessions.length}</p><span className="muted">覆盖四周的固定课程周历</span></div>
        <div className="card"><h3>学员</h3><p style={{ fontSize: 28, margin: "4px 0" }}>{students.length}</p><span className="muted">化名学员与等级档案</span></div>
        <div className="card"><h3>装备</h3><p style={{ fontSize: 28, margin: "4px 0" }}>{gear.length}</p><span className="muted">冲浪板与冲浪服，按件建档</span></div>
        <div className="card"><h3>审计条目</h3><p style={{ fontSize: 28, margin: "4px 0" }}>{countAudit()}</p><span className="muted">只追加的操作流水</span></div>
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>运营闭环建设清单</h2>
        <ol>
          <li>课程排期与教练分配：按周模板生成课次，半开区间防冲突，临时换教练整单生效。</li>
          <li>学员报名与候补：自助报名、容量限制、候补邀约（30 分钟且不晚于开课）、先确认先得。</li>
          <li>装备库存与按次租赁：按件建档、课次绑定、半开区间占用、损坏转待修。</li>
          <li>天气或浪况取消与自动改约：依据与观测时刻、7 日内同等级最早新席、装备改绑。</li>
          <li>押金与超时结算：冻结、15 分钟宽限、按小时进位、封顶押金、请求号幂等。</li>
          <li>角色权限与只追加审计：逐动作服务端鉴权，成功与拒绝都写审计。</li>
        </ol>
        <p className="muted small">初始工程已具备课表、学员、装备只读清单、课次详情、合成登录与基础审计；上述写操作接口当前返回未实现，需要补齐业务规则与联动。</p>
      </div>
    </div>
  );
}
