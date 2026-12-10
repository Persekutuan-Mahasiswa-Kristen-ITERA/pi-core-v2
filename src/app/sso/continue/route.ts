import { NextResponse, type NextRequest } from "next/server";
import { getSessionState } from "@/lib/auth";
import { handoffTarget, handoffUrl, ssoPath, validHandoff } from "@/lib/google-handoff";
import { mintSsoToken } from "@/lib/sso";

/**
 * POST /sso/continue (form fields app, handoff) — the only place single sign-on mints a token (D-17).
 *
 * Minting is a POST on purpose. Every token voids the member's previous one, and Next.js renders pages
 * more than once around a sign-in (the login action's refresh, router.replace, Google's redirect), so a
 * token minted while rendering /sso could reach the app already dead. Renders never POST; the /sso page
 * submits this form once.
 */
export async function POST(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const from = request.headers.get("origin");
  if (from && from !== origin) return new NextResponse(null, { status: 403 });

  const form = await request.formData().catch(() => null);
  const app = form?.get("app");
  const handoff = form?.get("handoff");
  const target = typeof app === "string" ? handoffTarget(app) : null;
  if (typeof app !== "string" || !target || typeof handoff !== "string" || !validHandoff(handoff))
    return new NextResponse(null, { status: 404 });

  // 303: the browser follows with a GET.
  const go = (url: string) => {
    const response = NextResponse.redirect(new URL(url, origin), 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  const here = ssoPath(app, handoff);
  const state = await getSessionState();
  if (state.status === "anonymous") return go(`/login?next=${encodeURIComponent(here)}`);
  if (state.status === "no-member") return go(handoffUrl(target, handoff, { error: "inactive" }));
  if (state.member.mustChangePassword) return go(`/change-password?next=${encodeURIComponent(here)}`);

  return go(handoffUrl(target, handoff, await mintSsoToken(state.member.userId)));
}
