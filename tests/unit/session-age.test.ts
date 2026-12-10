import { describe, expect, it } from "vitest";
import { MAX_SESSION_AGE_SECONDS, sessionExpired, signedInAt } from "@/lib/session-age";

const NOW = 1_800_000_000;
const DAY = MAX_SESSION_AGE_SECONDS;

describe("signedInAt", () => {
  it("takes the earliest method time", () => {
    expect(
      signedInAt([
        { method: "password", timestamp: NOW - 100 },
        { method: "totp", timestamp: NOW - 10 },
      ]),
    ).toBe(NOW - 100);
  });

  it.each([[undefined], [null], [[]], [["password"]], [[{ method: "password" }]], [[{ timestamp: "x" }]], [{}]])(
    "has no time for %j",
    (amr) => expect(signedInAt(amr)).toBeNull(),
  );
});

describe("sessionExpired (D-18: one day from sign-in)", () => {
  const signedIn = (secondsAgo: number) => ({ amr: [{ method: "password", timestamp: NOW - secondsAgo }] });

  it("keeps a session younger than a day", () => {
    expect(sessionExpired(signedIn(0), NOW)).toBe(false);
    expect(sessionExpired(signedIn(DAY - 60), NOW)).toBe(false);
    expect(sessionExpired(signedIn(DAY), NOW)).toBe(false);
  });

  it("ends a session older than a day", () => {
    expect(sessionExpired(signedIn(DAY + 1), NOW)).toBe(true);
    expect(sessionExpired(signedIn(7 * DAY), NOW)).toBe(true);
  });

  it("never ends a session whose age is unknown", () => {
    expect(sessionExpired({}, NOW)).toBe(false);
    expect(sessionExpired({ amr: ["password"] }, NOW)).toBe(false);
    expect(sessionExpired(null, NOW)).toBe(false);
  });
});
