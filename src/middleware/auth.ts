import { cognito } from "../lib/cognito.ts";
import { accountPages, chatPath } from "./account-pages.ts";
import { recordFailure } from "../lib/request-log.ts";
import { https, HttpError } from "../../shared/https.ts";
import { createHash, randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { verifyAccessToken } from "../lib/verification.ts";

const { COGNITO_DOMAIN: domain, COGNITO_CLIENT_ID: clientId } = process.env;
const origin = process.env.APP_ORIGIN ?? (process.env.AWS_LAMBDA_HTTP_ENDPOINT ? "" : "http://localhost:3000");
if (!clientId || !domain?.startsWith("https://") ||
    !(origin.startsWith("https://") || origin === "http://localhost:3000")) {
  throw new Error("Configure COGNITO_DOMAIN, COGNITO_CLIENT_ID and APP_ORIGIN before starting");
}

export { chatPath };
const callback = "/api/v1/auth/callback";
const redirectUri = origin + callback;
const secure = origin.startsWith("https://");
const options = { httpOnly: true, secure, sameSite: "lax", path: "/" } as const;
const session = secure ? "__Host-session" : "session";
const attempt = secure ? "__Host-login" : "login";

// Read a named cookie from the request. The session token still needs verification.
function cookie(req: Request, name: string) {
  const prefix = name + "=";
  return req.headers.cookie?.split(/;\s*/).find(item => item.startsWith(prefix))?.slice(prefix.length);
}

export const auth = Router();

// Prevent caching and reject state-changing requests from other origins to guard against CSRF.
auth.use((req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin") !== origin) {
    return void res.sendStatus(403);
  }
  next();
});

function setSession(res: Response, token: string, expires: Date) {
  res.cookie(session, token, { ...options, expires });
}

const googleEnabled = process.env.COGNITO_GOOGLE_ENABLED !== "false";
auth.use(accountPages(setSession, googleEnabled));

// Start Cognito managed login without requiring a session. Keep state and the PKCE
// verifier in a 10-minute cookie and send Cognito the verifier’s SHA-256 challenge.
auth.get("/api/v1/auth/login", (req, res) => {
  // Keep the requested chat ID so the user can return to it after sign-in.
  const chatId = typeof req.query.chat === "string" ? chatPath.exec("/c/" + req.query.chat)?.[1] : undefined;
  // Mark the retry in state so blocked cookies cannot cause a redirect loop.
  const state = (req.query.retry === "1" ? "retry-" : "") + randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  res.cookie(attempt, [state, verifier, chatId].join("."), { ...options, maxAge: 600000 });
  const query = new URLSearchParams({
    response_type: "code", client_id: clientId, scope: process.env.COGNITO_PROFILE_SCOPE === "false" ? "openid email" : "openid email profile", redirect_uri: redirectUri,
    state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url")
  });
  if (googleEnabled && req.query.provider === "Google") query.set("identity_provider", "Google");
  res.redirect(domain + "/oauth2/authorize?" + query);
});

// GET /api/v1/auth/callback completes the login started by this browser.
// Match state before exchanging the authorization code with the original PKCE verifier.
auth.get(callback, async (req, res) => {
  const login = cookie(req, attempt);
  const { state: returnedState, code, error: providerError } = req.query;
  // Restart login once if the temporary cookie expired during sign-in.
  if (!login && providerError === undefined && typeof code === "string" && code &&
      typeof returnedState === "string" && returnedState && !returnedState.startsWith("retry-")) {
    return void res.redirect(303, "/api/v1/auth/login?retry=1");
  }
  const [state, verifier, chatId] = login?.split(".") ?? [];
  if (!state || !verifier || state !== returnedState || typeof code !== "string" || !code || providerError !== undefined) {
    return void res.status(400).send('Invalid or expired login. <a href="/">Try again</a>');
  }
  res.clearCookie(attempt, options);
  try {
    // Exchange the code and verifier for tokens directly with Cognito.
    const [tokens, error] = await https<{ access_token?: string }>(domain + "/oauth2/token", {
      method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: clientId, redirect_uri: redirectUri,
        code, code_verifier: verifier
      })
    });
    if (error && !(error instanceof HttpError)) throw error;
    const token = tokens?.access_token;
    // Verify the access token before creating a session.
    const user = await verifyAccessToken(token);
    if (!user || !token) return void res.status(401).send('Login failed. <a href="/">Try again</a>');
    // Store the verified access token in an HTTP-only cookie that expires with the token.
    setSession(res, token, user.expires);
    const destination = "/c/" + chatId;
    res.redirect(303, chatPath.test(destination) ? destination : "/");
  } catch (error) {
    recordFailure(res, "CognitoCallback", error);
    res.status(503).send('Login unavailable. <a href="/">Try again</a>');
  }
});

// Clear both app cookies, then redirect the browser to end its Cognito session.
// A copied access token can still pass local verification until it expires.
auth.post("/api/v1/auth/logout", (_req, res) => {
  res.clearCookie(session, options);
  res.clearCookie(attempt, options);
  const query = new URLSearchParams({ client_id: clientId, logout_uri: origin + "/" });
  res.redirect(303, domain + "/logout?" + query);
});

// Protect all subsequent API and frontend routes. Verified requests pass the Cognito
// user ID to downstream handlers through res.locals.userId.
auth.use(async (req, res, next) => {
  try {
    const user = await verifyAccessToken(cookie(req, session));
    if (user) {
      res.locals.userId = user.id;
      res.locals.directSignIn = user.direct;
      // Preserve Origin on the sign-out form's same-origin POST.
      res.set("Referrer-Policy", "same-origin");
      return next();
    }
  } catch (error) {
    recordFailure(res, "VerifyToken", error);
    return void res.sendStatus(503);
  }
  // Preserve only a validated chat UUID across sign-in.
  const chatId = chatPath.exec(req.path)?.[1];
  if (req.method !== "GET" || (req.path !== "/" && !chatId)) {
    return void res.status(401).json({ error: "Sign-in required" });
  }
  res.redirect(chatId ? "/login?chat=" + chatId : "/login");
});

// Direct password tokens authorize GetUser. OAuth tokens authorize userInfo.
async function profileFor(token: string, direct: boolean) {
  if (direct) {
    const [user, error] = await cognito("GetUser", { AccessToken: token });
    const attributes = user?.UserAttributes?.map(({ Name, Value }) => [Name, Value] as const);
    return [Object.fromEntries(attributes ?? []), error] as const;
  }
  return https<Record<string, unknown>>(domain + "/oauth2/userInfo", {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(5000),
  });
}

auth.get("/api/v1/auth/me", async (req, res) => {
  const [profile, error] = await profileFor(cookie(req, session)!, res.locals.directSignIn);
  // Only return profile details for the signed-in account.
  if (error || !profile || profile.sub !== res.locals.userId) {
    recordFailure(res, "CognitoProfile", error);
    return void res.sendStatus(502);
  }

  const field = (key: string) => typeof profile[key] === "string" ? profile[key].trim() : "";
  const name = field("name") ||
    [field("given_name"), field("family_name")].filter(Boolean).join(" ") ||
    field("preferred_username") || field("email").split("@")[0] || "Profile";
  // A linked account keeps its last synced picture across sign-in methods.
  const url = URL.parse(field("picture"));
  const picture = url && url.protocol === "https:" && !url.username && !url.password && !url.port &&
    /^lh[0-9]+\.googleusercontent\.com$/.test(url.hostname) ? url.href : undefined;
  res.json({ name, picture });
});
