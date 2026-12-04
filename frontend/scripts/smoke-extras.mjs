/**
 * Headless smoke test for the P2 extras: dark theme, command palette, export menu,
 * 404 page, app icon and share image. Expects a server on http://127.0.0.1:3100.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { launch } from "./lib/cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const ctrlK = `document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))`;
const typeInto = (selector, text) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
})()`;
const pressEnter = (selector) =>
  `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`;

const cdp = await launch({ port: 9226, baseUrl: BASE, width: 1440, height: 1000 });

try {
  // ---------- static assets
  const icon = await fetch(`${BASE}/icon.svg`);
  check("app icon is served", icon.ok && (icon.headers.get("content-type") ?? "").includes("svg"));
  const og = await fetch(`${BASE}/opengraph-image`);
  check("share image renders", og.ok && (og.headers.get("content-type") ?? "").includes("image/png"));

  // ---------- 404
  await cdp.goto("/this-page-does-not-exist");
  await cdp.waitFor('document.readyState === "complete"');
  check("unknown routes show the custom 404", await cdp.evaluate('document.body.innerText.includes("Nothing to retrieve here")'));

  // ---------- sign in (and let a policy-installed extension's reload settle; see smoke-chat)
  await cdp.goto("/login");
  await cdp.waitFor('document.readyState === "complete"');
  await sleep(600);
  await cdp.evaluate('[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Continue with the demo account"))?.click()');
  await cdp.waitFor('location.pathname === "/chat"');
  await cdp.waitFor('performance.getEntriesByType("navigation")[0]?.type === "reload"', 9000);
  await cdp.waitFor('document.readyState === "complete"', 5000);
  await sleep(800);

  // Ask one question so there is something to export.
  await cdp.evaluate('[...document.querySelectorAll("button")].find((b) => !b.closest("nav") && b.textContent.trim().startsWith("How is the confidence score computed"))?.click()');
  const answered = await cdp.waitFor('document.querySelector("[data-gate-panel]") !== null', 30000);
  if (!answered) {
    console.log(await cdp.evaluate(`JSON.stringify({ path: location.pathname, nav: performance.getEntriesByType("navigation")[0]?.type, theme: document.documentElement.dataset.theme, modal: document.querySelectorAll("[aria-modal]").length, msgs: document.querySelectorAll("[data-message-id]").length, text: document.body.innerText.slice(0, 300) })`));
  }
  await cdp.evaluate('document.querySelector("[aria-label=\\"Conversation actions\\"]")?.click()');
  await sleep(200);
  check(
    "conversation menu offers Markdown and PDF export",
    await cdp.evaluate('(() => { const t = [...document.querySelectorAll("[role=menuitem]")].map((n) => n.textContent.trim()); return t.includes("Export as Markdown") && t.includes("Print or save as PDF"); })()'),
  );
  await cdp.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await cdp.evaluate('document.querySelector("[aria-label=\\"Conversation actions\\"]")?.focus(); document.body.click()');
  await sleep(200);

  // ---------- command palette
  await cdp.evaluate(ctrlK);
  await sleep(250);
  check("Ctrl+K opens the command palette", await cdp.evaluate('Boolean(document.querySelector("[role=dialog][aria-label=\\"Command palette\\"]"))'));
  check(
    "the palette lists conversations",
    await cdp.evaluate('document.querySelector("#palette-list").innerText.includes("How is the confidence score computed?")'),
  );
  await cdp.evaluate(typeInto('[aria-label="Search conversations and actions"]', "dark"));
  await sleep(150);
  await cdp.evaluate(pressEnter('[aria-label="Search conversations and actions"]'));
  await sleep(300);
  check("the palette switches to the dark theme", await cdp.evaluate('document.documentElement.dataset.theme === "dark"'));
  const pageBg = await cdp.evaluate('getComputedStyle(document.body).backgroundColor');
  check("dark theme repaints the app", pageBg === "rgb(14, 22, 38)", pageBg);

  await cdp.goto("/chat");
  await sleep(1200);
  check("the dark theme survives a reload", await cdp.evaluate('document.documentElement.dataset.theme === "dark"'));

  await cdp.evaluate(ctrlK);
  await sleep(250);
  await cdp.evaluate(typeInto('[aria-label="Search conversations and actions"]', "settings"));
  await sleep(150);
  await cdp.evaluate(pressEnter('[aria-label="Search conversations and actions"]'));
  check("the palette navigates to Settings", await cdp.waitFor('location.pathname === "/settings"', 6000));

  await cdp.evaluate('document.getElementById("settings-tab-appearance")?.click()');
  await sleep(200);
  await cdp.evaluate('[...document.querySelectorAll("[role=radio]")].find((b) => b.textContent.includes("Light"))?.click()');
  await sleep(200);
  check("Settings › Appearance switches back to light", await cdp.evaluate('document.documentElement.dataset.theme === "light"'));

  // ---------- the landing page stays light even in dark mode
  await cdp.evaluate('localStorage.setItem("pluto.theme", "dark")');
  await cdp.goto("/");
  await sleep(1200);
  const landingBg = await cdp.evaluate('getComputedStyle(document.querySelector("[data-theme=light]")).backgroundColor');
  check("the landing page keeps its light design in dark mode", landingBg === "rgb(244, 237, 224)", landingBg);

  // ---------- palette "New chat" from another page opens a fresh chat
  await cdp.goto("/documents");
  await sleep(1200);
  await cdp.evaluate(ctrlK);
  await sleep(250);
  await cdp.evaluate(typeInto('[aria-label="Search conversations and actions"]', "new chat"));
  await sleep(150);
  await cdp.evaluate(pressEnter('[aria-label="Search conversations and actions"]'));
  check(
    "New chat from another page opens an empty chat",
    await cdp.waitFor('location.pathname === "/chat" && document.body.innerText.includes("Ask anything, or add a document")', 8000),
  );
  await cdp.evaluate('localStorage.setItem("pluto.theme", "light")');
} finally {
  cdp.close();
}

const failed = results.filter((result) => !result.passed);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
