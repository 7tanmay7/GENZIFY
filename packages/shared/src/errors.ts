export type AppErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INSUFFICIENT_STOCK"
  | "INVALID_STATE_TRANSITION"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface AppErrorOptions {
  code: AppErrorCode;
  statusCode: number;
  message: string;
  details?: unknown;
}

export interface AppErrorPayload {
  name: "AppError";
  code: AppErrorCode;
  statusCode: number;
  message: string;
  details?: unknown;
}

export function createAppError(options: AppErrorOptions): Error & AppErrorPayload {
  const err = new Error(options.message) as Error & AppErrorPayload;
  err.name = "AppError";
  err.code = options.code;
  err.statusCode = options.statusCode;
  if (options.details !== undefined) {
    err.details = options.details;
  }
  return err;
}

export function isAppError(value: unknown): value is Error & AppErrorPayload {
  return (
    value instanceof Error &&
    value.name === "AppError" &&
    typeof (value as Partial<AppErrorPayload>).statusCode === "number" &&
    typeof (value as Partial<AppErrorPayload>).code === "string"
  );
}
