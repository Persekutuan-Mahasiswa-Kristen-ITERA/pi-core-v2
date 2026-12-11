import { describe, expect, it } from "vitest";
import { ITERA_DOMAIN, emailInDomain } from "@/lib/email-domain";
import { ssoPath, ssoRequest } from "@/lib/google-handoff";
import { nameFromClaims } from "@/lib/google-oauth";
import { accessRuleSchema } from "@/lib/validation";

/** ITERA guests (D-19): the domain rule, the SSO request behind a Google sign-in, the form schema. */
const H = "a".repeat(43);

describe("emailInDomain (same rule as private.email_in_domain)", () => {
  it("accepts the domain itself and every subdomain", () => {
    expect(emailInDomain("someone@itera.ac.id", "itera.ac.id")).toBe(true);
    expect(emailInDomain("martin.manullang@if.itera.ac.id", "itera.ac.id")).toBe(true);
    expect(emailInDomain("bobby.132123123@ar.itera.ac.id", "itera.ac.id")).toBe(true);
    expect(emailInDomain("Febrian@Student.ITERA.ac.id", "itera.ac.id")).toBe(true);
    expect(emailInDomain("x@student.itera.ac.id", "student.itera.ac.id")).toBe(true);
  });

  it("refuses look-alikes and other domains", () => {
    expect(emailInDomain("x@bukanitera.ac.id", "itera.ac.id")).toBe(false);
    expect(emailInDomain("x@itera.ac.id.evil.com", "itera.ac.id")).toBe(false);
    expect(emailInDomain("x@gmail.com", "itera.ac.id")).toBe(false);
    expect(emailInDomain("x@if.itera.ac.id", "student.itera.ac.id")).toBe(false);
    expect(emailInDomain("a@b@itera.ac.id", "itera.ac.id")).toBe(false);
    expect(emailInDomain("itera.ac.id", "itera.ac.id")).toBe(false);
  });
});

describe("ITERA_DOMAIN (rules can only open ITERA domains)", () => {
  it.each(["itera.ac.id", "if.itera.ac.id", "student.itera.ac.id"])("accepts %s", (d) => {
    expect(ITERA_DOMAIN.test(d)).toBe(true);
  });
  it.each(["gmail.com", "bukanitera.ac.id", "itera.ac.id.evil.com", ".itera.ac.id", "ITERA.ac.id", ""])(
    "refuses %s",
    (d) => expect(ITERA_DOMAIN.test(d)).toBe(false),
  );
});

describe("ssoRequest (single sign-on behind the login page)", () => {
  it("returns the app, its handoff and finish URL", () => {
    expect(ssoRequest(ssoPath("presenter", H))).toEqual({
      app: "presenter",
      handoff: H,
      target: "https://presenter-api.pmkitera.web.id/auth/google/finish",
    });
  });
  it("is null for anything else", () => {
    expect(ssoRequest(ssoPath("evil", H))).toBeNull();
    expect(ssoRequest("/sso?app=form&handoff=short")).toBeNull();
    expect(ssoRequest(`/members?app=form&handoff=${H}`)).toBeNull();
    expect(ssoRequest("/")).toBeNull();
  });
});

describe("nameFromClaims", () => {
  it("takes Google's name, trimmed and capped", () => {
    expect(nameFromClaims({ name: "  Bobby Contoh " })).toBe("Bobby Contoh");
    expect(nameFromClaims({ name: "x".repeat(200) })).toHaveLength(120);
    expect(nameFromClaims({ name: "  " })).toBeNull();
    expect(nameFromClaims({})).toBeNull();
  });
});

describe("accessRuleSchema with an email domain", () => {
  const base = { appRoleKey: "operator", subjectId: "", emailDomain: "", includeChildUnits: "", note: "" };

  it("normalises the domain and ignores the picker", () => {
    const r = accessRuleSchema.parse({ ...base, subjectType: "email_domain", emailDomain: " @ITERA.ac.id " });
    expect(r.emailDomain).toBe("itera.ac.id");
  });

  it("refuses a domain outside ITERA", () => {
    const r = accessRuleSchema.safeParse({ ...base, subjectType: "email_domain", emailDomain: "gmail.com" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["emailDomain"]);
  });

  it("still requires a picked id for the other subject types", () => {
    const r = accessRuleSchema.safeParse({ ...base, subjectType: "member", emailDomain: "itera.ac.id" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["subjectId"]);
  });
});
