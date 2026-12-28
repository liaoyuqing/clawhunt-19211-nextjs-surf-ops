import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { currentActor } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/constants";
import LogoutButton from "@/components/LogoutButton";

export const metadata: Metadata = {
  title: "海盐冲浪俱乐部运营台",
  description: "虚构冲浪俱乐部的课程、装备与押金运营台（合成数据）",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const actor = await currentActor();
  return (
    <html lang="zh-CN">
      <body>
        <header className="topbar">
          <span className="brand">海盐冲浪 · 运营台</span>
          <nav>
            <Link href="/calendar">课程周历</Link>
            <Link href="/students">学员</Link>
            <Link href="/gear">装备</Link>
            <Link href="/audit">审计</Link>
          </nav>
          <span className="who">
            {actor ? `${actor.displayName}（${ROLE_LABELS[actor.role]}）` : "未登录"}
          </span>
          {actor ? <LogoutButton /> : <Link href="/login" style={{ color: "#fff" }}>登录</Link>}
        </header>
        <main>{children}</main>
        <footer>海盐冲浪俱乐部 · 虚构场景 · 全部人物、课程、装备与业务数据均为合成样本</footer>
      </body>
    </html>
  );
}
