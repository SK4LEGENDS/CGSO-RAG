"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from "motion/react";
import { AtSign, Check, FileText, HelpCircle, Mic, Slash, Sparkles } from "lucide-react";
import { apiBaseUrl } from "@/lib/chat/remote-engine";
import { readJson } from "@/lib/api";
import { cn } from "@/lib/cn";
import { DEFAULT_THRESHOLDS, type Thresholds } from "@/lib/chat/types";
import { useToast } from "@/components/ui/toast";

/*
 * The message box. Adapted from a "PromptBar" design to what CGSO-RAG can actually do:
 *   @   adds a library document to this chat's scope (the backend's `sources`)
 *   /   inserts a question template
 *   Care slider sets the gate thresholds (θ_high, θ_mid, θ_low) sent with each question;
 *        at the top setting the box sparkles
 *   mic dictates through the browser's speech recognition, where the browser offers it
 *   the send arrow morphs into a stop square while an answer streams
 * There is one Reader model, so there is no model picker.
 */

/** The backend rejects questions longer than this (QueryRequest.question max_length). */
export const MAX_QUESTION = 2000;

const LINE = 24;
const MAX_ROWS = 7;
const EDGE = 11;

/* --------------------------------------------------------------- care levels → thresholds */

/** Each level shifts all three thresholds together; higher means the gate accepts less readily. */
const CARE_LEVELS = [
  { label: "Quick", shift: -0.15 },
  { label: "Light", shift: -0.08 },
  { label: "Balanced", shift: 0 },
  { label: "Careful", shift: 0.07 },
  { label: "Strict", shift: 0.13 },
] as const;

const round2 = (value: number) => Math.round(value * 100) / 100;

function thresholdsFor(index: number): Thresholds {
  const shift = CARE_LEVELS[index].shift;
  return {
    high: round2(DEFAULT_THRESHOLDS.high + shift),
    mid: round2(DEFAULT_THRESHOLDS.mid + shift),
    low: round2(DEFAULT_THRESHOLDS.low + shift),
  };
}

/** The level whose thresholds match, or null when they were set by hand in the panel. */
function levelOf(thresholds: Thresholds): number | null {
  const found = CARE_LEVELS.findIndex((_, index) => {
    const preset = thresholdsFor(index);
    return preset.high === round2(thresholds.high) && preset.mid === round2(thresholds.mid) && preset.low === round2(thresholds.low);
  });
  return found >= 0 ? found : null;
}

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
  const match = /(^|\s)([@/])([\w.-]*)$/.exec(draft);
  if (!match) return null;
  return { kind: match[2] === "@" ? ("at" as const) : ("slash" as const), query: match[3].toLowerCase(), start: match.index + match[1].length };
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

interface LibraryDoc {
  source: string;
  chunks: number;
}

type MenuRow = { key: string; name: string; description?: string; selected?: boolean };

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
  thresholds,
  onThresholdsChange,
  scope,
  onMention,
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
  /** Gate thresholds sent with each question; the Care slider picks a preset. */
  thresholds?: Thresholds;
  onThresholdsChange?: (next: Thresholds) => void;
  /** Documents this chat is scoped to (for ticks in the @ menu). */
  scope?: string[];
  /** Add a library document to this chat's scope; enables the @ menu. */
  onMention?: (source: string) => void;
}) {
  const reduce = useReducedMotion();
  const toast = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLSpanElement>(null);
  const sparkRef = useRef<HTMLCanvasElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastOpen = useRef<string | null>(null);
  const typing = useRef({ energy: 0, strokes: 0 });
  const recognition = useRef<Recognition | null>(null);

  const [dismissed, setDismissed] = useState(false);
  const [careOpen, setCareOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [library, setLibrary] = useState<LibraryDoc[] | null>(null);
  const [canDictate, setCanDictate] = useState(false);
  const [listening, setListening] = useState(false);
  const [pressed, setPressed] = useState(false);

  const length = value.length;
  const tooLong = length > MAX_QUESTION;
  const canSend = value.trim().length > 0 && !tooLong && !disabledReason;
  const armed = running || canSend;

  const level = thresholds ? levelOf(thresholds) : null;
  const levelLabel = level === null ? "Custom" : CARE_LEVELS[level].label;
  const maxed = level === CARE_LEVELS.length - 1;

  const rawToken = dismissed ? null : parseToken(value);
  const token = rawToken?.kind === "at" && !onMention ? null : rawToken;
  const open: "at" | "slash" | "care" | null = token?.kind ?? (careOpen ? "care" : null);
  const query = token?.query ?? "";

  useEffect(() => setCanDictate(speechCtor() !== null), []);

  // Load the library the first time the @ menu opens.
  useEffect(() => {
    if (open !== "at" || library !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const body = await readJson<{ sources: LibraryDoc[] }>(await fetch(`${apiBaseUrl()}/sources`));
        if (!cancelled) setLibrary(body.sources);
      } catch {
        if (!cancelled) setLibrary([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, library]);

  const list: MenuRow[] = useMemo(() => {
    if (open === "at")
      return (library ?? [])
        .filter((doc) => doc.source.toLowerCase().includes(query))
        .map((doc) => ({ key: doc.source, name: doc.source, description: `${doc.chunks} chunks`, selected: scope?.includes(doc.source) }));
    if (open === "slash") return COMMANDS.filter((command) => command.name.slice(1).startsWith(query));
    return [];
  }, [open, query, library, scope]);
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
    if (!glow || !open || open === "care") return;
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

  // Close the Care popover on an outside click.
  useEffect(() => {
    if (!careOpen) return undefined;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setCareOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [careOpen]);

  useEffect(() => () => recognition.current?.stop(), []);

  // Sparks rise through the box at the Strict setting; typing stirs them up.
  useEffect(() => {
    const canvas = sparkRef.current;
    if (!maxed || reduce || !canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    const color = getComputedStyle(canvas).getPropertyValue("--color-coral").trim() || "#ff6f5e";
    typing.current.strokes = 0;
    let raf = 0;
    let last = performance.now();
    let width = 0;
    let height = 0;
    let due = 0;
    let speed = 1;
    let pulse = 0;
    let resizePending = false;
    const parts: { x: number; y: number; r: number; vy: number; sway: number; phase: number; life: number; span: number }[] = [];
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = (burst: boolean) =>
      parts.push({
        x: Math.random() * width,
        y: burst ? height * (0.2 + Math.random() * 0.8) : height + 3,
        r: 0.9 + Math.random() * 1.1,
        vy: -(7 + Math.random() * 9),
        sway: (Math.random() - 0.5) * 10,
        phase: Math.random() * Math.PI * 2,
        life: burst ? Math.random() * 1.2 : 0,
        span: 2.4 + Math.random() * 2.4,
      });
    const tick = (now: number) => {
      if (resizePending) {
        resizePending = false;
        resize();
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const typed = typing.current;
      typed.energy *= Math.exp(-dt / 0.8);
      pulse *= Math.exp(-dt / 0.16);
      if (typed.strokes > 0) {
        typed.strokes = 0;
        pulse = 1;
      }
      const energy = typed.energy;
      speed += (1 + energy * 6 - speed) * (1 - Math.exp(-dt / 0.15));
      due += dt;
      while (due > 0.14) {
        due -= 0.14;
        if (parts.length < 30) spawn(false);
      }
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 6 + energy * 10 + pulse * 6;
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const p = parts[i];
        p.life += dt;
        if (p.life > p.span) {
          parts.splice(i, 1);
          continue;
        }
        const k = p.life / p.span;
        const twinkle = 0.7 + 0.3 * Math.sin((now / 160) * (1 + energy) + p.phase);
        p.y += p.vy * dt * speed;
        if (p.y < -4) {
          p.y = height + 3;
          p.x = Math.random() * width;
        }
        const edge = Math.min(1, Math.max(0, p.y / 14), Math.max(0, (height - p.y) / 14));
        ctx.globalAlpha = Math.min(1, Math.sin(k * Math.PI) * (0.9 + energy * 0.25) * twinkle) * edge * 0.8;
        ctx.beginPath();
        ctx.arc(p.x + Math.sin((now / 900) * (1 + energy * 0.8) + p.phase) * p.sway, p.y, p.r * twinkle * (1 + energy * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    resize();
    for (let i = 0; i < 26; i += 1) spawn(true);
    const observer = new ResizeObserver(() => {
      resizePending = true;
    });
    observer.observe(canvas);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      ctx.clearRect(0, 0, width, height);
    };
  }, [maxed, reduce]);

  /* ---- care slider */

  const setCare = (index: number) => {
    const next = Math.max(0, Math.min(CARE_LEVELS.length - 1, index));
    if (next === level) return;
    onThresholdsChange?.(thresholdsFor(next));
  };
  const careIndex = level ?? 2;
  const stepAt = (index: number) => `calc(${EDGE}px + (100% - ${EDGE * 2}px) * ${index / (CARE_LEVELS.length - 1)})`;
  const careFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const k = (event.clientX - rect.left - EDGE) / Math.max(1, rect.width - 2 * EDGE);
    setCare(Math.round(k * (CARE_LEVELS.length - 1)));
  };
  const onCareKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (step) {
      event.preventDefault();
      setCare(careIndex + step);
    } else if (event.key === "Home") {
      event.preventDefault();
      setCare(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setCare(CARE_LEVELS.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setCareOpen(false);
      focusInput();
    }
  };

  /* ---- menus */

  const pick = (row: MenuRow) => {
    const head = token ? value.slice(0, token.start) : value;
    if (open === "at") {
      onMention?.(row.key);
      onChange(head);
    } else {
      const command = COMMANDS.find((item) => item.key === row.key);
      onChange(`${head}${command?.text ?? ""}`);
    }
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
    if ((open === "at" || open === "slash") && list.length) {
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
      setCareOpen(false);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!running && canSend) onSubmit();
    }
  };

  const menuLabel = open === "at" ? "Add a document to this chat" : open === "slash" ? "Question templates" : "Care";

  return (
    <div className="border-t border-bone/80 bg-cream/80 px-4 pb-3 pt-3 backdrop-blur sm:px-6">
      <div ref={rootRef} className="relative mx-auto max-w-3xl">
        {open ? (
          <div
            role={open === "care" ? "dialog" : "listbox"}
            aria-label={menuLabel}
            id="composer-menu"
            className="animate-pop-in absolute bottom-full left-0 z-30 mb-2 w-full max-w-sm overflow-hidden rounded-2xl border border-bone bg-surface p-1.5 shadow-[var(--shadow-lift)]"
          >
            {open === "care" ? (
              <div className="p-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-navy">Care</span>
                  <span className="rounded-full bg-coral/12 px-2 py-0.5 text-[11px] font-semibold text-coral-deep">{levelLabel}</span>
                  <span
                    className="ml-auto text-ink-muted"
                    title="Raises or lowers all three gate thresholds. Higher: the gate accepts less readily and verifies, re-retrieves or regenerates more, so answers take longer."
                  >
                    <HelpCircle aria-hidden="true" className="size-3.5" />
                  </span>
                </div>
                <div className="mt-3 flex justify-between text-[11px] text-ink-muted">
                  <span>Faster</span>
                  <span>More careful</span>
                </div>
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Care"
                  aria-valuemin={0}
                  aria-valuemax={CARE_LEVELS.length - 1}
                  aria-valuenow={careIndex}
                  aria-valuetext={levelLabel}
                  className="relative mt-1.5 h-[22px] cursor-pointer touch-none rounded-full bg-navy/[0.07] outline-none focus-visible:ring-2 focus-visible:ring-coral/50"
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    try {
                      event.currentTarget.setPointerCapture(event.pointerId);
                    } catch {
                      /* pointer capture is optional */
                    }
                    event.currentTarget.focus({ preventScroll: true });
                    careFromPointer(event);
                  }}
                  onPointerMove={(event) => {
                    if (event.buttons & 1) careFromPointer(event);
                  }}
                  onKeyDown={onCareKey}
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 rounded-full bg-coral/25 transition-[width] duration-200"
                    style={{ width: careIndex === CARE_LEVELS.length - 1 ? "100%" : `calc(${stepAt(careIndex)} + 7px)` }}
                  />
                  {CARE_LEVELS.map((item, index) => (
                    <i
                      key={item.label}
                      aria-hidden="true"
                      className="absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-navy/30"
                      style={{ left: stepAt(index) }}
                    />
                  ))}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-coral shadow transition-[left] duration-200",
                      level === null && "bg-navy/40",
                    )}
                    style={{ left: stepAt(careIndex) }}
                  />
                </div>
                <p className="mt-2.5 text-[11px] text-ink-muted">
                  Gate thresholds high / mid / low:{" "}
                  <span className="font-mono">
                    {thresholds ? `${thresholds.high.toFixed(2)} / ${thresholds.mid.toFixed(2)} / ${thresholds.low.toFixed(2)}` : "—"}
                  </span>
                  {level === null ? " · set in the panel" : ""}
                </p>
              </div>
            ) : (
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
                    {open === "at" ? (
                      <FileText aria-hidden="true" className="size-4 shrink-0 text-navy/55" />
                    ) : (
                      <Slash aria-hidden="true" className="size-3.5 shrink-0 text-coral" />
                    )}
                    <span className="min-w-0 truncate text-sm font-medium text-navy">{open === "slash" ? row.name.slice(1) : row.name}</span>
                    {row.description ? <span className="ml-auto shrink-0 text-xs text-ink-muted">{row.description}</span> : null}
                    {open === "at" ? (
                      <Check aria-hidden="true" className={cn("size-3.5 shrink-0 text-accept", row.selected ? "opacity-100" : "opacity-0")} />
                    ) : null}
                  </button>
                ))}
                {list.length === 0 ? (
                  <p className="px-2.5 py-2 text-sm text-ink-muted">
                    {open === "at" && library === null ? "Loading the library…" : query ? `No matches for “${query}”` : "Nothing to show"}
                  </p>
                ) : null}
                <p className="mt-1 border-t border-bone/70 px-2.5 pt-1.5 text-[11px] text-ink-muted">
                  ↑↓ to move · Enter or Tab to pick · Esc to close
                </p>
              </div>
            )}
          </div>
        ) : null}

        <div
          className={cn(
            "relative overflow-hidden rounded-2xl border bg-surface p-2 shadow-[0_12px_30px_-24px_rgba(20,33,61,0.6)] transition-colors focus-within:border-navy/25",
            maxed ? "border-coral/45" : "border-bone",
          )}
        >
          <canvas ref={sparkRef} aria-hidden="true" className={cn("pointer-events-none absolute inset-0 size-full", !maxed && "hidden")} />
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
              typing.current.energy = Math.min(1.6, typing.current.energy + 0.22);
              typing.current.strokes = Math.min(4, typing.current.strokes + 1);
              setDismissed(false);
              setCareOpen(false);
              setActive(0);
            }}
            onKeyDown={handleKeyDown}
            aria-describedby="composer-hint"
            aria-invalid={tooLong || undefined}
            aria-keyshortcuts="/"
            aria-controls={open && open !== "care" ? "composer-menu" : undefined}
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

            {thresholds && onThresholdsChange ? (
              <button
                type="button"
                aria-label={`Care: ${levelLabel}`}
                aria-expanded={careOpen}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setDismissed(true);
                  setCareOpen((value) => !value);
                }}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors",
                  careOpen || maxed ? "bg-coral/12 text-coral-deep" : "text-navy/65 hover:bg-navy/[0.06] hover:text-navy",
                )}
              >
                <Sparkles aria-hidden="true" className="size-3.5" />
                <span className="hidden sm:inline">{levelLabel}</span>
              </button>
            ) : null}

            {onMention ? (
              <button
                type="button"
                aria-label="Mention a document"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setCareOpen(false);
                  setDismissed(false);
                  onChange(value && !/\s$/.test(value) ? `${value} @` : `${value}@`);
                  focusInput();
                }}
                className="hidden size-8 shrink-0 items-center justify-center rounded-lg text-navy/65 transition-colors hover:bg-navy/[0.06] hover:text-navy sm:flex"
              >
                <AtSign aria-hidden="true" className="size-4" />
              </button>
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
              {onMention ? (
                <>
                  <kbd className="font-mono">@</kbd> documents ·{" "}
                </>
              ) : null}
              <kbd className="font-mono">/</kbd> templates · <kbd className="font-mono">?</kbd> for shortcuts
            </>
          )}
        </p>
      </div>
    </div>
  );
}
