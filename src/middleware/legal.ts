import { Router } from "express";

export const legal = Router();

const pages = {
  privacy: {
    title: "Privacy policy",
    body: `
      <h2>What we collect</h2>
      <p>When you sign in, we use an account identifier, your email address and any profile name supplied by your sign-in provider. We use these details to identify your account, show your profile and connect you with your chats.</p>
      <p>If you sign in with Google, Amazon Cognito stores your profile picture URL. Your browser loads the picture from Google, including when you later sign in with a password on the same linked account.</p>
      <p>We store chat titles, messages, replies and timestamps so you can return to a conversation. Please keep passwords, payment details and other sensitive information out of your chats.</p>
      <h2>What happens when you delete a chat</h2>
      <p><strong>Deleting a chat hides it from your history.</strong> We mark the chat as deleted in our database. The chat and its messages can remain stored indefinitely. There is currently no automatic purge. To request permanent deletion, contact us below.</p>
      <h2>How the service works</h2>
      <ul>
        <li>Amazon Cognito handles sign-in. If you choose Google, Google also processes your sign-in. We use cookies to keep you signed in and protect the login process.</li>
        <li>Cloudflare D1 stores conversations. Amazon Web Services (AWS) runs the app and queues your messages for processing. Upstash Redis carries replies back to your browser.</li>
        <li>AWS processes network information such as your IP address to deliver the site and limit abuse. We use operational logs, timings and error counts to monitor reliability.</li>
      </ul>
      <h2>Privacy requests</h2>
      <p>To ask about your data or request access, correction or deletion, email us from the address associated with your account. We may need to verify your identity. Never send a password or sign-in code.</p>`,
  },
  terms: {
    title: "Terms of use",
    body: `
      <p>By using CatGPT, you agree to these terms. If you disagree, please do not use the service.</p>
      <h2>What CatGPT does</h2>
      <p>CatGPT is a chat app for entertainment. It generates playful, randomized cat sounds. Don’t rely on its replies for advice or factual information.</p>
      <h2>Your account and messages</h2>
      <p>Keep your sign-in details private. Only submit content you have permission to share. You keep your rights to your messages and allow us to store, process and display them to operate CatGPT.</p>
      <h2>Acceptable use</h2>
      <p>Do not use CatGPT for unlawful activity, attempt to access other people’s accounts or chats, bypass usage limits, or disrupt the service. We may restrict access to prevent abuse or protect other users.</p>
      <h2>Availability and chat history</h2>
      <p>The service may change or become unavailable. Keep your own copy of anything you want to preserve. Deleting a chat hides it from your history and may leave a copy in our database. See our <a href="/privacy">privacy policy</a> for details and deletion requests.</p>`,
  },
};

// Only these two static documents and their shared logo are public.
legal.get("/tabby.svg", (_req, res) => res.sendFile("tabby.svg", { root: "src/frontend" }));
for (const [path, page] of Object.entries(pages)) {
  legal.get("/" + path, (_req, res) => {
    res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${page.title} · CatGPT</title>
  <link rel="icon" href="/tabby.svg">
  <style>
    body { margin:auto; max-width:42rem; padding:2rem 6vw 4rem; font:1.05rem/1.65 system-ui,sans-serif; background:#fffcf7; color:#382822 }
    nav { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem 1rem; font-size:.92rem }
    a { color:#983d19; text-underline-offset:.2em; overflow-wrap:anywhere }
    nav a:first-child { display:flex; align-items:center; gap:.5rem; margin-right:auto; font-weight:700; font-size:1.2rem; text-decoration:none; color:inherit }
    h1,h2 { line-height:1.2; letter-spacing:-.03em }
    h1 { margin:1.4em 0 .25em; font-size:clamp(2rem,6vw,3rem) }
    h2 { margin:1.6em 0 .4em; font-size:1.35rem }
    p,ul { margin:.6em 0 }
    li { margin:.55em 0 }
    small { color:#705c50 }
    footer { margin-top:2rem; border-top:1px solid #e6d9c9; padding-top:1rem }
    @media (prefers-color-scheme: dark) {
      body { background:#241e1c; color:#fff2e4 }
      a { color:#ffab71 }
      small { color:#ccb8a9 }
      footer { border-color:#53433a }
    }
  </style>
</head>
<body>
  <nav><a href="/"><img src="/tabby.svg" alt="" width="40">CatGPT</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
  <main>
    <h1>${page.title}</h1>
    <small>Last updated December 20, 2026</small>
    ${page.body}
  </main>
  <footer>Contact <a href="mailto:keith.chen.dev@gmail.com">keith.chen.dev@gmail.com</a></footer>
</body>
</html>`);
  });
}
