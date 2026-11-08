"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, MailCheck } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { forgotPasswordSchema, type ForgotPasswordValues } from "@/lib/validation";
import { Field } from "@/components/auth/field";
import { Button } from "@/components/ui/button";

export default function ForgotPasswordPage() {
  const { requestPasswordReset } = useAuth();
  const [sent, setSent] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
    mode: "onBlur",
  });

  const onSubmit = handleSubmit(async (values) => {
    await requestPasswordReset(values.email.trim());
    setSent(true);
  });

  if (sent) {
    return (
      <div>
        <span className="inline-flex size-11 items-center justify-center rounded-full bg-accept/12 text-accept">
          <MailCheck aria-hidden="true" className="size-5" />
        </span>
        <h1 className="mt-5 font-display text-3xl font-semibold tracking-tight text-navy">
          Check your inbox
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-navy/60">
          If an account exists for that address, a reset link is on its way. This demo does not send
          email — the message is shown for flow purposes only.
        </p>
        <Link
          href="/login"
          className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-full border border-navy/20 px-5 py-3 text-sm font-medium text-navy transition-colors hover:border-navy/40 hover:bg-navy/[0.04]"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">
        Reset your password
      </h1>
      <p className="mt-2 text-sm text-navy/60">
        Enter the email you signed up with and we&apos;ll send a reset link.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-4">
        <Field
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register("email")}
        />
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Send reset link
        </Button>
      </form>

      <p className="mt-8 text-center text-xs text-navy/60">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 font-medium text-navy/70 underline-offset-4 hover:text-coral-deep hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
