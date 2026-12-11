import "server-only";
import type { HandoffError } from "@/lib/google-handoff";
import { emailInDomain } from "@/lib/email-domain";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * ITERA guests (D-19). Someone who is not a member, signing in with Google for an app that has an enabled
 * email-domain rule matching their (Google-verified) email, becomes a guest: an Auth user without a members
 * row and without a password, plus a row in public.app_guests. The token goes to the app, never to PI-CORE.
 *
 * Returns null when the app does not accept this email (the caller answers "not registered"), otherwise
 * the one-time token or an error for the app.
 */
export async function signInGuest(
  admin: Admin,
  input: { app: string; email: string; fullName: string | null },
): Promise<{ tokenHash: string } | { error: HandoffError } | null> {
  const { data: rules, error: rulesError } = await admin
    .from("app_access_rules")
    .select("email_domain")
    .eq("app_key", input.app)
    .eq("subject_type", "email_domain")
    .eq("is_enabled", true);
  if (rulesError) {
    console.error("Guest sign-in: could not read the app's rules", rulesError.message);
    return { error: "failed" };
  }
  if (!rules.some((r) => r.email_domain && emailInDomain(input.email, r.email_domain))) return null;

  const fullName = input.fullName?.trim().slice(0, 120) || null;
  const { data: existing, error: lookupError } = await admin
    .from("app_guests")
    .select("id, is_blocked, full_name")
    .eq("email", input.email)
    .maybeSingle();
  if (lookupError) {
    console.error("Guest sign-in: could not read the guest", lookupError.message);
    return { error: "failed" };
  }

  if (existing?.is_blocked) return { error: "inactive" };
  if (existing) {
    await admin
      .from("app_guests")
      .update({ last_sign_in_at: new Date().toISOString(), full_name: existing.full_name ?? fullName })
      .eq("id", existing.id);
  } else {
    // No password: a guest can only come in through Google. app_metadata is not editable by the user.
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: input.email,
      email_confirm: true,
      app_metadata: { pi_core_guest: true },
      user_metadata: fullName ? { full_name: fullName } : {},
    });
    if (createError || !created.user) {
      // email_exists: a login without a members or guest row (left over from elsewhere). Not ours to take over.
      console.error("Guest sign-in: could not create the login", createError?.code ?? createError?.message);
      return { error: "failed" };
    }
    const { error: insertError } = await admin.from("app_guests").insert({
      user_id: created.user.id,
      email: input.email,
      full_name: fullName,
      first_app_key: input.app,
      last_sign_in_at: new Date().toISOString(),
    });
    if (insertError) {
      await admin.auth.admin.deleteUser(created.user.id);
      console.error("Guest sign-in: could not save the guest", insertError.message);
      return { error: "failed" };
    }
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: input.email,
  });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    console.error("Guest sign-in: could not mint a session token", linkError?.message);
    return { error: "failed" };
  }
  return { tokenHash };
}

/** Whether an app accepts ITERA guests at all (for the hint on PI-CORE's login page). */
export async function appAcceptsGuests(admin: Admin, app: string): Promise<boolean> {
  const { count, error } = await admin
    .from("app_access_rules")
    .select("id", { count: "exact", head: true })
    .eq("app_key", app)
    .eq("subject_type", "email_domain")
    .eq("is_enabled", true);
  return !error && (count ?? 0) > 0;
}
