/**
 * Verifies the UI end-to-end against the real FastAPI backend.
 * Requires: backend on :8000 and the frontend on :3000 (built with NEXT_PUBLIC_API_BASE_URL).
 */
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "./lib/cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const cdp = await launch({ port: 9230, baseUrl: BASE, width: 1440, height: 960 });

const results = [];
const check = (name, passed, detail = "") => {
  results.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

/** The demo button is clicked repeatedly: a single click can land before hydration. */
async function loginAsDemo() {
  await cdp.goto("/login");
  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (await cdp.evaluate('location.pathname === "/chat"')) return true;
    await cdp.evaluate(
      '[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Continue with the demo account"))?.click()',
    );
    await sleep(400);
  }
  return false;
}

try {
  check("login reaches the workspace", await loginAsDemo());

  const engineLabel = await cdp.evaluate(
    'document.body.innerText.includes("FastAPI backend")',
  );
  check("UI is wired to the backend", engineLabel === true);

  const emptyState = await cdp.waitFor(
    'document.body.innerText.includes("What should the pipeline answer?")',
    10000,
  );
  check("workspace empty state renders", emptyState === true);

  await cdp.evaluate(`
    (() => {
      const button = [...document.querySelectorAll("button")].find((node) =>
        node.textContent.trim().startsWith("How is the confidence score computed"),
      );
      button?.click();
      return Boolean(button);
    })()
  `);

  const scored = await cdp.waitFor('document.querySelector("[data-gate-panel]") !== null', 60000);
  check("backend answer is scored in the panel", scored === true);

  const trace = await cdp.evaluate(
    'document.body.innerText.includes("Query classified") && document.body.innerText.includes("Gate decision")',
  );
  check("backend trace rendered", trace === true);

  const feedback = await cdp.waitFor(
    'document.querySelector(\'[aria-label="Mark answer correct"]\') !== null',
    20000,
  );
  check("feedback controls appear for backend answers", feedback === true);

  let pressed = false;
  for (let attempt = 0; attempt < 12 && !pressed; attempt += 1) {
    await cdp.evaluate(
      'document.querySelector(\'[aria-label="Mark answer correct"]\')?.click()',
    );
    await sleep(300);
    pressed = await cdp.evaluate(
      'document.querySelector(\'[aria-label="Mark answer correct"]\')?.getAttribute("aria-pressed") === "true"',
    );
  }
  check("feedback is recorded in the UI", pressed === true);

  await cdp.screenshot("../.shots/chat-backend.png");
} finally {
  cdp.close();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
if (passed !== results.length) process.exitCode = 1;
