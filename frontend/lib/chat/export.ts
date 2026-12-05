import type { AssistantMeta, ChatSession, GateDecision } from "@/lib/chat/types";
import { DECISION_META } from "@/lib/chat/types";

const STEP: Record<GateDecision, string> = {
  accept: "Accepted",
  "re-retrieve": "Re-retrieved",
  verify: "Verified",
  regenerate: "Regenerated",
};

function path(meta: AssistantMeta): string {
  const steps = (meta.actions?.length ? meta.actions : [meta.decision]).map((action) => STEP[action]);
  return ["Drafted", ...(meta.abstained ? ["Declined to answer"] : steps)].join(" → ");
}

function signalLine(meta: AssistantMeta): string {
  const { signals } = meta;
  const parts = [`TC ${signals.ets.toFixed(2)}`];
  if (meta.scsMeasured !== false) parts.push(`SCS ${signals.scs.toFixed(2)}`);
  parts.push(`RSG ${signals.rsg.toFixed(2)}`);
  if (signals.grounding !== undefined) parts.push(`GRD ${signals.grounding.toFixed(2)}`);
  return parts.join(" · ");
}

function fileName(session: ChatSession, extension: string): string {
  const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "conversation";
  return `cgso-rag-${slug}.${extension}`;
}

/** The conversation as Markdown, with each answer's gate decision, signals, sources and trace. */
export function conversationMarkdown(session: ChatSession): string {
  const lines = [`# ${session.title}`, "", `_Exported from CGSO-RAG on ${new Date().toLocaleString()}_`, ""];
  for (const message of session.messages) {
    if (message.role === "user") {
      lines.push("## You", "", message.content, "");
      continue;
    }
    lines.push("## CGSO-RAG", "", message.content || "_(no answer)_", "");
    const meta = message.meta;
    if (!meta) {
      if (message.status === "error") lines.push("_This answer could not be finished._", "");
      if (message.status === "stopped") lines.push("_Stopped before it finished._", "");
      continue;
    }
    lines.push(
      `> **Gate:** ${DECISION_META[meta.decision].label} · C ${meta.confidence.toFixed(2)} (fired at θ ${meta.firedThreshold.toFixed(2)})  `,
      `> **Path:** ${path(meta)}  `,
      `> **Signals:** ${signalLine(meta)}  `,
      `> **Class:** ${meta.queryClass} · **Model:** ${meta.tier} · **Latency:** ${meta.latencyMs} ms`,
      "",
    );
    if (meta.sources.length) {
      lines.push("**Sources**", "");
      meta.sources.forEach((source, index) =>
        lines.push(`${index + 1}. ${source.title} — _${source.doc}_ (score ${source.score.toFixed(2)})`),
      );
      lines.push("");
    }
    if (meta.trace.length) {
      lines.push("<details><summary>Pipeline trace</summary>", "");
      meta.trace.forEach((step) => lines.push(`- ${step.atMs} ms · **${step.label}** · ${step.detail}`));
      lines.push("", "</details>", "");
    }
  }
  return lines.join("\n");
}

export function downloadMarkdown(session: ChatSession): void {
  const blob = new Blob([conversationMarkdown(session)], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(session, "md");
  link.click();
  URL.revokeObjectURL(url);
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Opens a print-friendly copy of the conversation and the browser's print dialog,
 * where "Save as PDF" gives a PDF. Returns false when the browser blocked the new window.
 */
export function printConversation(session: ChatSession): boolean {
  const body = session.messages
    .map((message) => {
      if (message.role === "user") return `<section class="q"><h2>You</h2><p>${escape(message.content)}</p></section>`;
      const meta = message.meta;
      const facts = meta
        ? `<p class="meta"><b>${escape(DECISION_META[meta.decision].label)}</b> · C ${meta.confidence.toFixed(2)} (θ ${meta.firedThreshold.toFixed(2)}) · ${escape(path(meta))}<br>${escape(signalLine(meta))} · ${escape(meta.queryClass)} · ${escape(meta.tier)} · ${meta.latencyMs} ms</p>`
        : "";
      const sources = meta?.sources.length
        ? `<ol class="src">${meta.sources
            .map((source) => `<li>${escape(source.title)} — <i>${escape(source.doc)}</i> (${source.score.toFixed(2)})</li>`)
            .join("")}</ol>`
        : "";
      return `<section class="a"><h2>CGSO-RAG</h2><p>${escape(message.content || "(no answer)")}</p>${facts}${sources}</section>`;
    })
    .join("");

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(session.title)}</title>
<style>
  body{font:14px/1.6 Georgia,serif;color:#14213d;max-width:720px;margin:40px auto;padding:0 24px}
  h1{font-size:24px;margin:0 0 4px} .date{color:#5a6478;font:12px system-ui,sans-serif;margin-bottom:28px}
  h2{font:600 11px system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#5a6478;margin:0 0 4px}
  section{break-inside:avoid;margin:0 0 22px} p{white-space:pre-wrap;margin:0}
  .q p{font-weight:600} .meta{margin-top:8px;padding:8px 12px;border-left:3px solid #ff6b5b;background:#f7f2e8;font:12px/1.5 ui-monospace,monospace;color:#25324c}
  .src{font:12px system-ui,sans-serif;color:#25324c;margin:8px 0 0;padding-left:20px}
</style></head><body><h1>${escape(session.title)}</h1><p class="date">Exported from CGSO-RAG on ${escape(new Date().toLocaleString())}</p>${body}
<script>window.addEventListener("load",function(){window.print()})</script></body></html>`;

  const opened = window.open("", "_blank");
  if (!opened) return false;
  opened.document.open();
  opened.document.write(html);
  opened.document.close();
  return true;
}
