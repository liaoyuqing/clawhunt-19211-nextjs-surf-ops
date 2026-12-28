"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = {
  label: string;
  endpoint: string;
  method?: string;
  body?: Record<string, unknown>;
  variant?: "primary" | "ghost" | "warn";
  confirmText?: string;
};

export default function ActionButton({ label, endpoint, method = "POST", body = {}, variant = "primary", confirmText }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run() {
    if (confirmText && typeof window !== "undefined" && !window.confirm(confirmText)) return;
    setBusy(true);
    setMsg(null);
    try {
      const payload = { ...body, requestId: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) };
      const res = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      setMsg({ ok: res.ok, text: res.ok ? `已完成（${res.status}）` : `${data.error || "错误"}：${data.message || res.status}` });
      if (res.ok) router.refresh();
    } catch {
      setMsg({ ok: false, text: "网络请求失败" });
    } finally {
      setBusy(false);
    }
  }
  const cls = variant === "primary" ? "" : variant;
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button type="button" className={cls} onClick={run} disabled={busy} style={{ padding: "5px 10px", fontSize: 13 }}>
        {busy ? "处理中…" : label}
      </button>
      {msg ? <span className={`msg ${msg.ok ? "ok" : "err"}`} style={{ marginTop: 0 }}>{msg.text}</span> : null}
    </span>
  );
}
