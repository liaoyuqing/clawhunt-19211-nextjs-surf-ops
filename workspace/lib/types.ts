import type { Role } from "./constants";

export type Actor = {
  id: number;
  username: string;
  displayName: string;
  role: Role;
};

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorBody(code: string, message: string, details?: unknown) {
  return details === undefined ? { ok: false as const, error: code, message } : { ok: false as const, error: code, message, details };
}
