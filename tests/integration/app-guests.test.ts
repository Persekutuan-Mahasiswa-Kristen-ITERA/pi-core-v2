import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInGuest } from "@/lib/guests";
import { provisionMember } from "@/lib/members/provisioning";
import {
  anonClient,
  cleanup,
  createUser,
  RUN,
  serviceClient,
  withDb,
  type Client,
  type TestUser,
} from "../support/supabase";

/**
 * ITERA guests (D-19): an email-domain rule gives an app role to every member with a matching email and
 * to guests (Auth users without a members row, listed in app_guests). Guests see nothing else.
 */
const APP = "presenter";
const ROLE = "pengguna"; // the presenter role meant for everyone at ITERA (D-16)
const note = `itest ${RUN}`;

let superAdmin: TestUser;
let admin: TestUser;
let iteraMember: TestUser; // active member with an ITERA email
let goneMember: TestUser; // deactivated member with an ITERA email
let tempMember: TestUser; // ITERA email, still on a temporary password
let otherMember: TestUser; // example.com email
let guest: { userId: string; guestId: string; email: string; client: Client };
let ruleId: string;

const roles = async (client: Client) => {
  const { data, error } = await client.rpc("my_app_roles", { p_app: APP });
  if (error) throw error;
  return data;
};

/** Gives a test member an ITERA email (members.email is what domain rules match for members). */
async function iteraEmail(u: TestUser, sub: string) {
  const email = `itest-${sub}-${RUN}@${sub}.itera.ac.id`;
  const { error } = await serviceClient().from("members").update({ email }).eq("id", u.memberId);
  if (error) throw error;
}

/** A guest as PI-CORE makes one (no password), signed in with a one-time token like an app does. */
async function createGuest(label: string) {
  const svc = serviceClient();
  const email = `itest-${label}-${RUN}@ar.itera.ac.id`;
  const { data, error } = await svc.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const { data: row, error: rowError } = await svc
    .from("app_guests")
    .insert({ user_id: data.user.id, email, full_name: `Guest ${label}`, first_app_key: APP })
    .select("id")
    .single();
  if (rowError) throw rowError;
  const { data: link } = await svc.auth.admin.generateLink({ type: "magiclink", email });
  const client = anonClient();
  const { error: verifyError } = await client.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties!.hashed_token,
  });
  if (verifyError) throw verifyError;
  return { userId: data.user.id, guestId: row.id, email, client };
}

beforeAll(async () => {
  [superAdmin, admin, iteraMember, goneMember, tempMember, otherMember] = await Promise.all([
    createUser("ag-super", "super_admin"),
    createUser("ag-admin", "admin"),
    createUser("ag-itera", "member"),
    createUser("ag-gone", "member"),
    createUser("ag-temp", "member", { mustChangePassword: true }),
    createUser("ag-other", "member"),
  ]);
  await Promise.all([iteraEmail(iteraMember, "if"), iteraEmail(goneMember, "sd"), iteraEmail(tempMember, "ar")]);
  await serviceClient().from("members").update({ is_active: false }).eq("id", goneMember.memberId);
  guest = await createGuest("guest");
});

afterAll(async () => {
  await withDb((db) => db.query("delete from public.app_access_rules where note = $1", [note]));
  await cleanup();
});

describe("before any email-domain rule", () => {
  it("a guest has no roles but knows who they are", async () => {
    expect(await roles(guest.client)).toEqual([]);
    const { data } = await guest.client.rpc("my_app_identity");
    expect(data).toEqual([{ kind: "guest", id: guest.guestId, full_name: "Guest guest", email: guest.email }]);
  });

  it("a member's identity is their member row", async () => {
    const { data } = await iteraMember.client.rpc("my_app_identity");
    expect(data?.map((r) => [r.kind, r.id])).toEqual([["member", iteraMember.memberId]]);
  });
});

describe("an email-domain rule", () => {
  beforeAll(async () => {
    const { data, error } = await superAdmin.client
      .from("app_access_rules")
      .insert({ app_key: APP, app_role_key: ROLE, subject_type: "email_domain", email_domain: "itera.ac.id", note })
      .select("id")
      .single();
    if (error) throw error;
    ruleId = data.id;
  });

  it("only accepts ITERA domains, and only from a super admin", async () => {
    const outside = await superAdmin.client
      .from("app_access_rules")
      .insert({ app_key: APP, app_role_key: ROLE, subject_type: "email_domain", email_domain: "gmail.com", note });
    expect(outside.error).not.toBeNull();
    const byAdmin = await admin.client
      .from("app_access_rules")
      .insert({ app_key: APP, app_role_key: ROLE, subject_type: "email_domain", email_domain: "if.itera.ac.id", note });
    expect(byAdmin.error).not.toBeNull();
  });

  it("gives the role to guests and to active members with an ITERA email, subdomains included", async () => {
    expect(await roles(guest.client)).toEqual([ROLE]);
    expect(await roles(iteraMember.client)).toEqual([ROLE]);
  });

  it("gives nothing to other emails, deactivated members or members on a temporary password", async () => {
    expect(await roles(otherMember.client)).toEqual([]);
    expect(await roles(tempMember.client)).toEqual([]);
    const { data } = await goneMember.client.rpc("my_app_roles", { p_app: APP });
    expect(data ?? []).toEqual([]);
  });

  it("lists the guest for admins only", async () => {
    const { data } = await admin.client.rpc("app_guest_holders", { p_app: APP });
    const mine = (data ?? []).find((g) => g.guest_id === guest.guestId);
    expect(mine).toMatchObject({ email: guest.email, is_blocked: false, app_role_keys: [ROLE] });
    const { data: holders } = await admin.client.rpc("app_access_holders", { p_app: APP });
    expect((holders ?? []).map((h) => h.member_id)).toContain(iteraMember.memberId);
    const { data: asMember } = await otherMember.client.rpc("app_guest_holders", { p_app: APP });
    expect(asMember ?? []).toEqual([]);
  });

  it("stops when the rule is disabled", async () => {
    await superAdmin.client.from("app_access_rules").update({ is_enabled: false }).eq("id", ruleId);
    expect(await roles(guest.client)).toEqual([]);
    await superAdmin.client.from("app_access_rules").update({ is_enabled: true }).eq("id", ruleId);
    expect(await roles(guest.client)).toEqual([ROLE]);
  });
});

describe("what a guest can see", () => {
  it("reads nothing of PI-CORE", async () => {
    for (const table of [
      "members",
      "assignments",
      "periods",
      "org_units",
      "positions",
      "roles",
      "apps",
      "app_access_rules",
      "app_guests",
      "audit_log",
      "org_settings",
    ] as const) {
      const { data } = await guest.client.from(table).select("*").limit(5);
      expect(data ?? [], table).toEqual([]);
    }
    const { data: access } = await guest.client.rpc("current_access");
    expect(access).toBe("member"); // the floor value; grants nothing
  });

  it("cannot unblock or change guest rows", async () => {
    const { data } = await guest.client
      .from("app_guests")
      .update({ is_blocked: false })
      .eq("id", guest.guestId)
      .select("id");
    expect(data ?? []).toEqual([]);
    const insert = await guest.client.from("app_guests").insert({ user_id: guest.userId, email: guest.email });
    expect(insert.error).not.toBeNull();
  });
});

describe("blocking", () => {
  it("only a super admin can block; a blocked guest has no roles and no identity", async () => {
    const byAdmin = await admin.client
      .from("app_guests")
      .update({ is_blocked: true })
      .eq("id", guest.guestId)
      .select("id");
    expect(byAdmin.data ?? []).toEqual([]);

    const { error } = await superAdmin.client.from("app_guests").update({ is_blocked: true }).eq("id", guest.guestId);
    expect(error).toBeNull();
    expect(await roles(guest.client)).toEqual([]);
    const { data: identity } = await guest.client.rpc("my_app_identity");
    expect(identity ?? []).toEqual([]);
    const { data: listed } = await admin.client.rpc("app_guest_holders", { p_app: APP });
    expect((listed ?? []).find((g) => g.guest_id === guest.guestId)?.is_blocked).toBe(true);

    await superAdmin.client.from("app_guests").update({ is_blocked: false }).eq("id", guest.guestId);
    expect(await roles(guest.client)).toEqual([ROLE]);
  });
});

describe("a guest who becomes a member", () => {
  it("keeps their login, gets a temporary password, and the guest row goes away", async () => {
    const promoted = await createGuest("promoted");
    const result = await provisionMember(admin.client, serviceClient(), {
      fullName: "Promoted Guest",
      email: promoted.email,
      memberType: "student",
      nim: null,
      nip: null,
      phone: null,
      accessLevel: "member",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { data: member } = await serviceClient().from("members").select("user_id").eq("id", result.memberId).single();
    expect(member?.user_id).toBe(promoted.userId);
    const { data: rows } = await serviceClient().from("app_guests").select("id").eq("id", promoted.guestId);
    expect(rows).toEqual([]);
    const login = await anonClient().auth.signInWithPassword({
      email: promoted.email,
      password: result.temporaryPassword,
    });
    expect(login.error).toBeNull();
  });
});

describe("signInGuest (the Google callback's guest path)", () => {
  const email = `itest-first-${RUN}@student.itera.ac.id`;
  const redeem = async (tokenHash: string) => {
    const { data, error } = await anonClient().auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
    expect(error).toBeNull();
    return data.user!;
  };

  it("refuses an app without a matching rule, and an email outside the rule's domain", async () => {
    expect(await signInGuest(serviceClient(), { app: "ark", email, fullName: null })).toBeNull();
    expect(
      await signInGuest(serviceClient(), { app: APP, email: `itest-x-${RUN}@gmail.com`, fullName: null }),
    ).toBeNull();
  });

  it("creates the guest on first sign-in, reuses it afterwards, and the token signs them in", async () => {
    const first = await signInGuest(serviceClient(), { app: APP, email, fullName: " Bobby Contoh " });
    expect(first && "tokenHash" in first).toBe(true);
    const user = await redeem((first as { tokenHash: string }).tokenHash);
    expect(user.email).toBe(email);
    expect(user.app_metadata.pi_core_guest).toBe(true);

    const second = await signInGuest(serviceClient(), { app: APP, email, fullName: "Other Name" });
    expect((await redeem((second as { tokenHash: string }).tokenHash)).id).toBe(user.id);
    const { data: rows } = await serviceClient()
      .from("app_guests")
      .select("full_name, first_app_key")
      .eq("email", email);
    expect(rows).toEqual([{ full_name: "Bobby Contoh", first_app_key: APP }]); // the first name stays
  });

  it("answers inactive for a blocked guest", async () => {
    await serviceClient().from("app_guests").update({ is_blocked: true }).eq("email", email);
    expect(await signInGuest(serviceClient(), { app: APP, email, fullName: null })).toEqual({ error: "inactive" });
  });
});
