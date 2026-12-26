// Copies only runtime web assets into ./www so Capacitor never bundles node_modules or build scripts into the APK.
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = join(here, "www");
const ITEMS = [
  "index.html",
  "styles.css",
  "anek.ttf",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
  "manifest.webmanifest",
  "sw.js",
  "js"
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const item of ITEMS) {
  const src = join(here, item);
  if (existsSync(src)) {
    cpSync(src, join(out, item), { recursive: true });
  }
}
console.log("Prepared mobile/www bundle.");
