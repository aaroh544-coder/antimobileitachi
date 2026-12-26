// Zero-dependency static server for running/previewing ITACHI Mobile locally.
// Usage: node serve.mjs [port]
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.argv[2] || process.env.PORT || 4173);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ttf": "font/ttf"
};

createServer((req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${port}`);
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const filePath = normalize(join(here, rel));
  if (!filePath.startsWith(here) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  const type = TYPES[extname(filePath)] || "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "cache-control": extname(filePath) === ".html" ? "no-cache" : "public, max-age=3600",
    "x-content-type-options": "nosniff"
  });
  res.end(readFileSync(filePath));
}).listen(port, "0.0.0.0", () => {
  console.log(`ITACHI Mobile listening on http://localhost:${port}`);
});
