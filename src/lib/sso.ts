import "server-only";
import type { HandoffError } from "@/lib/google-handoff";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Single sign-on for other PMK apps (D-17): a one-time Supabase token for the member who is signed in to
 * PI-CORE right now. The app redeems it on its own domain with `verifyOtp` (as for D-14), so no session
 * cookie is shared between apps.
 *
 * The email is read from the Auth user by id, not from `members.email`, so the token is always for exactly
 * the account behind the caller's session.
 */
export async function mintSsoToken(userId: string): Promise<{ tokenHash: string } | { error: HandoffError }> {
  const admin = createAdminClient();
  const { data: user, error: userError } = await admin.auth.admin.getUserById(userId);
  const email = user?.user?.email;
  if (userError || !email) {
    console.error("SSO: could not read the signed-in user", userError?.message);
    return { error: "failed" };
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    console.error("SSO: could not mint a session token", linkError?.message);
    return { error: "failed" };
  }
  return { tokenHash };
}
