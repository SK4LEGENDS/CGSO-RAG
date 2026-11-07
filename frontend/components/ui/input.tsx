import type { ComponentPropsWithRef } from "react";
import { cn } from "@/lib/cn";

export interface InputProps extends ComponentPropsWithRef<"input"> {
  invalid?: boolean;
}

export function Input({ className, invalid, ...props }: InputProps) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={cn(
        "h-11 w-full rounded-xl border border-bone bg-surface px-3.5 text-sm text-navy shadow-[inset_0_1px_0_rgba(20,33,61,0.03)] transition-colors placeholder:text-ink-muted/60",
        "hover:border-navy/25 focus-visible:border-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral/25",
        invalid && "border-danger/60 focus-visible:border-danger focus-visible:ring-danger/20",
        className,
      )}
      {...props}
    />
  );
}

export interface TextareaProps extends ComponentPropsWithRef<"textarea"> {
  invalid?: boolean;
}

export function Textarea({ className, invalid, ...props }: TextareaProps) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={cn(
        "w-full resize-none rounded-xl border border-bone bg-surface px-3.5 py-3 text-sm leading-relaxed text-navy transition-colors placeholder:text-ink-muted/60",
        "hover:border-navy/25 focus-visible:border-coral focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-coral/25",
        invalid && "border-danger/60 focus-visible:border-danger focus-visible:ring-danger/20",
        className,
      )}
      {...props}
    />
  );
}
