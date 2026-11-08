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
import {
  PASSWORD_RULES,
  passwordStrength,
  signUpSchema,
  type SignUpValues,
} from "@/lib/validation";
import { Field, FormError, PasswordField, PasswordRules } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const STRENGTH_COLORS = ["bg-danger", "bg-verify", "bg-accept"];

function SignUpForm() {
  const { status, signUp } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));

  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
    mode: "onBlur",
  });

  const password = watch("password") ?? "";
  const strength = passwordStrength(password);

  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, next, router]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await signUp({
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.field === "email") {
          setError("email", { message: error.message });
        } else {
          setFormError(error.message);
        }
      } else {
        setFormError("Something went wrong. Please try again.");
      }
    }
  });

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">
        Create your account
      </h1>
      <p className="mt-2 text-sm text-navy/60">
        Free while the system is in research preview. No card required.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-4">
        <Field
          label="Name"
          autoComplete="name"
          placeholder="Ada Lovelace"
          error={errors.name?.message}
          {...register("name")}
        />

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
            autoComplete="new-password"
            placeholder="At least 8 characters"
            error={errors.password?.message}
            {...register("password")}
          />
          <PasswordRules value={password} rules={PASSWORD_RULES} />
          <div className="mt-2 flex items-center gap-2">
            <div className="flex flex-1 gap-1" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <span
                  key={index}
                  className={cn(
                    "h-1 flex-1 rounded-full transition-colors",
                    index < strength.score ? STRENGTH_COLORS[strength.score - 1] : "bg-navy/10",
                  )}
                />
              ))}
            </div>
            <span className="w-14 text-right text-[10px] uppercase tracking-wide text-ink-muted">
              {strength.label}
            </span>
          </div>
        </div>

        <PasswordField
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Repeat your password"
          error={errors.confirmPassword?.message}
          {...register("confirmPassword")}
        />

        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-navy/70">
            <input
              type="checkbox"
              className="mt-0.5 size-3.5 rounded border-bone accent-coral"
              {...register("acceptTerms")}
            />
            <span>
              I agree to the{" "}
              <Link href="/legal/terms" className="text-coral-deep underline underline-offset-2">
                terms
              </Link>{" "}
              and{" "}
              <Link href="/legal/privacy" className="text-coral-deep underline underline-offset-2">
                privacy notice
              </Link>
              .
            </span>
          </label>
          {errors.acceptTerms?.message ? (
            <p className="mt-1.5 text-xs text-danger">{errors.acceptTerms.message}</p>
          ) : null}
        </div>

        {formError ? <FormError>{formError}</FormError> : null}

        <Button type="submit" className="w-full" loading={isSubmitting}>
          Create account
          {!isSubmitting ? <ArrowRight aria-hidden="true" className="size-4" /> : null}
        </Button>
      </form>

      <p className="mt-6 text-center text-xs text-navy/60">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-coral-deep underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

function SignUpFallback() {
  return (
    <div className="space-y-4">
      <div className="h-9 w-56 animate-pulse rounded-lg bg-navy/[0.06]" />
      <div className="h-4 w-64 animate-pulse rounded bg-navy/[0.05]" />
      <div className="mt-8 space-y-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-16 animate-pulse rounded-xl bg-navy/[0.05]" />
        ))}
      </div>
    </div>
  );
}

export default function SignUpPage() {
  return (
    <Suspense fallback={<SignUpFallback />}>
      <SignUpForm />
    </Suspense>
  );
}
