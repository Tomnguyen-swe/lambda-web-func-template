import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";

type Operation = "D1Query" | "SqsSend" | "RedisSubscribe" | "ReplyStream" |
  "CognitoAccount" | "CognitoCallback" | "VerifyToken" | "CognitoProfile" | "Express";

const errorTypes = new Set([
  "TypeError", "RangeError", "SyntaxError", "TimeoutError", "AbortError", "HttpError",
  "APIConnectionError", "APIConnectionTimeoutError", "RateLimitError", "AuthenticationError",
  "PermissionDeniedError", "InternalServerError", "BadRequestError", "FetchError",
]);

// Keep only diagnostic fields. SDK messages and stacks can contain private data.
export function recordFailure(res: Response, operation: Operation, error?: unknown) {
  const cause = error as { status?: unknown; $metadata?: { httpStatusCode?: unknown } } | null;
  const status = cause?.status ?? cause?.$metadata?.httpStatusCode;
  res.locals.failure = {
    operation,
    errorType: error instanceof Error && errorTypes.has(error.name)
      ? error.name : "Error",
    upstreamStatus: typeof status === "number" && operation !== "Express" ? status : undefined,
  };
}

export function databaseFailure(res: Response, error: unknown) {
  recordFailure(res, "D1Query", error);
  res.sendStatus(502);
}

export function startRequestLog(req: Request, res: Response) {
  const requestId = randomUUID();
  const start = performance.now();
  res.set("X-Request-ID", requestId);
  // Use registered route patterns, never a raw URL, query string or chat ID.
  const prefix = req.path.match(/^\/api\/v1\/(chats|messages)(?=\/|$)/)?.[0] ?? "";
  // Log failures once the final status and request duration are known.
  res.once("close", () => {
    if (!res.locals.failure && res.statusCode < 500) return;
    const pattern = req.route?.path;
    const suffix = typeof pattern === "string" && pattern !== "/" ? pattern : "";
    const route = prefix + suffix || "unmatched";
    const event = {
      level: "ERROR",
      event: "request_failed",
      requestId,
      method: req.method,
      route,
      status: res.statusCode,
      durationMs: Math.round(performance.now() - start),
      ...res.locals.failure,
    };
    console.error(JSON.stringify(event));
  });
}

export function sendError(res: Response, error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  const clientError = typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 500;
  if (!clientError) recordFailure(res, "Express", error);
  // If streaming already started, close the connection because the status is fixed.
  if (res.headersSent) return void res.destroy();
  res.status(clientError ? status : 500).send(clientError ? "Invalid request" : "Internal Server Error");
}
