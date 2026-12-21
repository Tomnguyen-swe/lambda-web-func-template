import { startTimer } from "../triggers/metrics.mjs";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from "express";

import { auth, chatPath } from "./middleware/auth.ts";
import { startRequestLog, sendError } from "./lib/request-log.ts";
import { legal } from "./middleware/legal.ts";
import { chats } from "./middleware/chats.ts";
import { messages } from "./middleware/messages.ts";

type HealthResponse = { status: "ok" };

const app: Express = express();
const [host, port] = process.env.AWS_LAMBDA_HTTP_ENDPOINT?.split(":") ?? [
  process.env.HOST || "127.0.0.1",
  process.env.PORT || "3000",
];

const api: Router = express.Router();

api.use("/chats", chats);
api.use("/messages", messages);

api.get("/health", (_request: Request, response: Response<HealthResponse>) => {
  response.json({ status: "ok" });
});

app.use((req, res, next) => {
  startRequestLog(req, res);
  next();
});
app.use("/api/v1", (_req, res, next) => {
  const finish = startTimer("ApiRequest");
  res.once("close", () => finish(!res.writableFinished || res.statusCode >= 500));
  next();
});
app.use(legal);
// Phones can fetch home-screen icons without session cookies.
app.get(
  ["/site.webmanifest", "/icon-180.png", "/icon-192.png", "/icon-512.png"],
  express.static("src/frontend"),
);
app.use(auth);
app.use("/api/v1", api);
app.get(chatPath, (_req, res) => {
  res.sendFile("index.html", { root: "src/frontend" });
});
app.use(express.static("src/frontend"));
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  sendError(res, error);
});

app.listen(Number(port), host, (error) => {
  if (error) throw error;
  console.log(`Listening on http://${host}:${port}`);
});
