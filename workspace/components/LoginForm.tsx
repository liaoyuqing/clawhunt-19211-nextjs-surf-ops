"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

const DEMO_ACCOUNTS = [
  { username: "manager", label: "店长" },
  { username: "frontdesk", label: "前台" },
  { username: "coach1", label: "教练（沈川）" },
  { username: "gear", label: "装备员" },
  { username: "student01", label: "学员（入门）" },
  { username: "student03", label: "学员（进阶）" },
  { username: "student05", label: "学员（高阶）" },
];

export default function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("manager");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username }) });
      const data = await res.json();
      if (!res.ok) { setMsg(data.message || "登录失败"); return; }
      router.push("/calendar");
      router.refresh();
    } catch {
      setMsg("网络请求失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card">
      <form onSubmit={submit} className="row">
        <label>
          合成账号
          <input value={username} onChange={(e) => setUsername(e.target.value)} list="demo-accounts" autoComplete="off" />
        </label>
        <datalist id="demo-accounts">
          {DEMO_ACCOUNTS.map((a) => <option key={a.username} value={a.username}>{a.label}</option>)}
        </datalist>
        <button type="submit" disabled={busy}>{busy ? "登录中…" : "登录"}</button>
      </form>
      {msg ? <p className="msg err">{msg}</p> : null}
      <p className="muted small" style={{ marginTop: 10 }}>
        可用合成账号：manager、frontdesk、coach1～coach4、gear、student01～student24。这里没有真实账号与外部凭证。
      </p>
    </div>
  );
}
