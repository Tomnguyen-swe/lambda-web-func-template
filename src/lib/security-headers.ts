import type { Express } from "express";

// Register before static files, authentication redirects and API routes.
export function configureSecurityHeaders(app: Express) {
  app.disable("x-powered-by");

  const domain = process.env.COGNITO_DOMAIN;
  const logoutOrigin = domain ? new URL(domain).origin : "";
  const policy = [
    "default-src 'self'",
    // Only the inline theme initializer in src/frontend/index.html needs a hash.
    "script-src 'self' 'sha256-NeT90+bNditQve/6PcPVMgU2whB90Eg/yOX853kuVQ4='",
    "style-src 'self' 'unsafe-inline'", // Public policy pages embed their CSS.
    "img-src 'self' https://*.googleusercontent.com",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    // The same-origin sign-out form redirects to Cognito.
    `form-action 'self' ${logoutOrigin}`.trim(),
  ].join("; ");

  const headers: Record<string, string> = {
    "Content-Security-Policy": policy,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
  // CloudFront terminates TLS, so the public origin determines HTTPS policy.
  if (process.env.APP_ORIGIN?.startsWith("https://")) {
    headers["Strict-Transport-Security"] = "max-age=31536000";
  }

  app.use((_req, res, next) => {
    res.set(headers);
    next();
  });
}
