/**
 * Captures screenshots of the auth screens and the signed-in workspace.
 * Expects a server on http://127.0.0.1:3100.
 *
 * Usage: node scripts/shots-auth.mjs <output-dir>
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CHROME =
  process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = process.argv[2] ?? ".shots";
mkdirSync(OUT, { recursive: true });

async function waitForHttp(url, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // retry
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const child = spawn(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    `--remote-debugging-port=9223`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), "cgso-shots-"))}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

let ws;
try {
  const targets = await waitForHttp("http://127.0.0.1:9223/json/list");
  const page = targets.find((target) => target.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let id = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const entry = pending.get(message.id);
    if (entry) {
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    }
  });
  const send = (method, params = {}) => {
    const requestId = id++;
    ws.send(JSON.stringify({ id: requestId, method, params }));
    return new Promise((resolve, reject) => pending.set(requestId, { resolve, reject }));
  };

  await send("Page.enable");
  await send("Runtime.enable");

  const resize = (width, height) =>
    send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 700,
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return result.result?.value;
  };

  const shot = async (name) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
    console.log("captured", name);
  };

  const go = async (path, width, height) => {
    await resize(width, height);
    await send("Page.navigate", { url: `${BASE}${path}` });
    await sleep(1600);
  };

  await go("/login", 1440, 980);
  await shot("auth-login.png");

  await go("/signup", 1440, 1120);
  await shot("auth-signup.png");

  await go("/login", 500, 980);
  await shot("auth-login-mobile.png");

  await go("/signup", 500, 1250);
  await shot("auth-signup-mobile.png");

  // Sign in with the demo account, then capture the workspace.
  await go("/login", 1440, 900);
  await evaluate(`
    (() => {
      const el = [...document.querySelectorAll("button")].find((node) =>
        (node.textContent || "").includes("Continue with the demo account"),
      );
      el?.click();
      return Boolean(el);
    })()
  `);
  await sleep(1800);
  await shot("workspace.png");
} finally {
  try {
    ws?.close();
  } catch {
    // ignore
  }
  child.kill();
  await sleep(300);
}
