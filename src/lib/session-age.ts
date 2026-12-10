/**
 * D-18: a PI-CORE session lasts at most one day from sign-in, whatever keeps it alive (token refresh, open tabs).
 * After that the proxy signs the session out and the member logs in again; a single sign-on request (`/sso`) keeps
 * its `?next=` through the login page, so the app that asked still gets the member back.
 *
 * Sign-in time comes from the access token's `amr` claim (Auth keeps the time each method was used for the session;
 * a token refresh does not move it). Without a usable `amr` the age is unknown and the session is left alone: a
 * missing claim must never sign everybody out on every request.
 */
export const MAX_SESSION_AGE_SECONDS = 24 * 60 * 60;

/** Earliest sign-in time (unix seconds) in an `amr` claim, or null when it has none. */
export function signedInAt(amr: unknown): number | null {
  if (!Array.isArray(amr)) return null;
  let earliest: number | null = null;
  for (const entry of amr) {
    const t = entry && typeof entry === "object" ? (entry as { timestamp?: unknown }).timestamp : undefined;
    if (typeof t === "number" && Number.isFinite(t) && t > 0) earliest = earliest === null ? t : Math.min(earliest, t);
  }
  return earliest;
}

/** True when the session behind these claims was signed in more than a day ago. */
export function sessionExpired(claims: { amr?: unknown } | null | undefined, nowSeconds = Date.now() / 1000): boolean {
  const at = signedInAt(claims?.amr);
  return at !== null && nowSeconds - at > MAX_SESSION_AGE_SECONDS;
}
