"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How far from the bottom still counts as "at the bottom", in pixels. */
const NEAR_BOTTOM = 80;

/**
 * Chat-thread scrolling:
 * - While the reader is at the bottom, the view follows new text as it streams in.
 * - Any upward scroll (wheel, touch, keys, scrollbar) stops the following at once.
 * - Scrolling back down to the bottom turns following on again.
 * - `showJump` is true when the reader is away from the bottom, for a "Jump to latest" button.
 *
 * The caller pins a freshly sent question to the top by giving its turn a min-height of one
 * viewport, so "the bottom" is exactly the position where the question sits at the top.
 */
export function useChatScroll() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);
  const [showJump, setShowJump] = useState(false);

  const distanceFromBottom = useCallback(() => {
    const element = scrollRef.current;
    return element ? element.scrollHeight - element.scrollTop - element.clientHeight : 0;
  }, []);

  const scrollToBottom = useCallback((smooth = false) => {
    const element = scrollRef.current;
    if (!element) return;
    following.current = true;
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const onScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = distanceFromBottom();
    const movingDown = element.scrollTop > lastTop.current;
    lastTop.current = element.scrollTop;
    if (distance > NEAR_BOTTOM) following.current = false;
    else if (movingDown || distance < 2) following.current = true;
    setShowJump(distance > NEAR_BOTTOM);
  }, [distanceFromBottom]);

  useEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;

    // Stop following the moment the reader shows any intent to scroll up.
    const stop = () => {
      following.current = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) stop();
    };
    const onKey = (event: KeyboardEvent) => {
      if (["ArrowUp", "PageUp", "Home"].includes(event.key)) stop();
    };
    element.addEventListener("wheel", onWheel, { passive: true });
    element.addEventListener("touchmove", stop, { passive: true });
    element.addEventListener("keydown", onKey);

    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
      setShowJump(distanceFromBottom() > NEAR_BOTTOM);
    });
    observer.observe(content);

    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchmove", stop);
      element.removeEventListener("keydown", onKey);
      observer.disconnect();
    };
  }, [distanceFromBottom]);

  return { scrollRef, contentRef, onScroll, showJump, scrollToBottom };
}
