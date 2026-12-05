"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/cn";

/*
 * The sign-in avatar (Strobi, from @bible-strong/avatar-react) and the space scene behind it.
 * It watches the auth form through document events, so the forms need no wiring:
 *
 *   idle      head follows the pointer                    state "idle"
 *   watch     typing in a text or email field             state "reading", looking at the text
 *   hide      typing a password                           state "shy", looking away
 *   peek      password shown as text                      state "suspicious", squinting
 *   thinking  form submitted, waiting                     state "thinking"
 *   sad       the form came back with an error           state "sad"
 *   happy     submitted with no errors                    state "celebrate"
 *
 * Decorative (aria-hidden): the forms already announce their own errors.
 */

// The avatar package reads `window` while rendering, so it is never rendered on the server.
const Strobi = dynamic(() => import("@/components/auth/strobi").then((module) => module.Strobi), {
  ssr: false,
  loading: () => null,
});

type Mood = "idle" | "watch" | "hide" | "peek" | "thinking" | "sad" | "happy";

const LINES: Record<Mood, string> = {
  idle: "Hi, I'm Strobi. Sign in and I'll keep score.",
  watch: "Ooh, who's this?",
  hide: "Not looking! Promise.",
  peek: "…okay, one tiny peek.",
  thinking: "Checking with the gate…",
  sad: "Hmm, that didn't match. Try again?",
  happy: "Welcome aboard!",
};

const AVATAR: Record<Mood, { state: string; face?: string }> = {
  idle: { state: "idle" },
  watch: { state: "reading" },
  hide: { state: "shy", face: "sleepy" },
  peek: { state: "suspicious", face: "squinted" },
  thinking: { state: "thinking" },
  sad: { state: "sad" },
  happy: { state: "celebrate" },
};

function isTextInput(node: Element | null): node is HTMLInputElement {
  return node instanceof HTMLInputElement && !["checkbox", "radio", "submit", "button", "hidden"].includes(node.type);
}

/** Watches the auth form; returns the mood and, while typing, how far along the text is (0..1). */
function useAuthMood() {
  const [mood, setMood] = useState<Mood>("idle");
  const [progress, setProgress] = useState(0);
  const transient = useRef<number | undefined>(undefined);
  const holding = useRef(false); // a thinking/sad/happy reaction is playing

  useEffect(() => {
    const evaluate = () => {
      if (holding.current) return;
      const active = document.activeElement;
      const secret = document.querySelector<HTMLInputElement>("input[data-secret]");

      if (active instanceof HTMLInputElement && active.hasAttribute("data-secret")) {
        setMood(active.type === "text" ? "peek" : "hide");
        return;
      }
      // The show/hide-password button sits next to the field.
      if (secret && active instanceof HTMLButtonElement && active.hasAttribute("aria-pressed") && active.parentElement?.contains(secret)) {
        setMood(secret.type === "text" ? "peek" : "hide");
        return;
      }
      if (isTextInput(active)) {
        setMood("watch");
        setProgress(Math.min(1, (active.selectionStart ?? active.value.length) / 28));
        return;
      }
      setMood("idle");
    };
    const schedule = () => requestAnimationFrame(evaluate);

    const react = (next: Mood, ms: number) => {
      holding.current = true;
      setMood(next);
      window.clearTimeout(transient.current);
      transient.current = window.setTimeout(() => {
        holding.current = false;
        evaluate();
      }, ms);
    };

    const onSubmit = () => {
      react("thinking", 700);
      // After the form validates (and the auth call returns), look for errors.
      window.setTimeout(() => {
        const failed = document.querySelector('form [aria-invalid="true"], form [role="alert"]');
        react(failed ? "sad" : "happy", failed ? 2400 : 2800);
      }, 650);
    };

    const events = ["focusin", "focusout", "input", "keyup", "click"] as const;
    events.forEach((name) => document.addEventListener(name, schedule));
    document.addEventListener("submit", onSubmit, true);
    return () => {
      events.forEach((name) => document.removeEventListener(name, schedule));
      document.removeEventListener("submit", onSubmit, true);
      window.clearTimeout(transient.current);
    };
  }, []);

  return { mood, progress };
}

/**
 * Strobi with a speech bubble. `formSide` says where the form is relative to the avatar, so it
 * looks the right way while you type: to the right on desktop, below it on phones.
 */
export function AuthAvatar({
  className,
  compact = false,
  formSide = "right",
}: {
  className?: string;
  compact?: boolean;
  formSide?: "right" | "below";
}) {
  const { mood, progress } = useAuthMood();
  const looking = mood === "watch" || mood === "peek";

  // lookAt: x to the right, y up, each -1..1. While typing, the gaze travels along the text.
  const lookAt = useMemo<[number, number] | null>(() => {
    if (!looking) return null;
    const along = Math.round((progress * 1.2 - 0.6) * 10) / 10;
    return formSide === "right" ? [Math.min(1, 0.45 + along * 0.6), -0.25] : [along, -0.7];
  }, [looking, progress, formSide]);

  const { state, face } = AVATAR[mood];

  return (
    <div className={cn("relative", className)} aria-hidden="true">
      <div className="absolute -top-2 left-1/2 z-10 -translate-x-1/2 -translate-y-full">
        <p
          key={mood}
          className={cn(
            "animate-pop-in w-max rounded-2xl rounded-bl-md border border-cream/15 bg-cream/95 text-center font-medium leading-snug text-[#14213d] shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)]",
            compact ? "max-w-[15rem] px-3 py-1.5 text-xs" : "max-w-[17rem] px-3.5 py-2 text-[13px]",
          )}
        >
          {LINES[mood]}
        </p>
      </div>
      <Strobi state={state} face={face} lookAt={lookAt} followPointer={mood === "idle"} size="100%" ariaLabel="Strobi" />
    </div>
  );
}

/** Deterministic pseudo-random numbers, so the starfield renders the same on server and client. */
function seeded(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Twinkling stars, two soft nebulae and the occasional shooting star. */
export function Starfield({ count = 90, className }: { count?: number; className?: string }) {
  const stars = useMemo(() => {
    const random = seeded(2006);
    return Array.from({ length: count }, () => ({
      left: random() * 100,
      top: random() * 100,
      size: random() < 0.85 ? 1 + random() : 2 + random() * 1.2,
      opacity: 0.35 + random() * 0.6,
      delay: random() * 6,
      duration: 2.5 + random() * 4,
    }));
  }, [count]);

  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      <div className="absolute inset-0 bg-[radial-gradient(80%_60%_at_20%_15%,#1d2b52_0%,transparent_60%),radial-gradient(70%_60%_at_85%_90%,#2a1736_0%,transparent_60%),linear-gradient(180deg,#070c18_0%,#0b1322_100%)]" />
      <div className="absolute -left-20 top-1/4 size-[22rem] rounded-full bg-coral/15 blur-[110px]" />
      <div className="absolute -right-16 bottom-10 size-[18rem] rounded-full bg-[#6b5bff]/15 blur-[100px]" />
      {stars.map((star, index) => (
        <span
          key={index}
          className="star absolute rounded-full bg-cream"
          style={{
            left: `${star.left}%`,
            top: `${star.top}%`,
            width: star.size,
            height: star.size,
            opacity: star.opacity,
            animationDelay: `${star.delay}s`,
            animationDuration: `${star.duration}s`,
          }}
        />
      ))}
      <span className="shooting-star absolute left-[70%] top-[12%] h-px w-24 bg-gradient-to-r from-cream to-transparent" />
    </div>
  );
}
