import Link from "next/link";
import { listStudents } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default function StudentsPage() {
  const students = listStudents();
  return (
    <div>
      <h1>学员档案</h1>
      <p className="lead">24 名化名学员及其冲浪等级（1 入门 / 2 进阶 / 3 高阶）。报名与候补必须符合课程等级要求。</p>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>学员</th><th>账号</th><th>等级</th><th>已确认课次</th><th>在租装备</th><th>档案</th></tr></thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.userId}>
                <td>{s.displayName}</td><td>{s.username}</td><td>L{s.level}</td><td>{s.confirmedCount}</td><td>{s.activeRentals}</td>
                <td><Link href={"/students/" + s.userId}>查看</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
