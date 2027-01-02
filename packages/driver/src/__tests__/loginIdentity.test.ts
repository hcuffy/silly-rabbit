import { describe, expect, it } from "vitest";
import { deriveLoginIdentity } from "../loginIdentity.js";

describe("deriveLoginIdentity", () => {
  it("separates anonymous, credential and saved-login users without exposing the email", () => {
    const identities = [
      deriveLoginIdentity({}),
      deriveLoginIdentity({ loginCreds: { email: "admin@rabbit.example" } }),
      deriveLoginIdentity({ loginCreds: { email: "basic@rabbit.example" } }),
      deriveLoginIdentity({ hasStoredLogin: true, authProfile: "admin" }),
      deriveLoginIdentity({ hasStoredLogin: true, authProfile: "basic" }),
    ];

    expect(new Set(identities).size).toBe(5);
    expect(identities[0]).toBeUndefined();
    expect(identities.join()).not.toContain("rabbit.example");
  });
});
