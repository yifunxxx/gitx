#!/usr/bin/env node
/**
 * Command-level smoke check for the built desktop UI.
 * This is not a full desktop e2e: it serves the production frontend and
 * checks that the HTML shell and hashed assets are reachable.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "apps/desktop/dist");
const indexHtml = path.join(dist, "index.html");

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitFor(url, timeoutMs) {
  const start = Date.now();
  let lastError = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timed out waiting for ${url}: ${lastError}`);
}

const html = readFileSync(indexHtml, "utf8");
if (!html.includes('id="app"') || !html.includes("<title>gitx</title>")) {
  fail(`built index.html is missing the app shell: ${indexHtml}`);
  process.exit(1);
}

const assetsDir = path.join(dist, "assets");
const assets = readdirSync(assetsDir)
  .filter((name) => name.endsWith(".js"))
  .map((name) => ({ name, size: readFileSync(path.join(assetsDir, name)).length }))
  .sort((a, b) => b.size - a.size);
if (assets.length === 0) {
  fail(`no JS assets in ${assetsDir}`);
  process.exit(1);
}

const port = await freePort();
const preview = spawn(
  "pnpm",
  ["--filter", "@gitx/desktop", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: true },
);

let previewLog = "";
preview.stdout.on("data", (chunk) => {
  previewLog += chunk.toString();
});
preview.stderr.on("data", (chunk) => {
  previewLog += chunk.toString();
});

try {
  const page = await waitFor(`http://127.0.0.1:${port}/`, 20000);
  const body = await page.text();
  if (!body.includes('id="app"')) {
    throw new Error("preview HTML did not include the app root");
  }
  const jsName = assets[0].name;
  const asset = await fetch(`http://127.0.0.1:${port}/assets/${jsName}`);
  if (!asset.ok) {
    throw new Error(`preview asset ${jsName} returned HTTP ${asset.status}`);
  }
  const js = await asset.text();
  if (js.length < 1000) {
    throw new Error(`preview asset ${jsName} was unexpectedly small`);
  }
  console.log(`web preview smoke ok: / and /assets/${jsName}`);
} catch (error) {
  fail(`${error instanceof Error ? error.message : error}\n${previewLog}`);
} finally {
  if (preview.pid) {
    try {
      process.kill(-preview.pid, "SIGTERM");
    } catch {
      preview.kill("SIGTERM");
    }
  }
}
