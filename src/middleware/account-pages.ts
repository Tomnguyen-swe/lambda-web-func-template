import { Router, urlencoded, type Request, type Response } from "express";
import { cognito } from "../lib/cognito.ts";
import { recordFailure } from "../lib/request-log.ts";
import { verifyAccessToken } from "../lib/verification.ts";
import { accountPage, type Page } from "../views/account.ts";

export const chatPath = /^\/c\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;

const routes: Record<string, Page> = {
  "/login": "login",
  "/register": "register",
  "/forgot-password": "forgot",
  "/verify-email": "verify",
  "/reset-password": "reset",
};

export function accountPages(setSession: (res: Response, token: string, expires: Date) => void, google: boolean) {
  const router = Router();
  const paths = Object.keys(routes);
  router.get(paths, show);
  router.post(paths, urlencoded({ extended: false, limit: "16kb", parameterLimit: 8 }), show);
  return router;

  async function show(req: Request, res: Response) {
    const page = routes[req.path.toLowerCase().replace(/\/$/, "")];
    const chat = typeof req.query.chat === "string" ? chatPath.exec("/c/" + req.query.chat)?.[1] : undefined;
    // Browsers omit Origin on form submissions under a no-referrer policy.
    res.set("Referrer-Policy", "same-origin");
    const field = (name: string): string => typeof req.body?.[name] === "string" ? req.body[name] : "";
    const email = field("email").trim();
    const password = field("password");
    const code = field("code").trim();
    function render(step: Page, notice = "", status = 200) {
      res.status(status).send(accountPage(step, { email, chat, google, notice, error: status >= 400 }));
    }
    if (req.method !== "POST") return render(page);
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email)) {
      return render(page, "Enter a valid email address.", 400);
    }
    const resend = field("action") === "resend";
    if ((page === "verify" || page === "reset") && !resend && !/^\d{6}$/.test(code)) {
      return render(page, "Enter the six-digit code from your email.", 400);
    }
    if (page === "login" || page === "register" || (page === "reset" && !resend)) {
      if (!password || password.length > 256) return render(page, "Enter a valid password.", 400);
      if (page !== "login" && password.length < 12) return render(page, "Use at least 12 characters.", 400);
    }

    function fail(error: Error) {
      switch (error.name) {
        case "TooManyRequestsException":
        case "LimitExceededException":
        case "TooManyFailedAttemptsException":
          return render(page, "Too many attempts. Wait a few minutes and try again.", 429);
        case "CodeMismatchException":
        case "ExpiredCodeException":
          return render(page, "Check the code or request a new one.", 400);
        case "InvalidPasswordException":
        case "PasswordHistoryPolicyViolationException":
          return render(page, "Choose a different password that meets all the requirements.", 400);
        case "InvalidParameterException":
          return render(page, "Check your details and try again.", 400);
        case "UserNotConfirmedException":
          return render("verify", "Verify your email to continue. You can request a new code below.");
        case "PasswordResetRequiredException":
          return render("forgot", "Reset your password to continue.");
        case "UsernameExistsException":
          return render("verify");
        case "NotAuthorizedException":
        case "UserNotFoundException":
          if (page === "forgot") return render("reset");
          if (page === "login") return render(page, "Email or password is incorrect.", 401);
          return render(page, "Unable to verify these details. Try signing in or request a new code.", 400);
        default:
          recordFailure(res, "CognitoAccount", error);
          return render(page, "We couldn’t reach the account service. Please try again.", 503);
      }
    }

    const account = { Username: email };
    if (page === "login") {
      const [result, error] = await cognito("InitiateAuth", {
        AuthFlow: "USER_PASSWORD_AUTH", AuthParameters: { USERNAME: email, PASSWORD: password },
      });
      if (error) return fail(error);
      if (result.ChallengeName) {
        return res.redirect(303, "/api/v1/auth/login" + (chat ? "?chat=" + chat : ""));
      }
      const token = result.AuthenticationResult?.AccessToken;
      try {
        const user = await verifyAccessToken(token);
        if (!user || !token) return fail(new Error("Invalid authentication result"));
        setSession(res, token, user.expires);
        return res.redirect(303, chat ? "/c/" + chat : "/");
      } catch (cause) {
        return fail(cause instanceof Error ? cause : new Error("Verification failed"));
      }
    }
    if (page === "register") {
      const [result, error] = await cognito("SignUp", {
        ...account, Password: password, UserAttributes: [{ Name: "email", Value: email }],
      });
      if (error) return fail(error);
      return result.UserConfirmed ? render("login", "Your account is ready. Sign in to continue.") : render("verify");
    }
    if (page === "verify") {
      const [, error] = resend
        ? await cognito("ResendConfirmationCode", account)
        : await cognito("ConfirmSignUp", { ...account, ConfirmationCode: code });
      if (error) return fail(error);
      return resend ? render("verify", "Check your inbox for a new code.")
        : render("login", "Email verified. Sign in to start chatting.");
    }
    if (page === "forgot" || resend) {
      const [, error] = await cognito("ForgotPassword", account);
      if (error && !["UserNotFoundException", "InvalidParameterException", "NotAuthorizedException"].includes(error.name)) {
        return fail(error);
      }
      return render("reset", resend ? "Check your inbox for a new code." : "");
    }
    const [, error] = await cognito("ConfirmForgotPassword", { ...account, ConfirmationCode: code, Password: password });
    if (error) return fail(error);
    return render("login", "Password updated. Sign in with your new password.");
  }
}
