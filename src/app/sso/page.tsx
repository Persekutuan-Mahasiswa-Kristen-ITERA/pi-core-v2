import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { handoffAppName, handoffTarget, handoffUrl, ssoPath, validHandoff } from "@/lib/google-handoff";
import { ContinueForm } from "./continue-form";

export async function generateMetadata(): Promise<Metadata> {
  const { d } = await getI18n();
  return { title: d.sso.title };
}

/**
 * GET /sso?app=<id>&handoff=<random> — single sign-on for other PMK apps (D-17).
 *
 * - Not signed in: the proxy sends the visitor to /login?next=/sso?…; password or Google sign-in comes back here.
 * - Temporary password: /change-password first, then back here.
 * - Deactivated: back to the app with `error=inactive`.
 * - Signed in: a form that posts itself to /sso/continue at once (no click, owner decision), which mints the
 *   one-time token and sends the browser to the app's fixed finish URL. Rendering this page never mints.
 */
export default async function SsoPage({ searchParams }: PageProps<"/sso">) {
  const params = await searchParams;
  const app = typeof params.app === "string" ? params.app : null;
  const handoff = typeof params.handoff === "string" ? params.handoff : null;
  const target = handoffTarget(app);
  // Unknown app or malformed value: nothing can be sent anywhere.
  if (!app || !target || !validHandoff(handoff)) notFound();

  const here = ssoPath(app, handoff);
  const state = await getSessionState();
  if (state.status === "anonymous") redirect(`/login?next=${encodeURIComponent(here)}`);
  if (state.status === "no-member") redirect(handoffUrl(target, handoff, { error: "inactive" }));
  if (state.member.mustChangePassword) redirect(`/change-password?next=${encodeURIComponent(here)}`);

  const { d } = await getI18n();
  const name = handoffAppName(app);
  return (
    <main className="grid min-h-dvh place-items-center bg-pmk-cream px-6">
      <ContinueForm app={app} handoff={handoff} redirecting={d.sso.redirecting(name)} button={d.sso.continue(name)} />
    </main>
  );
}
