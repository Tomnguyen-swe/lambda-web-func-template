const pages = {
  login: ["Welcome back", "Sign in to pick up your conversations.", "/login", "Sign in"],
  register: ["Create an account", "Save your chats and come back anytime.", "/register", "Create account"],
  verify: ["Check your email", "Enter the code from your sign-up email to confirm your account.", "/verify-email", "Verify email"],
  forgot: ["Forgot password?", "Enter your email and we’ll send you a reset code.", "/forgot-password", "Send reset code"],
  reset: ["Reset password", "If your email is eligible, a six-digit code is on its way.", "/reset-password", "Update password"],
} as const;
export type Page = keyof typeof pages;
type Options = { email: string; chat?: string; google: boolean; notice: string; error: boolean };

export function accountPage(step: Page, { email, chat, google, notice, error }: Options) {
  const [title, description, path, submit] = pages[step];
  const signup = step === "register";
  const login = step === "login";
  const newPassword = signup || step === "reset";
  const confirm = step === "verify" || step === "reset";
  const query = chat ? "?chat=" + encodeURIComponent(chat) : "";
  const safeEmail = email.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const googleLogin = "/api/v1/auth/login?provider=Google" + (chat ? "&amp;chat=" + encodeURIComponent(chat) : "");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${title} · CatGPT</title>
  <link rel="icon" href="/public/tabby.svg">
  <link rel="stylesheet" href="/public/auth/account.css">
  <script defer src="/public/auth/account.js"></script>
</head>
<body>
  <aside aria-hidden="true"><img src="/public/auth/window.svg" alt=""></aside>
  <main>
    <a class="brand" href="/login${query}"><img src="/public/tabby.svg" alt="" width="38" height="35">CatGPT</a>
    <section aria-labelledby="title">
      <h1 id="title">${title}</h1>
      <p class="intro">${description}</p>
      ${notice ? `<p class="notice ${error ? "error" : ""}" role="${error ? "alert" : "status"}">${notice}</p>` : ""}
      ${google && (login || signup) ? `<a class="google" href="${googleLogin}">
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.92 3.27-4.75 3.27-8.1Z"/>
          <path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23Z"/>
          <path fill="#fbbc05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.15a11 11 0 0 0 0 9.86Z"/>
          <path fill="#ea4335" d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.85 6.07l3.69 2.84C6.71 7.31 9.14 5.38 12 5.38Z"/>
        </svg>Continue with Google</a><div class="divider">or</div>` : ""}
      <form action="${path}${query}" method="post">
        <label for="email">Email address</label>
        <input id="email" type="email" name="email" value="${safeEmail}" placeholder="you@example.com" autocomplete="username" maxlength="254" required>
        ${confirm ? `<label for="code">Verification code</label>
        <input id="code" name="code" type="text" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required>` : ""}
        ${login || newPassword ? `<div class="row"><label for="password">${step === "reset" ? "New password" : "Password"}</label>
          ${login ? `<a href="/forgot-password${query}">Forgot password?</a>` : ""}</div>
        <div class="password">
          <input id="password" type="password" name="password" placeholder="${login ? 'Enter your password' : 'Choose a password'}" autocomplete="${login ? "current-password" : "new-password"}" maxlength="256" ${newPassword ? 'minlength="12" aria-describedby="rules"' : ""} required>
          <button type="button" id="reveal" aria-label="Show password" hidden>
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
              <path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3.5"/><path class="slash" d="M3 3L21 21"/>
            </svg>
          </button>
        </div>
        ${newPassword ? '<p id="rules">Use at least 12 characters with uppercase and lowercase letters, a number, and a symbol.</p>' : ""}` : ""}
        <button class="submit" type="submit">${submit}</button>
      </form>
      ${confirm ? `<button type="submit" form="resend" class="link">Resend code</button>
      <form id="resend" action="${path}${query}" method="post"><input type="hidden" name="action" value="resend"><input type="hidden" name="email" value="${safeEmail}"></form>` : ""}
      <p class="switch">${login ? `New to CatGPT? <a href="/register${query}">Create an account</a>` :
        `${signup ? 'Already have an account? ' : ''}<a href="/login${query}">${signup ? 'Sign in' : 'Back to sign in'}</a>`}</p>
    </section>
    <footer><a href="/privacy">Privacy</a><span>·</span><a href="/terms">Terms</a></footer>
  </main>
</body>
</html>`;
}
