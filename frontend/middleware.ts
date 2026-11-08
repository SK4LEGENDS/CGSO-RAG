import { NextResponse, type NextRequest } from "next/server";

/**
 * Server-side guard for the `http` auth adapter (httpOnly session cookie).
 *
 * The demo adapter keeps its session in localStorage, which middleware cannot
 * read — client-side guards in `components/auth/require-auth.tsx` cover that
 * case. This middleware becomes the primary guard once auth moves to FastAPI.
 */
const AUTH_MODE = process.env.NEXT_PUBLIC_AUTH_MODE ?? "mock";
const SESSION_COOKIE = "cgso_session";

export function middleware(request: NextRequest) {
  if (AUTH_MODE !== "http") return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);
  const isAuthPage = pathname === "/login" || pathname === "/signup";
  const isProtected = pathname.startsWith("/chat") || pathname.startsWith("/settings");

  if (!hasSession && isProtected) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(`${pathname}${search}`)}`;
    return NextResponse.redirect(url);
  }

  if (hasSession && isAuthPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/chat";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/chat/:path*", "/settings/:path*", "/login", "/signup"],
};
