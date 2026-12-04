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
  // On machines where a Chrome policy force-installs an extension, that extension reloads the
  // tab a few seconds after sign-in and would wipe an answer mid-stream. Let it settle first.
  await cdp.waitFor('performance.getEntriesByType("navigation")[0]?.type === "reload"', 9000);
  await cdp.waitFor('document.readyState === "complete"', 5000);
  await sleep(800);

  check(
    "empty state is shown for a new workspace",
    await cdp.evaluate('document.body.innerText.includes("Ask anything, or add a document")'),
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
  if (!answered && process.env.SMOKE_DEBUG) {
    console.log(await cdp.evaluate(`JSON.stringify({ path: location.pathname, nav: performance.getEntriesByType("navigation")[0]?.type, status: [...document.querySelectorAll("[role=status],[role=alert]")].map((n) => n.textContent.slice(0, 80)), msgs: document.querySelectorAll("[data-message-id]").length, dialogs: document.querySelectorAll("[aria-modal]").length, bubble: document.querySelector("[data-message-id] ~ [data-message-id]")?.textContent.slice(0, 120) })`));
  }

  check(
    "panel shows the three signals",
    await cdp.evaluate(
      'document.body.innerText.includes("Token confidence") && document.body.innerText.includes("Self-consistency") && document.body.innerText.includes("Retrieval gap")',
    ),
  );

  check(
    "trace records every stage",
    await cdp.evaluate(
      '(() => { const panel = document.getElementById("evidence-panel-trace"); return Boolean(panel) && panel.textContent.includes("Query classified") && panel.textContent.includes("Gate decision"); })()',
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

  // Opening a source drawer from the Sources tab.
  await cdp.evaluate('document.getElementById("evidence-tab-sources")?.click()');
  await sleep(200);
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
    await cdp.waitFor('document.body.innerText.includes("Ask anything, or add a document")', 4000),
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

  // ---------- P1: links, rename, pin, drafts, shortcuts
  check(
    "the address bar names the open conversation",
    await cdp.evaluate('location.pathname.startsWith("/chat/") && location.pathname.length > "/chat/".length'),
  );

  const renamed = "Confidence notes";
  await cdp.evaluate(`document.querySelector('[aria-label="Actions for ${sessionTitle}"]')?.click()`);
  await sleep(150);
  await cdp.evaluate('[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Rename")?.click()');
  await sleep(150);
  await cdp.evaluate(`(() => {
    const input = document.querySelector('nav[aria-label="Conversations"] input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, ${JSON.stringify(renamed)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  })()`);
  await sleep(300);
  check(
    "a conversation can be renamed",
    await cdp.evaluate(`document.querySelector('nav[aria-label="Conversations"]').innerText.includes(${JSON.stringify(renamed)})`),
  );

  await cdp.evaluate(`document.querySelector('[aria-label="Actions for ${renamed}"]')?.click()`);
  await sleep(150);
  await cdp.evaluate('[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Pin to top")?.click()');
  await sleep(300);
  check(
    "a conversation can be pinned",
    await cdp.evaluate(`document.querySelector('nav[aria-label="Conversations"]').innerText.trim().toUpperCase().startsWith("PINNED")`),
  );

  // Unsent text survives switching away and back.
  const activeHref = await cdp.evaluate(`document.querySelector('nav[aria-label="Conversations"] a[aria-current="page"]')?.getAttribute("href")`);
  await cdp.evaluate(`(() => {
    const ta = document.querySelector("#composer");
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    set.call(ta, "half-written question");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(400);
  await cdp.evaluate('[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "New chat")?.click()');
  await sleep(200);
  await cdp.evaluate(`document.querySelector('nav[aria-label="Conversations"] a[href="${activeHref}"]')?.click()`);
  await sleep(300);
  check(
    "an unsent draft is kept per conversation",
    await cdp.evaluate('document.querySelector("#composer").value === "half-written question"'),
  );
  await cdp.evaluate(`(() => {
    const ta = document.querySelector("#composer");
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    set.call(ta, "");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.blur();
  })()`);

  await cdp.evaluate('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }))');
  await sleep(200);
  check(
    "? opens the keyboard shortcuts",
    await cdp.evaluate(`Boolean(document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]'))`),
  );
  await cdp.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await sleep(200);
  check(
    "Escape closes the dialog",
    await cdp.evaluate(`!document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')`),
  );

  // Deleting the first conversation specifically (the sidebar is sorted newest first).
  await cdp.evaluate(
    `document.querySelector('[aria-label="Actions for ${renamed}"]')?.click()`,
  );
  await sleep(150);
  await cdp.evaluate('[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Delete")?.click()');
  await sleep(250);
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Yes")?.click()',
  );
  await sleep(500);
  check(
    "delete removes the conversation",
    // Only the sidebar: the "Conversation deleted" toast names the title it removed.
    !(await cdp.evaluate(
      `document.querySelector('nav[aria-label="Conversations"]').innerText.includes(${JSON.stringify(renamed)})`,
    )),
  );
} finally {
  cdp.close();
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
