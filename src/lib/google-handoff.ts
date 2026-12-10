import "server-only";

/**
 * Google sign-in for other PMK apps (D-14). PI-CORE does the Google part; the app gets a one-time
 * Supabase token and redeems it on its OWN domain, so its session cookies are its own (no cookie shared
 * across *.pmkitera.web.id).
 *
 *   app  → PI-CORE /auth/google?app=<id>&handoff=<random>   (app keeps <random> in an httpOnly cookie)
 *   PI-CORE → Google → PI-CORE /auth/google/callback        (same checks as a PI-CORE sign-in)
 *   PI-CORE → <app finish URL>?handoff=<random>&token_hash=…  or  ?handoff=<random>&error=<code>
 *   app checks <random> against its cookie (stops login CSRF), then verifyOtp(token_hash).
 *
 * Only the apps listed here can receive a token. Local tests only: GOOGLE_HANDOFF_DEV_APPS='{"form":"http://…"}'
 * replaces the list; it is ignored when NODE_ENV is "production" (Vercel, previews too).
 *
 * The same list, finish URLs and handoff values serve single sign-on (D-17): /sso?app=<id>&handoff=<random>
 * sends a member who is already signed in to PI-CORE (any way: password or Google) back with a token.
 */
const APPS: Record<string, string> = {
  form: "https://form.pmkitera.web.id/auth/google/finish",
  ark: "https://ark.pmkitera.web.id/auth/google/finish",
  lynk: "https://s.pmkitera.web.id/auth/google/finish",
  web: "https://www.pmkitera.web.id/auth/google/finish",
  // The presenter's backend (Go) redeems the token, so the finish URL is on its API host.
  presenter: "https://presenter-api.pmkitera.web.id/auth/google/finish",
};

/** Names shown on PI-CORE's login page ("log in to continue to …"); same as `public.apps.name`. */
const APP_NAMES: Record<string, string> = {
  form: "pmk-form",
  ark: "PMK ARK",
  lynk: "PI-LYNK",
  web: "Website PMK ITERA",
  presenter: "PMK ITERA Presenter",
};

export type HandoffError = "notRegistered" | "inactive" | "failed";

function apps(): Record<string, string> {
  const dev = process.env.GOOGLE_HANDOFF_DEV_APPS;
  if (dev && process.env.NODE_ENV !== "production") return JSON.parse(dev) as Record<string, string>;
  return APPS;
}

/** The finish URL of a known app, or null. */
export function handoffTarget(app: string | null | undefined): string | null {
  if (!app) return null;
  return Object.hasOwn(apps(), app) ? apps()[app] : null;
}

/** The app's random value: 32 random bytes in base64url (43 characters). */
export function validHandoff(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** Where to send the browser back to the app. */
export function handoffUrl(
  target: string,
  handoff: string,
  result: { tokenHash: string } | { error: HandoffError },
): string {
  const url = new URL(target);
  url.searchParams.set("handoff", handoff);
  if ("tokenHash" in result) {
    url.searchParams.set("token_hash", result.tokenHash);
    url.searchParams.set("type", "magiclink");
  } else {
    url.searchParams.set("error", result.error);
  }
  return url.toString();
}

/** PI-CORE's single sign-on path for an app (D-17). */
export function ssoPath(app: string, handoff: string): string {
  return `/sso?${new URLSearchParams({ app, handoff }).toString()}`;
}

/** When a path is a valid single sign-on request (`/sso?app=…&handoff=…`): the app, its handoff and finish URL. */
export function ssoRequest(next: string): { app: string; handoff: string; target: string } | null {
  const url = new URL(next, "http://pi-core.invalid");
  if (url.pathname !== "/sso") return null;
  const app = url.searchParams.get("app");
  const handoff = url.searchParams.get("handoff");
  const target = handoffTarget(app);
  if (!app || !target || !validHandoff(handoff)) return null;
  return { app, handoff, target };
}

/** When a login page's `next` is a valid single sign-on request: the app's display name. */
export function ssoAppName(next: string): string | null {
  const request = ssoRequest(next);
  return request ? handoffAppName(request.app) : null;
}

/** The app's display name (the id for an app without one, e.g. in the local dev list). */
export function handoffAppName(app: string): string {
  return Object.hasOwn(APP_NAMES, app) ? APP_NAMES[app] : app;
}
