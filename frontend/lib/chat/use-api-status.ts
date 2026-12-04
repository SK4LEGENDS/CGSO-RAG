"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiBaseUrl, isRemoteEnabled } from "@/lib/chat/remote-engine";

export type ApiState = "mock" | "checking" | "online" | "warming" | "failed" | "offline";

export interface ApiStatus {
  state: ApiState;
  /** The model name from /health, or the failure reason. */
  detail?: string;
  recheck: () => void;
}

const HEALTHY_POLL_MS = 30_000;
const UNHEALTHY_POLL_MS = 5_000;

/**
 * Polls the backend's /health. Polls quickly while the API is down or the model is still
 * loading, and slowly once it is ready. Returns "mock" when no backend is configured.
 */
export function useApiStatus(): ApiStatus {
  const remote = isRemoteEnabled();
  const [state, setState] = useState<ApiState>(remote ? "checking" : "mock");
  const [detail, setDetail] = useState<string | undefined>();
  const timer = useRef<number | undefined>(undefined);

  const check = useCallback(async () => {
    if (!remote) return;
    window.clearTimeout(timer.current);
    let next: ApiState = "offline";
    try {
      const response = await fetch(`${apiBaseUrl()}/health`, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { llm?: string; warmUp?: string };
      const warm = body.warmUp ?? "idle";
      if (warm === "loading") next = "warming";
      else if (warm.startsWith("failed")) {
        next = "failed";
        setDetail(warm.replace(/^failed:\s*/, ""));
      } else {
        next = "online";
        setDetail(body.llm);
      }
    } catch {
      next = "offline";
    }
    setState(next);
    timer.current = window.setTimeout(
      () => void check(),
      next === "online" ? HEALTHY_POLL_MS : UNHEALTHY_POLL_MS,
    );
  }, [remote]);

  useEffect(() => {
    void check();
    return () => window.clearTimeout(timer.current);
  }, [check]);

  return { state, detail, recheck: () => void check() };
}
