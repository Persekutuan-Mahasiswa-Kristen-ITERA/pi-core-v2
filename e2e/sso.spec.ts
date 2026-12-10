import { expect, test, type Page, type Request } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { MEMBER_EMAIL, PASSWORD, RUN, login } from "./helpers";

/**
 * Single sign-on for other PMK apps (D-17). The test reads the request PI-CORE sends to the app's finish URL
 * (production list: pmk-form) and redeems the token like the app would. The app's host resolves to nothing
 * in this browser, so no request reaches the real pmk-form. (page.route cannot stub it: it does not see
 * redirect targets.)
 */
test.use({ launchOptions: { args: ["--host-resolver-rules=MAP form.pmkitera.web.id ~NOTFOUND"] } });

try {
  process.loadEnvFile(".env.local");
} catch {
  // Already in the environment.
}
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const secret = process.env.SUPABASE_SECRET_KEY ?? "";
const noPersist = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

const FINISH = "https://form.pmkitera.web.id/auth/google/finish";
const HANDOFF = `sso${RUN}`.padEnd(43, "x").slice(0, 43);
const SSO = `/sso?app=form&handoff=${HANDOFF}`;

/** Call before the step that ends at the app. */
function appRequest(page: Page): Promise<Request> {
  return page.waitForRequest((r) => r.url().startsWith(FINISH));
}

/** What the app receives; the token is redeemed once, as the app's finish route does. */
async function expectHandedOver(request: Promise<Request>, email: string) {
  const received = new URL((await request).url());
  expect(received.searchParams.get("handoff")).toBe(HANDOFF);
  expect(received.searchParams.get("type")).toBe("magiclink");
  expect(received.searchParams.has("error")).toBe(false);
  const tokenHash = received.searchParams.get("token_hash");
  expect(tokenHash).toBeTruthy();

  const app = createClient(supabaseUrl, publishable, noPersist);
  const { data, error } = await app.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash! });
  expect(error).toBeNull();
  expect(data.user?.email).toBe(email);
  const again = await createClient(supabaseUrl, publishable, noPersist).auth.verifyOtp({
    type: "magiclink",
    token_hash: tokenHash!,
  });
  expect(again.error).not.toBeNull();
}

test("an app's sign-in goes through PI-CORE's login and comes back with a one-time token", async ({ page }) => {
  await page.goto(SSO);
  await expect(page).toHaveURL(/\/login\?next=%2Fsso%3Fapp%3Dform%26handoff%3D/);
  await expect(page.getByText("Log in to continue to pmk-form.")).toBeVisible();
  await page.getByLabel("Email").fill(MEMBER_EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  const handed = appRequest(page);
  await page.getByRole("button", { name: "LOG IN" }).click();
  await expectHandedOver(handed, MEMBER_EMAIL);
});

test("a member already signed in to PI-CORE goes straight back to the app", async ({ page }) => {
  await login(page, MEMBER_EMAIL, PASSWORD);
  await expect(page.getByRole("heading", { name: "Shalom Maria!" })).toBeVisible();
  const handed = appRequest(page);
  await page.goto(SSO).catch(() => {}); // the navigation ends at the unreachable app
  await expectHandedOver(handed, MEMBER_EMAIL);
});

test("unknown apps and malformed handoff values get nothing", async ({ page }) => {
  // Signed out, the proxy sends every /sso to the login page first, without the "continue to" notice.
  await page.goto(`/sso?app=evil&handoff=${HANDOFF}`);
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByText("Log in to continue to")).toHaveCount(0);

  await login(page, MEMBER_EMAIL, PASSWORD);
  await expect(page.getByRole("heading", { name: "Shalom Maria!" })).toBeVisible();
  for (const path of [`/sso?app=evil&handoff=${HANDOFF}`, "/sso?app=form&handoff=short", "/sso?app=form"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
  }
});

test("a temporary password is changed first, then the app gets its token", async ({ page }) => {
  const email = "ruth@example.com";
  const admin = createClient(supabaseUrl, secret, noPersist);
  const { data: member } = await admin.from("members").select("id, user_id").eq("email", email).single();
  expect(member?.user_id).toBeTruthy();
  await admin.from("members").update({ must_change_password: true }).eq("id", member!.id);
  try {
    await page.goto(SSO);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "LOG IN" }).click();
    await expect(page).toHaveURL(/\/change-password\?next=%2Fsso%3Fapp%3Dform/);
    await page.getByLabel("Temporary password").fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(`Sso${RUN}9x`);
    await page.getByLabel("Confirm new password").fill(`Sso${RUN}9x`);
    const handed = appRequest(page);
    await page.getByRole("button", { name: "Save password" }).click();
    await expectHandedOver(handed, email);
  } finally {
    // Back to the seeded state for the other specs.
    await admin.auth.admin.updateUserById(member!.user_id!, { password: PASSWORD });
    await admin.from("members").update({ must_change_password: false }).eq("id", member!.id);
  }
});
