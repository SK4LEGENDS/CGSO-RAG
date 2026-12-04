"use client";

import { Sheet } from "@/components/ui/sheet";

export const SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["Ctrl", "K"], action: "Search conversations and run commands" },
  { keys: ["Ctrl", "Shift", "O"], action: "New chat" },
  { keys: ["/"], action: "Jump to the message box" },
  { keys: ["Enter"], action: "Send" },
  { keys: ["Shift", "Enter"], action: "New line" },
  { keys: ["Esc"], action: "Stop the answer, or close a panel" },
  { keys: ["Ctrl", "."], action: "Show or hide the evidence panel" },
  { keys: ["?"], action: "Show this list" },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} label="Keyboard shortcuts" title="Keyboard shortcuts" side="center">
      <dl className="scroll-region divide-y divide-bone/70 px-5 py-2">
        {SHORTCUTS.map((shortcut) => (
          <div key={shortcut.action} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-sm text-navy/80">{shortcut.action}</dt>
            <dd className="flex shrink-0 items-center gap-1">
              {shortcut.keys.map((key) => (
                <kbd
                  key={key}
                  className="min-w-7 rounded-md border border-bone bg-cream px-1.5 py-0.5 text-center font-mono text-[11px] text-navy shadow-[0_1px_0_var(--color-bone)]"
                >
                  {key}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-bone/70 px-5 py-3 text-xs text-ink-muted">On a Mac, use ⌘ in place of Ctrl.</p>
    </Sheet>
  );
}
