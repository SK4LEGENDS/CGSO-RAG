import type { AuthUser } from "@/lib/types";

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
}

export interface SignInInput {
  email: string;
  password: string;
  remember?: boolean;
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly field?: "name" | "email" | "password" | "form",
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface AuthClient {
  signUp(input: SignUpInput): Promise<AuthUser>;
  signIn(input: SignInInput): Promise<AuthUser>;
  signOut(): Promise<void>;
  getSession(): Promise<AuthUser | null>;
  requestPasswordReset(email: string): Promise<void>;
  signInAsDemo(): Promise<AuthUser>;
}
