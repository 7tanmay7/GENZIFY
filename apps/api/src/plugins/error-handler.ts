import type { FastifyError, FastifyInstance } from "fastify";
import { isAppError } from "@genzify/shared";

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    const requestId = String(req.id);

    if (isAppError(err)) {
      reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {})
        },
        requestId
      });
      return;
    }

    const validationErr = err as FastifyError;
    if (validationErr.validation) {
      reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: validationErr.validation
        },
        requestId
      });
      return;
    }

    req.log.error({ err, requestId }, "Unhandled request error");
    reply.status(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred"
      },
      requestId
    });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.status(404).send({
      error: {
        code: "NOT_FOUND",
        message: `Route ${req.method} ${req.url} not found`
      },
      requestId: String(req.id)
    });
  });
}
