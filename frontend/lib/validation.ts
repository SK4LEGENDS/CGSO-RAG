import { z } from "zod";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const signUpSchema = z
  .object({
    name: z
      .string()
      .min(2, "Enter your name (at least 2 characters).")
      .max(60, "Keep your name under 60 characters."),
    email: z.string().regex(EMAIL, "Enter a valid email address."),
    password: z
      .string()
      .min(8, "Use at least 8 characters.")
      .regex(/[A-Za-z]/, "Include at least one letter.")
      .regex(/[0-9]/, "Include at least one number."),
    confirmPassword: z.string(),
    acceptTerms: z.boolean().refine((value) => value, {
      message: "Accept the terms to create an account.",
    }),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export const signInSchema = z.object({
  email: z.string().regex(EMAIL, "Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  remember: z.boolean(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().regex(EMAIL, "Enter a valid email address."),
});

export type SignUpValues = z.infer<typeof signUpSchema>;
export type SignInValues = z.infer<typeof signInSchema>;
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>;

/** Rules shown under the password field; kept in sync with the schema above. */
export const PASSWORD_RULES = [
  { label: "8 characters minimum", test: (value: string) => value.length >= 8 },
  { label: "One letter", test: (value: string) => /[A-Za-z]/.test(value) },
  { label: "One number", test: (value: string) => /[0-9]/.test(value) },
] as const;

export function passwordStrength(value: string): { score: number; label: string } {
  const passed = PASSWORD_RULES.filter((rule) => rule.test(value)).length;
  if (value.length === 0) return { score: 0, label: "Empty" };
  if (passed <= 1) return { score: 1, label: "Weak" };
  if (passed === 2) return { score: 2, label: "Fair" };
  return { score: 3, label: "Strong" };
}
