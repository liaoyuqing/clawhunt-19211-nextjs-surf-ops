import { getDb } from "./db";

function testMode(): boolean {
  return process.env.HAIYAN_TEST_MODE === "1";
}

/** 逻辑时钟：测试模式下可由 /api/test/clock 或 /api/test/reset 驱动，便于稳定复现时间相关规则。 */
export function nowIso(): string {
  if (testMode()) {
    const row = getDb().prepare("SELECT value FROM meta WHERE key = 'clock_now'").get() as { value?: string } | undefined;
    if (row?.value) return new Date(row.value).toISOString();
  }
  return new Date().toISOString();
}

export function nowMs(): number {
  return Date.parse(nowIso());
}

export function isTestMode(): boolean {
  return testMode();
}
