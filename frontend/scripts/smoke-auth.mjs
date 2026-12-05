/**
 * Headless smoke test for the auth flow, driven over the Chrome DevTools Protocol.
 *
 * Usage:
 *   node scripts/smoke-auth.mjs            # expects a server on http://127.0.0.1:3100
 *
 * Environment:
 *   BASE_URL    default http://127.0.0.1:3100
 *   CHROME_PATH default Windows Chrome install path
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CHROME =
  process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DEBUG_PORT = 9222;

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function waitForHttp(url, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // not up yet
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
        return;
      }
      const handlers = this.listeners.get(message.method);
      if (handlers) handlers.forEach((handler) => handler(message.params));
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "evaluate failed");
    }
    return result.result.value;
  }

  async goto(url) {
    await this.send("Page.navigate", { url });
    await sleep(900);
  }

  async waitFor(expression, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(expression)) return true;
      } catch {
        // page may be mid-navigation
      }
      await sleep(150);
    }
    return false;
  }
}

const helpers = `
  window.__fill = (name, value) => {
    const el = document.querySelector('input[name="' + name + '"]');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  };
  window.__check = (name) => {
    const el = document.querySelector('input[name="' + name + '"]');
    if (!el) return false;
    if (!el.checked) el.click();
    return el.checked;
  };
  window.__submit = () => {
    const button = document.querySelector('button[type="submit"]');
    if (!button) return false;
    button.click();
    return true;
  };
  window.__clickText = (text) => {
    const el = [...document.querySelectorAll("button, a")].find((node) =>
      (node.textContent || "").trim().toLowerCase().includes(text.toLowerCase()),
    );
    if (!el) return false;
    el.click();
    return true;
  };
  true;
`;

const child = spawn(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${mkdtempSync(join(tmpdir(), "cgso-e2e-"))}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

let ws;
try {
  const targets = await waitForHttp(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const page = targets.find((target) => target.type === "page");
  if (!page) throw new Error("No page target available");

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  const cdp = new Cdp(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  // ---------- 1. signup ----------
  await cdp.goto(`${BASE}/signup`);
  await cdp.evaluate("window.location.pathname");
  await cdp.evaluate(helpers);

  const filled = await cdp.evaluate(`
    __fill("name", "Ada Lovelace") &&
    __fill("email", "ada@example.com") &&
    __fill("password", "SuperSecret123") &&
    __fill("confirmPassword", "SuperSecret123") &&
    __check("acceptTerms")
  `);
  check("signup form accepts input", filled === true);

  await cdp.evaluate("__submit()");
  const reachedChat = await cdp.waitFor('window.location.pathname === "/chat"');

  // ---------- 2. signed-in state ----------
  await cdp.evaluate(helpers);
  const sessionStored = await cdp.evaluate(
    'JSON.parse(localStorage.getItem("cgso.session.v2") || "null")?.user?.email === "ada@example.com"',
  );
  // The workspace greets by first name ("Good morning, Ada") once the session loads.
  const welcomeVisible = await cdp.waitFor('/Good (morning|afternoon|evening), Ada/.test(document.body.innerText)', 8000);

  check("signup redirects to /chat", reachedChat === true);
  check("session persisted in storage", sessionStored === true);
  check("workspace greets the new user", welcomeVisible === true);

  // ---------- 3. guard while signed out ----------
  await cdp.evaluate('localStorage.removeItem("cgso.session.v2")');
  await cdp.goto(`${BASE}/chat`);
  const redirected = await cdp.waitFor('window.location.pathname === "/login"', 8000);
  const keptNext = await cdp.evaluate(
    'new URLSearchParams(window.location.search).get("next") === "/chat"',
  );
  check("signed-out /chat redirects to login", redirected === true);
  check("login keeps the ?next target", keptNext === true);

  // ---------- 4. login with the account, then sign out ----------
  await cdp.goto(`${BASE}/login`);
  await cdp.evaluate(helpers);
  await cdp.evaluate(`
    __fill("email", "ada@example.com") &&
    __fill("password", "SuperSecret123")
  `);
  await cdp.evaluate("__submit()");
  const loggedIn = await cdp.waitFor('window.location.pathname === "/chat"');
  check("login returns to /chat", loggedIn === true);

  await cdp.evaluate(helpers);
  const clickedSignOut = await cdp.evaluate(`(() => { const b = document.querySelector('[aria-label="Sign out"]'); b?.click(); return Boolean(b); })()`);
  const signedOut = await cdp.waitFor('window.location.pathname === "/"', 8000);
  if (!signedOut && process.env.SMOKE_DEBUG) {
    console.log(await cdp.evaluate(`JSON.stringify({ clicked: ${"${clickedSignOut}"}, path: location.pathname, nav: performance.getEntriesByType("navigation")[0]?.type, session: localStorage.getItem("cgso.session.v2") !== null, text: document.body.innerText.slice(0, 160) })`));
  }
  await sleep(200);
  const sessionCleared = await cdp.evaluate('localStorage.getItem("cgso.session.v2") === null');
  check("sign out leaves the workspace", signedOut === true);
  check("sign out clears the session", sessionCleared === true);

  // ---------- 5. demo account shortcut ----------
  await cdp.goto(`${BASE}/login`);
  await cdp.evaluate(helpers);
  await cdp.evaluate('__clickText("Continue with the demo account")');
  const demoWorks = await cdp.waitFor('window.location.pathname === "/chat"');
  const demoEmail = await cdp.evaluate(
    'JSON.parse(localStorage.getItem("cgso.session.v2") || "null")?.user?.email === "demo@cgsorag.dev"',
  );
  check("demo account signs in", demoWorks === true);
  check("demo session belongs to the demo user", demoEmail === true);

  // ---------- 6. validation ----------
  await cdp.evaluate('localStorage.removeItem("cgso.session.v2")');
  await cdp.goto(`${BASE}/signup`);
  await cdp.evaluate(helpers);
  await cdp.evaluate('__fill("name", "A") && __fill("email", "nope") && __fill("password", "short")');
  await sleep(150);
  await cdp.evaluate("__submit()");
  await sleep(500);
  const errorsShown = await cdp.evaluate(`
    document.body.innerText.includes("Enter a valid email address") &&
    document.body.innerText.includes("Use at least 8 characters") &&
    window.location.pathname === "/signup"
  `);
  check("invalid signup shows field errors", errorsShown === true);
} finally {
  try {
    ws?.close();
  } catch {
    // ignore
  }
  child.kill();
  await sleep(300);
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;

void rmSync;
