export const APP_NAME = "海盐冲浪俱乐部运营台";
export const SESSION_COOKIE = "haiyan_session";

export const ROLES = ["manager", "front_desk", "coach", "gear_staff", "student"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  manager: "店长",
  front_desk: "前台",
  coach: "教练",
  gear_staff: "装备员",
  student: "学员",
};

/** 公开业务常量：候补邀约有效期（分钟），且不晚于开课时刻。 */
export const INVITE_WINDOW_MINUTES = 30;
/** 公开业务常量：天气取消后的自动改约搜索窗口（天）。 */
export const RESCHEDULE_WINDOW_DAYS = 7;
/** 公开业务常量：超时费宽限（分钟）。 */
export const OVERTIME_GRACE_MINUTES = 15;
/** 公开业务常量：超时费每小时（分），不足一小时按一小时进位。 */
export const OVERTIME_HOURLY_FEE_CENTS = 500;
/** 公开业务常量：损坏扣款比例（押金百分比）。 */
export const DAMAGE_CHARGE_PERCENT = 50;

export const ENROLLMENT_STATUSES = [
  "confirmed",
  "waitlist",
  "invited",
  "cancelled",
  "declined",
  "expired",
  "rescheduled",
  "reschedule_pending",
] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const ACTIVE_ENROLLMENT_STATUSES: EnrollmentStatus[] = [
  "confirmed",
  "waitlist",
  "invited",
  "reschedule_pending",
];

export const GEAR_STATUSES = ["available", "maintenance", "retired", "lost"] as const;
export type GearStatus = (typeof GEAR_STATUSES)[number];
