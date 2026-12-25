import { startTimer } from "../shared/metrics.mjs";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from "express";

import { auth, chatPath } from "./middleware/auth.ts";
import { configureSecurityHeaders } from "./lib/security-headers.ts";
import { startRequestLog, sendError } from "./lib/request-log.ts";
import { publicAssets } from "./middleware/public-assets.ts";
import { legal } from "./middleware/legal.ts";
import { chats } from "./middleware/chats.ts";
import { messages } from "./middleware/messages.ts";

type HealthResponse = { status: "ok" };

const app: Express = express();
configureSecurityHeaders(app);
const [host, port] = process.env.AWS_LAMBDA_HTTP_ENDPOINT?.split(":") ?? [
  process.env.HOST || "127.0.0.1",
  process.env.PORT || "3000",
];

const api: Router = express.Router();

// Group chat and message routes under /api/v1.
api.use("/chats", chats);
api.use("/messages", messages);

// Check that the authenticated API can respond without calling D1 or Redis.
api.get("/health", (_request: Request, response: Response<HealthResponse>) => {
  response.json({ status: "ok" });
});

// Assign a request ID before any route can send a response.
app.use((req, res, next) => {
  startRequestLog(req, res);
  next();
});
// Time the full API request, including streamed replies and early disconnects.
app.use("/api/v1", (_req, res, next) => {
  const finish = startTimer("ApiRequest");
  res.once("close", () => finish(!res.writableFinished || res.statusCode >= 500));
  next();
});
// Serve policy pages and public icons before checking the session.
app.use(legal);
app.use("/public", publicAssets);
// Handle sign-in and verify the session for the remaining routes.
app.use(auth);
app.use("/api/v1", api);
// Serve the app for direct chat links so the browser can load the conversation.
app.get(chatPath, (_req, res) => {
  res.sendFile("index.html", { root: "src/frontend" });
});
app.use(express.static("src/frontend"));
// Catch unhandled errors after all routes have had a chance to respond.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  sendError(res, error);
});

app.listen(Number(port), host, (error) => {
  if (error) throw error;
  console.log(`Listening on http://${host}:${port}`);
});
