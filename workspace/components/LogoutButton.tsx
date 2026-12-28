"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="ghost" onClick={logout} disabled={busy} style={{ padding: "4px 10px", fontSize: 13 }}>
      {busy ? "退出中…" : "退出"}
    </button>
  );
}
