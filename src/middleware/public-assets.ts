import express from "express";

// Only files served before authentication may opt into shared caching.
export const publicAssets = express.static("src/public", {
  index: false,
  fallthrough: false,
  redirect: false,
  setHeaders(res, path) {
    res.setHeader("Cache-Control", path.endsWith(".webmanifest")
      ? "public, max-age=86400, s-maxage=86400"
      : "public, max-age=604800, s-maxage=2592000");
  },
});
