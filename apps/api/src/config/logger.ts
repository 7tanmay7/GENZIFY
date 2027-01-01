import type { PinoLoggerOptions } from "fastify/types/logger.js";
import type { AppEnv } from "./env.js";

const REDACTED_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers[\"set-cookie\"]",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.refreshToken",
  "*.accessToken",
  "*.bankAccount",
  "*.pan"
];

export function buildLoggerOptions(env: Pick<AppEnv, "NODE_ENV" | "LOG_LEVEL">): PinoLoggerOptions {
  const isDev = env.NODE_ENV === "development";
  return {
    level: env.LOG_LEVEL,
    redact: {
      paths: REDACTED_PATHS,
      censor: "[REDACTED]"
    },
    ...(isDev
      ? {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "SYS:standard" }
          }
        }
      : {})
  };
}
