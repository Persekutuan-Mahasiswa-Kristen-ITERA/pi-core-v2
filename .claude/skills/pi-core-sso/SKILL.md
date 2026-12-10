---
name: pi-core-sso
description: Connect a PMK ITERA app to PI-CORE single sign-on (login at core.pmkitera.web.id, then redirected back to the app that asked), or change that flow. Covers registering the app in PI-CORE (finish URL, display name, app roles) and the two routes the app needs (start + finish), with local testing. Use whenever someone wants "login lewat PI-CORE", "SSO PI-CORE", "SSO redirect", "masuk pakai akun PMK", "login terpusat", to add a new app to the handoff list, to debug "Email link is invalid or has expired" / handoff errors after a redirect from PI-CORE, or to touch /sso, /sso/continue, src/lib/google-handoff.ts or src/lib/sso.ts. Also use it when the agent works in another PMK repo (pmk-form, pmkitera-ark, pi-lynk, website-pmk, …) and the task is about signing in with a PI-CORE account.
---

# PI-CORE single sign-on (SSO) for PMK apps

PI-CORE (`core.pmkitera.web.id`, repo `Persekutuan-Mahasiswa-Kristen-ITERA/pi-core-v2`) is where PMK accounts
live. An app sends the browser to PI-CORE, the member signs in there (password or Google, or is already signed in),
and PI-CORE sends the browser back to the app with a **one-time Supabase token**. The app turns that token into its
own session on its own domain. Decision record: `docs/ARCHITECTURE.md` D-17 (SSO), D-14 (Google, same mechanism),
D-16 (app roles).

```
app  /auth/sso                 random `handoff` → httpOnly cookie, redirect to
PI-CORE /sso?app=<id>&handoff=<value>
        ├─ not signed in   → /login?next=/sso?…  (password or Google) → back to /sso
        ├─ temp password   → /change-password?next=/sso?…            → back to /sso
        ├─ deactivated     → <finish URL>?handoff=…&error=inactive
        └─ signed in       → page auto-POSTs once to /sso/continue → mint token →
                             303 <finish URL>?handoff=…&token_hash=…&type=magiclink
app  /auth/google/finish       handoff == cookie? → supabase.auth.verifyOtp({ type: "magiclink", token_hash })
                               → app session → app checks its roles: rpc my_app_roles('<id>')
```

The finish path is `/auth/google/finish` for historical reasons (D-14 came first). SSO and "Masuk dengan Google"
share it, so an app that already has Google sign-in through PI-CORE only needs the start route.

## Before you start: can this app use it?

Only if the app's **Auth is PI-CORE's Supabase project** (same `NEXT_PUBLIC_SUPABASE_URL` as PI-CORE). The token is a
Supabase magic-link token; another Supabase project or another auth system cannot redeem it. If the app has its own
users table or another identity provider, stop and tell the user: that needs PI-CORE as an OAuth/OIDC provider,
which is not built (D-17).

## Part A — register the app in PI-CORE (this repo)

1. **Finish URL + name**: in `src/lib/google-handoff.ts` add the app id to `APPS`
   (`"<id>": "https://<host>/auth/google/finish"`, exact, https, fixed path) and to `APP_NAMES` (the name the login
   page shows: "Masuk untuk melanjutkan ke <name>"). The id is short lowercase (`form`, `ark`, `lynk`, `web`).
   Update the expectations in `tests/unit/google-handoff.test.ts`.
2. **App roles** (if the app has admins/editors): a migration like
   `supabase/migrations/20261118500000_app_form.sql`: one row in `public.apps` (same id and name) and its
   `public.app_roles`. Who gets a role is set later by a super admin on PI-CORE's **Integrations** page, not in code.
   New migration: `pnpm exec supabase migration new <name>` from an interactive terminal, then `pnpm db:types`.
3. Add one line for the app to D-16/D-17 in `docs/ARCHITECTURE.md`.
4. `pnpm typecheck && pnpm lint && pnpm test`, plus `pnpm test:integration` if you added a migration.
5. Open a PR. Deployment (Vercel + `supabase db push` for a migration) is done by the PI-CORE maintainer, not by
   the PR author. Until it is deployed, PI-CORE answers 404 for the new app id.

No Google Cloud, Supabase dashboard or env change is needed to add an app: the finish URL list is in code on
purpose, so nobody can add a redirect target without review.

## Part B — the app side (Next.js App Router + `@supabase/ssr`)

Reference implementation: `pmk-form` (`lib/google-login.ts`, `app/auth/google/route.ts`,
`app/auth/google/finish/route.ts`). Adapt names, keep the checks.

**Env**: `NEXT_PUBLIC_PICORE_URL=https://core.pmkitera.web.id` (local: `http://localhost:3000`), plus the PI-CORE
Supabase URL and publishable key the app already uses.

`lib/pi-core-sso.ts`

```ts
import { randomBytes, timingSafeEqual } from "node:crypto";

export const APP_ID = "<id>"; // the id registered in PI-CORE
export const PICORE_URL = (process.env.NEXT_PUBLIC_PICORE_URL || "https://core.pmkitera.web.id").replace(/\/+$/, "");
export const HANDOFF_COOKIE = "<app>_picore_handoff";
export const HANDOFF_COOKIE_PATH = "/auth/google"; // covers /auth/google/finish
export const HANDOFF_COOKIE_MAX_AGE = 10 * 60;

/** 32 random bytes, base64url = 43 characters. PI-CORE refuses any other shape. */
export const newHandoff = () => randomBytes(32).toString("base64url");

export function ssoUrl(handoff: string): string {
  const url = new URL("/sso", PICORE_URL);
  url.searchParams.set("app", APP_ID);
  url.searchParams.set("handoff", handoff);
  return url.toString();
}

export function handoffMatches(expected: string | undefined, received: string | null): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

`app/auth/sso/route.ts` (start)

```ts
import { NextResponse } from "next/server";
import { HANDOFF_COOKIE, HANDOFF_COOKIE_MAX_AGE, HANDOFF_COOKIE_PATH, newHandoff, ssoUrl } from "@/lib/pi-core-sso";

export async function GET() {
  const handoff = newHandoff();
  const response = NextResponse.redirect(ssoUrl(handoff));
  response.cookies.set(HANDOFF_COOKIE, handoff, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // PI-CORE comes back with a top-level GET
    path: HANDOFF_COOKIE_PATH,
    maxAge: HANDOFF_COOKIE_MAX_AGE,
  });
  return response;
}
```

`app/auth/google/finish/route.ts` (finish; skip if the app already has it, just check it reads the same cookie)

```ts
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { HANDOFF_COOKIE, HANDOFF_COOKIE_PATH, handoffMatches } from "@/lib/pi-core-sso";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const store = await cookies();
  const expected = store.get(HANDOFF_COOKIE)?.value;
  store.set(HANDOFF_COOKIE, "", { path: HANDOFF_COOKIE_PATH, maxAge: 0 }); // one use

  const go = (path: string) =>
    new NextResponse(null, { status: 303, headers: { Location: path, "Referrer-Policy": "no-referrer" } });
  const fail = (code: string) => go(`/login?sso=${encodeURIComponent(code)}`);

  if (!handoffMatches(expected, url.searchParams.get("handoff"))) return fail("failed"); // login CSRF
  const error = url.searchParams.get("error"); // inactive | notRegistered (Google) | failed
  if (error) return fail(error);
  const tokenHash = url.searchParams.get("token_hash");
  if (!tokenHash || url.searchParams.get("type") !== "magiclink") return fail("failed");

  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (verifyError) return fail("failed");
  return go("/dashboard");
}
```

**Login page**: a plain link, not router navigation (the route answers with a redirect):
`<a href="/auth/sso">Masuk lewat PI-CORE</a>`. Show the `?sso=` codes in Indonesian: `inactive` = "Akun PI-CORE
kamu tidak aktif. Hubungi admin PMK ITERA.", `notRegistered` = "Akun Google ini belum punya akun PI-CORE.",
`failed` = "Masuk lewat PI-CORE tidak selesai. Coba lagi."

**Authorisation stays in the app.** A session only proves who signed in. Gate admin pages with
`supabase.schema("public").rpc("my_app_roles", { p_app: "<id>" })` (returns `text[]`, sorted; an empty array = no
access) or the app's own rules. `.schema("public")` matters when the client defaults to the app's own schema, as
pmk-form's does (`db: { schema: "form" }`). Never treat "signed in" as "allowed".

**ITERA guests (D-19).** If a super admin opens the app to an ITERA email domain (Integrations → "Email ITERA"),
people who are **not members** can sign in too (Google only). They have an Auth user but **no `members` row**, so:

- Read who signed in with `rpc("my_app_identity")` (one row: `kind` `member`|`guest`, `id`, `full_name`,
  `email`; no row = deactivated member or blocked guest), not with a `members` select.
- Their roles come from `my_app_roles` as usual; gate on roles, never on "has a session".
- Never trust `user_metadata` (the user can change it).
- Guests' ids are `app_guests.id`, members' are `members.id`: keep `kind` with the id if the app stores it.

**Optional, return to the page they wanted**: store a same-origin path (must start with `/`, not `//`) in a second
httpOnly cookie in the start route and redirect there in the finish route instead of `/dashboard`.

**Logout**: `supabase.auth.signOut({ scope: "local" })` ends the app session only. The PI-CORE session stays, so
"Masuk lewat PI-CORE" signs the same person in again without a prompt (no single logout, D-17). To switch account,
link to PI-CORE (`${PICORE_URL}/profile`) and log out there.

## Rules (do not break these)

- The finish URL is fixed per app in PI-CORE's code. Never add a `redirect_uri`/`return_to` query parameter that
  PI-CORE would send the token to.
- Never skip the `handoff` check or compare it with `===` on untrusted input; use the constant-time compare above.
- Never share session cookies across `*.pmkitera.web.id` (no `domain=.pmkitera.web.id`): each app keeps its own.
- Only PI-CORE mints tokens. Apps never hold PI-CORE's secret key for this and never call `auth.admin.generateLink`.
- In PI-CORE: mint **only** in `POST /sso/continue` (`src/lib/sso.ts`). Supabase keeps one magic-link token per
  user and each mint voids the previous one, while Next.js renders pages several times around a sign-in; a mint
  during a GET render handed apps dead tokens ("Email link is invalid or has expired"). Keep `/sso` render-only.
- `GOOGLE_HANDOFF_DEV_APPS` is honoured only when `NODE_ENV !== "production"` and replaces the whole list.

## Local testing (both apps on the same machine)

1. PI-CORE: `pnpm db:start`, `pnpm seed:dev-users`, and in `.env.local`
   `GOOGLE_HANDOFF_DEV_APPS={"<id>":"http://localhost:3001/auth/google/finish"}`, then `pnpm dev` (port 3000).
2. The app: point it at the **local** PI-CORE Supabase (`http://127.0.0.1:54321` + the local publishable key from
   `pnpm exec supabase status -o env`) and `NEXT_PUBLIC_PICORE_URL=http://localhost:3000`, run it on port 3001.
3. Open `http://localhost:3001/auth/sso`, log in at PI-CORE as a seeded member, you should land back signed in.
   Already signed in to PI-CORE → no login screen at all.
4. PI-CORE's own end-to-end proof: `e2e/sso.spec.ts` (needs `pnpm build` and `E2E_PASSWORD`; it redeems the
   token like an app). Run it with `--repeat-each=10` after touching the flow: token races only show up on repeats.

## Troubleshooting

| Symptom at the app                     | Cause                                                                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PI-CORE shows 404 at `/sso`            | App id not in `APPS` (or not deployed yet), or `handoff` is not 43 base64url chars.                                                                               |
| Finish route: handoff mismatch         | Cookie path does not cover `/auth/google/finish`, cookie expired (10 min), `secure` cookie on http localhost, or the user started in another browser/tab profile. |
| `Email link is invalid or has expired` | Token already redeemed (finish route ran twice, e.g. prefetch of the finish URL), or a newer token was minted for the same member before this one was redeemed.   |
| Signed in but "no access"              | Session is fine; the member has no app role. A super admin adds a rule on PI-CORE → Integrations → `<app>`.                                                       |
| `error=inactive`                       | Member is deactivated in PI-CORE, or an ITERA guest is blocked (D-19).                                                                                            |
| ITERA person gets "not registered"     | The app has no enabled email-domain rule matching their email, or they tried the password form (guests can only use Google).                                      |
