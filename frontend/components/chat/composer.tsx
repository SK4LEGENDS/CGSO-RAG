"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";
import { Mic, Slash } from "lucide-react";
import { cn } from "@/lib/cn";
import { useToast } from "@/components/ui/toast";

/*
 * The message box. Adapted from a "PromptBar" design to what CGSO-RAG can actually do:
 *   /   inserts a question template
 *   mic dictates through the browser's speech recognition, where the browser offers it
 *   the send arrow morphs into a stop square while an answer streams
 * There is one Reader model, so there is no model picker. Documents are attached from the toolbar.
 */

/** The backend rejects questions longer than this (QueryRequest.question max_length). */
export const MAX_QUESTION = 2000;

const LINE = 24;
const MAX_ROWS = 7;

/* --------------------------------------------------------------- slash templates */

const COMMANDS = [
  { key: "summarize", name: "/summarize", description: "Summarise the documents", text: "Summarise the selected documents in five short bullet points." },
  { key: "explain", name: "/explain", description: "Plain-language explanation", text: "Explain in plain language: " },
  { key: "quote", name: "/quote", description: "Find the exact passage", text: "Quote the exact passage that says " },
  { key: "compare", name: "/compare", description: "Two things side by side", text: "Compare what the documents say about " },
  { key: "define", name: "/define", description: "How a term is defined", text: "How do the documents define " },
  { key: "pipeline", name: "/pipeline", description: "Ask about CGSO-RAG itself", text: "In the CGSO-RAG pipeline, how does " },
];

/* --------------------------------------------------------------- helpers */

const parseToken = (draft: string) => {
  const match = /(^|\s)\/([\w-]*)$/.exec(draft);
  if (!match) return null;
  return { kind: "slash" as const, query: match[2].toLowerCase(), start: match.index + match[1].length };
};

const ARROW_UP = [12, 4.5, 18.5, 11, 14.25, 11, 14.25, 19.5, 9.75, 19.5, 9.75, 11, 5.5, 11];
const SQUARE = [12, 6, 18, 6, 18, 12, 18, 18, 6, 18, 6, 12, 6, 6];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const pathAt = (t: number) => {
  let d = "";
  for (let i = 0; i < ARROW_UP.length; i += 2) {
    d += `${i ? "L" : "M"}${mix(ARROW_UP[i], SQUARE[i], t).toFixed(2)} ${mix(ARROW_UP[i + 1], SQUARE[i + 1], t).toFixed(2)}`;
  }
  return `${d}Z`;
};

/** Arrow that squashes and tilts as it morphs into a stop square (and back). */
function SendGlyph({ busy }: { busy: boolean }) {
  const reduce = useReducedMotion();
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const direction = useRef(busy ? 1 : -1);
  const progress = useMotionValue(busy ? 1 : 0);

  useEffect(() => {
    const target = busy ? 1 : 0;
    direction.current = busy ? 1 : -1;
    if (progress.get() === target) return undefined;
    const controls = animate(progress, target, reduce ? { duration: 0 } : { duration: 0.24, ease: [0.77, 0, 0.175, 1] });
    return () => controls.stop();
  }, [busy, reduce, progress]);

  useMotionValueEvent(progress, "change", (value) => {
    pathRef.current?.setAttribute("d", pathAt(value));
    const goo = reduce ? 0 : Math.sin(value * Math.PI);
    const sx = 1 - 0.12 * goo;
    if (svgRef.current) svgRef.current.style.transform = goo ? `rotate(${direction.current * 8 * goo}deg) scale(${sx}, ${1 / sx})` : "";
  });

  return (
    <svg ref={svgRef} viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path ref={pathRef} d={pathAt(progress.get())} />
    </svg>
  );
}

/* --------------------------------------------------------------- speech recognition */

interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionCtor = new () => Recognition;

function speechCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

type MenuRow = { key: string; name: string; description?: string };

/* --------------------------------------------------------------- composer */

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  modeLabel = "in-browser mock",
  toolbar,
  disabledReason,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  modeLabel?: string;
  /** Controls shown under the text box, such as attach and document scope. */
  toolbar?: ReactNode;
  /** Why sending is not possible right now (e.g. the API is offline). */
  disabledReason?: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const reduce = useReducedMotion();
  const toast = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLSpanElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastOpen = useRef<string | null>(null);
  const recognition = useRef<Recognition | null>(null);

  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const [canDictate, setCanDictate] = useState(false);
  const [listening, setListening] = useState(false);
  const [pressed, setPressed] = useState(false);

  const length = value.length;
  const tooLong = length > MAX_QUESTION;
  const canSend = value.trim().length > 0 && !tooLong && !disabledReason;
  const armed = running || canSend;

  const token = dismissed ? null : parseToken(value);
  const open: "slash" | null = token?.kind ?? null;
  const query = token?.query ?? "";

  useEffect(() => setCanDictate(speechCtor() !== null), []);

  const list: MenuRow[] = useMemo(() => {
    if (open === "slash") return COMMANDS.filter((command) => command.name.slice(1).startsWith(query));
    return [];
  }, [open, query]);
  const cursor = Math.min(active, Math.max(0, list.length - 1));

  const focusInput = useCallback(() => inputRef.current?.focus({ preventScroll: true }), [inputRef]);

  // Grow the box with its text, up to MAX_ROWS lines.
  useLayoutEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "0px";
    const max = LINE * MAX_ROWS + 16;
    element.style.height = `${Math.max(44, Math.min(element.scrollHeight, max))}px`;
    element.style.overflowY = element.scrollHeight > max ? "auto" : "hidden";
  }, [value, inputRef]);

  // Slide the highlight to the active menu row.
  useLayoutEffect(() => {
    const glow = glowRef.current;
    if (!glow || !open) return;
    const row = rowRefs.current[cursor];
    if (!row) {
      glow.style.opacity = "0";
      return;
    }
    const fresh = lastOpen.current !== open;
    lastOpen.current = open;
    if (fresh) glow.style.transition = "none";
    glow.style.top = `${row.offsetTop}px`;
    glow.style.height = `${row.offsetHeight}px`;
    glow.style.opacity = "1";
    if (fresh) {
      void glow.offsetHeight;
      glow.style.transition = "";
    }
  }, [open, cursor, list]);
  useEffect(() => {
    if (!open) lastOpen.current = null;
  }, [open]);

  useEffect(() => () => recognition.current?.stop(), []);

  /* ---- menus */

  const pick = (row: MenuRow) => {
    const head = token ? value.slice(0, token.start) : value;
    const command = COMMANDS.find((item) => item.key === row.key);
    onChange(`${head}${command?.text ?? ""}`);
    setDismissed(false);
    setActive(0);
    focusInput();
  };

  /* ---- dictation */

  const toggleListen = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const text = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (text) onChange(value.trim() ? `${value.trimEnd()} ${text}` : text);
    };
    rec.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      toast({
        title: "Dictation stopped",
        description: event.error === "not-allowed" ? "Microphone access was blocked." : "This browser's speech service is not available.",
        tone: "error",
      });
    };
    rec.onend = () => {
      setListening(false);
      recognition.current = null;
      focusInput();
    };
    recognition.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      recognition.current = null;
    }
  };

  /* ---- keys and send */

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open === "slash" && list.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((cursor + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        pick(list[cursor]);
        return;
      }
    }
    if (event.key === "Escape" && open) {
      // Close the menu without also stopping a running answer.
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!running && canSend) onSubmit();
    }
  };

  return (
    <div className="border-t border-bone/80 bg-cream/80 px-4 pb-3 pt-3 backdrop-blur sm:px-6">
      <div ref={rootRef} className="relative mx-auto max-w-3xl">
        {open ? (
          <div
            role="listbox"
            aria-label="Question templates"
            id="composer-menu"
            className="animate-pop-in absolute bottom-full left-0 z-30 mb-2 w-full max-w-sm overflow-hidden rounded-2xl border border-bone bg-surface p-1.5 shadow-[var(--shadow-lift)]"
          >
            <div className="relative">
              <span
                ref={glowRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 rounded-xl bg-navy/[0.06] opacity-0 transition-[top,height,opacity] duration-150"
              />
              {list.map((row, index) => (
                <button
                  key={row.key}
                  ref={(element) => {
                    rowRefs.current[index] = element;
                  }}
                  type="button"
                  role="option"
                  aria-selected={index === cursor}
                  className="relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left"
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => pick(row)}
                >
                  <Slash aria-hidden="true" className="size-3.5 shrink-0 text-coral" />
                  <span className="min-w-0 truncate text-sm font-medium text-navy">{row.name.slice(1)}</span>
                  {row.description ? <span className="ml-auto shrink-0 text-xs text-ink-muted">{row.description}</span> : null}
                </button>
              ))}
              {list.length === 0 ? (
                <p className="px-2.5 py-2 text-sm text-ink-muted">
                  {query ? `No matches for “${query}”` : "Nothing to show"}
                </p>
              ) : null}
              <p className="mt-1 border-t border-bone/70 px-2.5 pt-1.5 text-[11px] text-ink-muted">
                ↑↓ to move · Enter or Tab to pick · Esc to close
              </p>
            </div>
          </div>
        ) : null}

        <div
          className="relative rounded-2xl border border-bone bg-surface p-2 shadow-[0_12px_30px_-24px_rgba(20,33,61,0.6)] transition-colors focus-within:border-navy/25"
        >
          <label htmlFor="composer" className="sr-only">
            Ask a question
          </label>
          <textarea
            id="composer"
            ref={inputRef}
            rows={1}
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              setDismissed(false);
              setActive(0);
            }}
            onKeyDown={handleKeyDown}
            aria-describedby="composer-hint"
            aria-invalid={tooLong || undefined}
            aria-keyshortcuts="/"
            aria-controls={open ? "composer-menu" : undefined}
            aria-autocomplete="list"
            placeholder={
              listening ? "Listening…" : disabledReason ? "Waiting for the CGSO-RAG API…" : "Ask about your documents, the pipeline or an answer…"
            }
            className="relative block w-full resize-none bg-transparent px-2 py-2 text-[15px] leading-relaxed text-navy outline-none placeholder:text-ink-muted"
          />

          <div className="relative flex items-center gap-1.5 pl-1 pt-1">
            <div className="min-w-0 flex-1">{toolbar}</div>

            {length > MAX_QUESTION * 0.8 ? (
              <span className={cn("shrink-0 font-mono text-[11px] tabular-nums", tooLong ? "text-danger" : "text-ink-muted")} aria-live="polite">
                {length}/{MAX_QUESTION}
              </span>
            ) : null}


            {canDictate ? (
              <button
                type="button"
                aria-label={listening ? "Stop dictation" : "Dictate"}
                aria-pressed={listening}
                onMouseDown={(event) => event.preventDefault()}
                onClick={toggleListen}
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors",
                  listening ? "bg-coral/12 text-coral-deep" : "text-navy/65 hover:bg-navy/[0.06] hover:text-navy",
                )}
              >
                {listening ? (
                  <span aria-hidden="true" className="flex h-3.5 items-end gap-[2px]">
                    {[0, 1, 2].map((bar) => (
                      <i key={bar} className="w-[3px] animate-pulse rounded-full bg-current" style={{ height: `${[60, 100, 75][bar]}%`, animationDelay: `${bar * 150}ms` }} />
                    ))}
                  </span>
                ) : (
                  <Mic aria-hidden="true" className="size-4" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              disabled={!armed}
              aria-label={running ? "Stop generating" : "Send message"}
              aria-keyshortcuts={running ? "Escape" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => {
                if (event.button === 0 && armed) setPressed(true);
              }}
              onPointerUp={() => setPressed(false)}
              onPointerCancel={() => setPressed(false)}
              onPointerLeave={() => setPressed(false)}
              onClick={() => {
                if (running) onStop();
                else if (canSend) onSubmit();
              }}
              style={{ transform: pressed ? "scale(0.96)" : undefined }}
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform] duration-150",
                running ? "bg-navy text-cream hover:bg-navy-soft" : canSend ? "bg-coral text-on-coral hover:bg-coral-deep" : "bg-navy/[0.06] text-navy/30",
              )}
            >
              <SendGlyph busy={running} />
            </button>
          </div>
        </div>

        <p id="composer-hint" className="mt-2 text-center text-[11px] text-ink-muted">
          {disabledReason ? (
            <span className="text-coral-deep">{disabledReason}</span>
          ) : tooLong ? (
            <span className="text-danger">Questions can be up to {MAX_QUESTION} characters.</span>
          ) : (
            <>
              Answers come from the {modeLabel} · Enter to send ·{" "}
              <kbd className="font-mono">/</kbd> templates · <kbd className="font-mono">?</kbd> for shortcuts
            </>
          )}
        </p>
      </div>
    </div>
  );
}
