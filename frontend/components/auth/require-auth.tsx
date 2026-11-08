"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/auth-context";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status !== "anonymous") return;
    const next = encodeURIComponent(pathname || "/chat");
    router.replace(`/login?next=${next}`);
  }, [status, pathname, router]);

  if (status === "authenticated") return <>{children}</>;

  return (
    <div className="flex min-h-dvh items-center justify-center bg-cream">
      <div className="flex flex-col items-center gap-3">
        <span
          aria-hidden="true"
          className="size-6 animate-spin rounded-full border-2 border-navy/20 border-t-navy"
        />
        <p className="text-xs text-ink-muted">
          {status === "loading" ? "Checking your session…" : "Redirecting to sign in…"}
        </p>
      </div>
    </div>
  );
}
