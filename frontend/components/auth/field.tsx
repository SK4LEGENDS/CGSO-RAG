"use client";

import { useId, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { Check, Eye, EyeOff, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";

export interface FieldProps extends ComponentPropsWithRef<"input"> {
  label: string;
  error?: string;
  hint?: ReactNode;
}

export function Field({ label, error, hint, id, className, ...props }: FieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-xs font-medium text-navy/80">
        {label}
      </label>
      <Input
        id={fieldId}
        invalid={Boolean(error)}
        aria-describedby={cn(error && errorId, hint && hintId) || undefined}
        className={className}
        {...props}
      />
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 text-xs text-danger">
          <X aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface PasswordFieldProps extends Omit<FieldProps, "type"> {}

export function PasswordField({
  label,
  error,
  hint,
  id,
  className,
  ...props
}: PasswordFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const errorId = `${fieldId}-error`;
  const [visible, setVisible] = useState(false);

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-xs font-medium text-navy/80">
        {label}
      </label>
      <div className="relative">
        <Input
          id={fieldId}
          type={visible ? "text" : "password"}
          // Lets the sign-in mascot tell the password field apart even while it is shown as text.
          data-secret=""
          invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={cn("pr-11", className)}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-1 top-1 flex size-9 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-navy/[0.05] hover:text-navy"
        >
          {visible ? (
            <EyeOff aria-hidden="true" className="size-4" />
          ) : (
            <Eye aria-hidden="true" className="size-4" />
          )}
        </button>
      </div>
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 text-xs text-danger">
          <X aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function PasswordRules({
  value,
  rules,
}: {
  value: string;
  rules: readonly { label: string; test: (value: string) => boolean }[];
}) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
      {rules.map((rule) => {
        const passed = rule.test(value);
        return (
          <li
            key={rule.label}
            className={cn(
              "flex items-center gap-1 text-[11px]",
              passed ? "text-accept" : "text-ink-muted",
            )}
          >
            <Check
              aria-hidden="true"
              className={cn("size-3", passed ? "opacity-100" : "opacity-30")}
            />
            {rule.label}
          </li>
        );
      })}
    </ul>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-danger/25 bg-danger/[0.06] px-3.5 py-2.5 text-xs leading-relaxed text-danger"
    >
      {children}
    </p>
  );
}
