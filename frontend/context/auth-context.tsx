"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser } from "@/lib/types";
import { getAuthClient } from "@/lib/auth";
import type { SignInInput, SignUpInput } from "@/lib/auth/client";

type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  user: AuthUser | null;
  status: AuthStatus;
  signIn: (input: SignInInput) => Promise<AuthUser>;
  signUp: (input: SignUpInput) => Promise<AuthUser>;
  signInAsDemo: () => Promise<AuthUser>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  useEffect(() => {
    let cancelled = false;

    getAuthClient()
      .getSession()
      .then((session) => {
        if (cancelled) return;
        setUser(session);
        setStatus(session ? "authenticated" : "anonymous");
      })
      .catch(() => {
        if (!cancelled) setStatus("anonymous");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(async (input: SignInInput) => {
    const nextUser = await getAuthClient().signIn(input);
    setUser(nextUser);
    setStatus("authenticated");
    return nextUser;
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    const nextUser = await getAuthClient().signUp(input);
    setUser(nextUser);
    setStatus("authenticated");
    return nextUser;
  }, []);

  const signInAsDemo = useCallback(async () => {
    const nextUser = await getAuthClient().signInAsDemo();
    setUser(nextUser);
    setStatus("authenticated");
    return nextUser;
  }, []);

  const signOut = useCallback(async () => {
    await getAuthClient().signOut();
    setUser(null);
    setStatus("anonymous");
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    await getAuthClient().requestPasswordReset(email);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      signIn,
      signUp,
      signInAsDemo,
      signOut,
      requestPasswordReset,
    }),
    [user, status, signIn, signUp, signInAsDemo, signOut, requestPasswordReset],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside an AuthProvider");
  return context;
}
