import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { publicEnv } from "@/lib/env";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { sessionExpired } from "@/lib/session-age";
import type { Database } from "./types";

/** Paths reachable without a session. Everything else requires one. */
const PUBLIC_PATHS = ["/login", "/offline", "/auth/google"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Refreshes the Supabase session cookies on every request and sends unauthenticated visitors to
 * /login. This is a coarse gate only: every page and Server Action re-checks the user, and RLS
 * is the final authority.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Do not put code between createServerClient and getClaims(): it validates the JWT and
  // triggers the refresh that keeps the session alive.
  const { data } = await supabase.auth.getClaims();
  let signedIn = Boolean(data?.claims?.sub);

  // D-18: at most one day from sign-in. Signing out here clears the cookies on this request and the response, so
  // the page below (and /login) already sees a visitor without a session.
  if (signedIn && sessionExpired(data?.claims)) {
    await supabase.auth.signOut({ scope: "local" });
    signedIn = false;
  }

  if (!signedIn && !isPublic(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    const next = safeRedirectPath(`${request.nextUrl.pathname}${request.nextUrl.search}`);
    url.pathname = "/login";
    url.search = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  return response;
}
