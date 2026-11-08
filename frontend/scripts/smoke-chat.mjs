/**
 * Headless smoke test for the chat workspace.
 * Expects a server on http://127.0.0.1:3100.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "./lib/cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const cdp = await launch({ port: 9225, baseUrl: BASE, width: 1440, height: 1000 });

try {
  await cdp.goto("/login");
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Continue with the demo account"))?.click()',
  );
  check("demo login reaches the workspace", await cdp.waitFor('location.pathname === "/chat"'));

  check(
    "empty state is shown for a new workspace",
    await cdp.evaluate('document.body.innerText.includes("What should the pipeline answer?")'),
  );

  await cdp.evaluate(`
    (() => {
      const button = [...document.querySelectorAll("button")].find((node) =>
        node.textContent.trim().startsWith("How is the confidence score computed"),
      );
      button?.click();
      return Boolean(button);
    })()
  `);

  const answered = await cdp.waitFor('document.querySelector("[data-gate-panel]") !== null', 45000);
  check("answer streams and is scored", answered);

  check(
    "panel shows the three signals",
    await cdp.evaluate(
      'document.body.innerText.includes("Entropy trend") && document.body.innerText.includes("Self-consistency") && document.body.innerText.includes("Retrieval gap")',
    ),
  );

  check(
    "trace records every stage",
    await cdp.evaluate(
      'document.body.innerText.includes("Query classified") && document.body.innerText.includes("Gate decision")',
    ),
  );

  check(
    "sources are listed",
    await cdp.evaluate(`
      (() => {
        const list = document.querySelector("[data-source-list]");
        return Boolean(list) && Number(list.dataset.count) >= 2;
      })()
    `),
  );

  check(
    "answer text matches the pipeline topic",
    await cdp.evaluate(
      'document.body.innerText.includes("Confidence is estimated from three external signals")',
    ),
  );

  const sessionTitle = "How is the confidence score computed?";
  check(
    "conversation appears in the sidebar",
    await cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(sessionTitle)})`),
  );

  // The message must survive a reload, not just live in memory.
  await cdp.goto("/chat");
  check(
    "conversation survives a reload",
    await cdp.waitFor(
      'document.body.innerText.includes("Confidence is estimated from three external signals")',
      12000,
    ),
  );

  // Threshold editing.
  const moved = await cdp.evaluate(`
    (() => {
      const input = document.querySelector("#threshold-high");
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "0.93");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()
  `);
  await sleep(600);
  const stored = await cdp.evaluate(
    'JSON.parse(localStorage.getItem("cgso.chat.thresholds.v2.demo-user") || "null")',
  );
  check("threshold change is applied", moved === true);
  check(
    "threshold change persists",
    stored !== null && Math.abs(stored.high - 0.93) < 0.001,
    stored ? `high=${stored.high}` : "no record",
  );

  // Opening a source drawer.
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.includes("§3 — Composite confidence estimator"))?.click()',
  );
  check(
    "source drawer opens",
    await cdp.waitFor('document.body.innerText.includes("Retrieved passage shown as stored")', 4000),
  );
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Close")?.click()',
  );
  await sleep(300);

  // New chat clears the thread but keeps the history in the sidebar.
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "New chat")?.click()',
  );
  check(
    "new chat clears the thread",
    await cdp.waitFor('document.body.innerText.includes("What should the pipeline answer?")', 4000),
  );
  check(
    "previous conversation stays in the sidebar",
    await cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(sessionTitle)})`),
  );

  // Stop mid-stream.
  await cdp.evaluate(`
    (() => {
      const button = [...document.querySelectorAll("button")].find((node) =>
        node.textContent.trim().startsWith("Why not just retrieve"),
      );
      button?.click();
      return Boolean(button);
    })()
  `);
  await sleep(1400);
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Stop generating")?.click()',
  );
  check(
    "stop halts the stream",
    await cdp.waitFor('document.body.innerText.includes("Stopped by you.")', 6000),
  );

  // Deleting the first conversation specifically (the sidebar is sorted newest first).
  await cdp.evaluate(
    `document.querySelector('[aria-label="Delete ${sessionTitle}"]')?.click()`,
  );
  await sleep(250);
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Yes")?.click()',
  );
  await sleep(500);
  check(
    "delete removes the conversation",
    !(await cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(sessionTitle)})`)),
  );
} finally {
  cdp.close();
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
