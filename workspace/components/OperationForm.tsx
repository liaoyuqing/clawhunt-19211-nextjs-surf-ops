"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export type FieldSpec = {
  name: string;
  label: string;
  type?: "text" | "number" | "datetime-local" | "select" | "textarea";
  options?: { value: string | number; label: string }[];
  defaultValue?: string | number;
  required?: boolean;
  step?: string;
  nullable?: boolean;
};

type Props = {
  title?: string;
  endpoint: string;
  method?: string;
  fields: FieldSpec[];
  fixed?: Record<string, unknown>;
  submitLabel: string;
  successText?: string;
};

function toIso(v: string): string {
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : v;
}

export default function OperationForm({ title, endpoint, method = "POST", fields, fixed = {}, submitLabel, successText }: Props) {
  const router = useRouter();
  const initial: Record<string, string> = {};
  for (const f of fields) initial[f.name] = f.defaultValue === undefined ? "" : String(f.defaultValue);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const payload: Record<string, unknown> = { ...fixed };
    for (const f of fields) {
      const raw = values[f.name] ?? "";
      if (raw === "") {
        if (f.required) { setMsg({ ok: false, text: `请填写：${f.label}` }); setBusy(false); return; }
        continue;
      }
      if (f.type === "number") payload[f.name] = Number(raw);
      else if (f.type === "datetime-local") payload[f.name] = toIso(raw);
      else if (f.type === "select" && f.options) {
        const opt = f.options.find((o) => String(o.value) === raw);
        payload[f.name] = opt ? opt.value : raw;
      } else payload[f.name] = raw;
    }
    payload.requestId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    try {
      const res = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg({ ok: true, text: `${successText || "已完成"}（${res.status}）` });
        router.refresh();
      } else {
        setMsg({ ok: false, text: `${data.error || "错误"}：${data.message || res.status}` });
      }
    } catch {
      setMsg({ ok: false, text: "网络请求失败" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      {title ? <h3 style={{ marginTop: 0 }}>{title}</h3> : null}
      <div className="row">
        {fields.map((f) => (
          <label key={f.name}>
            {f.label}
            {f.type === "select" ? (
              <select value={values[f.name]} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}>
                {!f.required ? <option value="">—</option> : null}
                {(f.options || []).map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
              </select>
            ) : f.type === "textarea" ? (
              <textarea value={values[f.name]} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
            ) : (
              <input
                type={f.type === "number" ? "number" : f.type === "datetime-local" ? "datetime-local" : "text"}
                step={f.step}
                value={values[f.name]}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
              />
            )}
          </label>
        ))}
        <button type="submit" disabled={busy}>{busy ? "处理中…" : submitLabel}</button>
      </div>
      {msg ? <p className={`msg ${msg.ok ? "ok" : "err"}`}>{msg.text}</p> : null}
    </form>
  );
}
