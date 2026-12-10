import { afterEach, describe, expect, it } from "vitest";
import { handoffAppName, handoffTarget, handoffUrl, ssoAppName, ssoPath, validHandoff } from "@/lib/google-handoff";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { decodeAttempt, encodeAttempt, newAttempt } from "@/lib/google-oauth";

const H = "a".repeat(43);

describe("handoffTarget", () => {
  afterEach(() => {
    delete process.env.GOOGLE_HANDOFF_DEV_APPS;
  });

  it("knows pmk-form, ARK, PI-LYNK, the website and the presenter, nothing else", () => {
    expect(handoffTarget("form")).toBe("https://form.pmkitera.web.id/auth/google/finish");
    expect(handoffTarget("ark")).toBe("https://ark.pmkitera.web.id/auth/google/finish");
    expect(handoffTarget("lynk")).toBe("https://s.pmkitera.web.id/auth/google/finish");
    expect(handoffTarget("web")).toBe("https://www.pmkitera.web.id/auth/google/finish");
    expect(handoffTarget("presenter")).toBe("https://presenter-api.pmkitera.web.id/auth/google/finish");
    expect(handoffTarget("evil")).toBeNull();
    expect(handoffTarget("constructor")).toBeNull();
    expect(handoffTarget("__proto__")).toBeNull();
    expect(handoffTarget(null)).toBeNull();
    expect(handoffTarget("")).toBeNull();
  });

  it("uses the dev list outside production only", () => {
    process.env.GOOGLE_HANDOFF_DEV_APPS = JSON.stringify({ form: "http://localhost:3000/auth/google/finish" });
    expect(handoffTarget("form")).toBe("http://localhost:3000/auth/google/finish");
  });
});

describe("validHandoff", () => {
  it("accepts 43 base64url characters only", () => {
    expect(validHandoff(H)).toBe(true);
    expect(validHandoff("A-_" + "b".repeat(40))).toBe(true);
    expect(validHandoff("a".repeat(42))).toBe(false);
    expect(validHandoff("a".repeat(44))).toBe(false);
    expect(validHandoff("a".repeat(42) + "/")).toBe(false);
    expect(validHandoff(null)).toBe(false);
  });
});

describe("handoffUrl", () => {
  const target = "https://form.pmkitera.web.id/auth/google/finish";

  it("carries the token and the app's handoff value", () => {
    const u = new URL(handoffUrl(target, H, { tokenHash: "tok" }));
    expect(u.origin + u.pathname).toBe(target);
    expect(u.searchParams.get("handoff")).toBe(H);
    expect(u.searchParams.get("token_hash")).toBe("tok");
    expect(u.searchParams.get("type")).toBe("magiclink");
    expect(u.searchParams.has("error")).toBe(false);
  });

  it("carries an error without a token", () => {
    const u = new URL(handoffUrl(target, H, { error: "notRegistered" }));
    expect(u.searchParams.get("error")).toBe("notRegistered");
    expect(u.searchParams.has("token_hash")).toBe(false);
  });
});

describe("attempt cookie with an app", () => {
  it("round-trips app and handoff, rejects half of them", () => {
    const a = newAttempt("/", { app: "form", handoff: H });
    expect(decodeAttempt(encodeAttempt(a))).toEqual(a);
    const half = Buffer.from(JSON.stringify({ ...a, handoff: undefined })).toString("base64url");
    expect(decodeAttempt(half)).toBeNull();
  });
});

describe("single sign-on paths (D-17)", () => {
  it("builds /sso and survives the login page's ?next check unchanged", () => {
    const path = ssoPath("form", H);
    expect(path).toBe(`/sso?app=form&handoff=${H}`);
    expect(safeRedirectPath(path)).toBe(path);
  });

  it("names the app only for a valid request", () => {
    expect(ssoAppName(ssoPath("ark", H))).toBe("PMK ARK");
    expect(ssoAppName(ssoPath("lynk", H))).toBe("PI-LYNK");
    expect(ssoAppName(ssoPath("presenter", H))).toBe("PMK ITERA Presenter");
    expect(ssoAppName(ssoPath("evil", H))).toBeNull();
    expect(ssoAppName("/sso?app=form&handoff=short")).toBeNull();
    expect(ssoAppName(`/members?app=form&handoff=${H}`)).toBeNull();
    expect(ssoAppName("/")).toBeNull();
  });

  it("falls back to the id for an app without a display name", () => {
    expect(handoffAppName("web")).toBe("Website PMK ITERA");
    expect(handoffAppName("local-test")).toBe("local-test");
  });
});
