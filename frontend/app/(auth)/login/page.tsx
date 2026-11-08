"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { AuthError } from "@/lib/auth/client";
import { safeNext } from "@/lib/redirect";
import { signInSchema, type SignInValues } from "@/lib/validation";
import { Field, FormError, PasswordField } from "@/components/auth/field";
import { Button } from "@/components/ui/button";

function LoginForm() {
  const { status, signIn, signInAsDemo } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));

  const [formError, setFormError] = useState<string | null>(null);
  const [demoPending, setDemoPending] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "", remember: true },
    mode: "onBlur",
  });

  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, next, router]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await signIn({
        email: values.email.trim(),
        password: values.password,
        remember: values.remember,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        setFormError(error.message);
        if (error.field === "email") setError("email", { message: error.message });
        if (error.field === "password") setError("password", { message: error.message });
      } else {
        setFormError("Something went wrong. Please try again.");
      }
    }
  });

  const onDemo = async () => {
    setFormError(null);
    setDemoPending(true);
    try {
      await signInAsDemo();
    } catch {
      setFormError("Demo sign-in failed. Please try again.");
    } finally {
      setDemoPending(false);
    }
  };

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">Welcome back</h1>
      <p className="mt-2 text-sm text-navy/60">
        Sign in to open your workspace and review gate decisions.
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

        <div>
          <PasswordField
            label="Password"
            autoComplete="current-password"
            placeholder="Your password"
            error={errors.password?.message}
            {...register("password")}
          />
          <div className="mt-2 flex justify-end">
            <Link
              href="/forgot-password"
              className="text-[11px] font-medium text-navy/60 underline-offset-4 transition-colors hover:text-coral-deep hover:underline"
            >
              Forgot password?
            </Link>
          </div>
        </div>

        <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-navy/70">
          <input
            type="checkbox"
            className="size-3.5 rounded border-bone accent-coral"
            {...register("remember")}
          />
          Keep me signed in
        </label>

        {formError ? <FormError>{formError}</FormError> : null}

        <Button type="submit" className="w-full" loading={isSubmitting} disabled={status === "loading"}>
          Sign in
          {!isSubmitting ? <ArrowRight aria-hidden="true" className="size-4" /> : null}
        </Button>
      </form>

      <div className="my-6 flex items-center gap-3">
        <span className="h-px flex-1 bg-bone" />
        <span className="text-[10px] uppercase tracking-[0.14em] text-ink-muted">or</span>
        <span className="h-px flex-1 bg-bone" />
      </div>

      <Button variant="outline" className="w-full" onClick={onDemo} loading={demoPending}>
        Continue with the demo account
      </Button>
      <p className="mt-2 text-center font-mono text-[10px] text-ink-muted/80">
        demo@cgsorag.dev · demo1234
      </p>

      <p className="mt-8 text-center text-xs text-navy/60">
        No account yet?{" "}
        <Link href="/signup" className="font-medium text-coral-deep underline-offset-4 hover:underline">
          Create one
        </Link>
      </p>
    </div>
  );
}

function LoginFallback() {
  return (
    <div className="space-y-4">
      <div className="h-9 w-40 animate-pulse rounded-lg bg-navy/[0.06]" />
      <div className="h-4 w-64 animate-pulse rounded bg-navy/[0.05]" />
      <div className="mt-8 space-y-4">
        <div className="h-16 animate-pulse rounded-xl bg-navy/[0.05]" />
        <div className="h-16 animate-pulse rounded-xl bg-navy/[0.05]" />
        <div className="h-11 animate-pulse rounded-full bg-navy/[0.06]" />
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginForm />
    </Suspense>
  );
}
