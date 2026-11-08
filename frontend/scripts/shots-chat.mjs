/**
 * Captures chat workspace screenshots. Expects a server on http://127.0.0.1:3100.
 * Usage: node scripts/shots-chat.mjs <output-dir>
 */
import { setTimeout as sleep } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./lib/cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const OUT = process.argv[2] ?? ".shots";
mkdirSync(OUT, { recursive: true });

const cdp = await launch({ port: 9226, baseUrl: BASE, width: 1440, height: 960 });

try {
  await cdp.goto("/login");
  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Continue with the demo account"))?.click()',
  );
  await cdp.waitFor('location.pathname === "/chat"');

  await sleep(1200);
  await cdp.screenshot(join(OUT, "chat-empty.png"));

  await cdp.evaluate(`
    (() => {
      const button = [...document.querySelectorAll("button")].find((node) =>
        node.textContent.trim().startsWith("How is the confidence score computed"),
      );
      button?.click();
      return Boolean(button);
    })()
  `);

  const scored = await cdp.waitFor('document.querySelector("[data-gate-panel]") !== null', 45000);
  console.log("scored:", scored);
  await sleep(1200);
  console.log(
    "stop-button:",
    await cdp.evaluate(
      '[...document.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Stop generating")',
    ),
  );
  await cdp.screenshot(join(OUT, "chat-desktop.png"));

  await cdp.resize(500, 900);
  await sleep(600);
  await cdp.screenshot(join(OUT, "chat-mobile.png"));

  await cdp.evaluate(
    '[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Open confidence panel")?.click()',
  );
  await sleep(600);
  await cdp.screenshot(join(OUT, "chat-mobile-panel.png"));
} finally {
  cdp.close();
}
