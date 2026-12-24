import { describe, expect, it } from "vitest";
import {
  evaluateCookies,
  evaluateMixedContent,
  evaluateOpenerLinks,
  evaluateSensitiveQuery,
  isAuthLikeCookieName,
  type CookieFlags,
} from "../../audit/securityRules.js";
import { redactSensitiveQueryValues, redactUrl, sensitiveQueryParameterNames } from "../../audit/urlRedaction.js";

const SECRET_COOKIE_VALUE = "cookie-secret-value-123";
const SECRET_QUERY_VALUE = "query-secret-value-456";

function cookie(overrides: Partial<CookieFlags> & { name: string }): CookieFlags {
  return { httpOnly: true, secure: true, sameSite: "Lax", ...overrides };
}

describe("evaluateCookies", () => {
  it("flags a session-looking cookie without HttpOnly", () => {
    const signals = evaluateCookies("http://localhost:3000/", [cookie({ name: "sessionid", httpOnly: false, secure: false })]);
    expect(signals.map((signal) => signal.rule)).toEqual(["cookie-missing-httponly"]);
  });

  it("does not require HttpOnly on non-session-looking cookies", () => {
    expect(evaluateCookies("https://app.example.com/", [cookie({ name: "theme", httpOnly: false })])).toEqual([]);
  });

  it("flags any cookie missing Secure on an https origin but never on plain http", () => {
    expect(evaluateCookies("https://app.example.com/", [cookie({ name: "theme", secure: false })]).map((signal) => signal.rule)).toEqual([
      "cookie-missing-secure",
    ]);
    expect(evaluateCookies("http://localhost:3000/", [cookie({ name: "theme", secure: false })])).toEqual([]);
  });

  it("flags SameSite=None without Secure", () => {
    const signals = evaluateCookies("http://localhost:3000/", [cookie({ name: "pref", sameSite: "None", secure: false })]);
    expect(signals.map((signal) => signal.rule)).toEqual(["cookie-samesite-none-insecure"]);
  });

  it("never carries a cookie value, only the cookie name and flags", () => {
    const withValue = { ...cookie({ name: "sessionid", httpOnly: false }), value: SECRET_COOKIE_VALUE };
    const signals = evaluateCookies("https://app.example.com/", [withValue]);
    expect(signals.length).toBeGreaterThan(0);
    expect(JSON.stringify(signals)).not.toContain(SECRET_COOKIE_VALUE);
    expect(JSON.stringify(signals)).toContain("sessionid");
  });

  it("recognises auth-looking cookie names", () => {
    for (const name of ["sessionid", "connect.sid", "auth_token", "jwt", "PHPSESSID", "remember_me"]) {
      expect(isAuthLikeCookieName(name)).toBe(true);
    }
    for (const name of ["theme", "locale", "_ga", "csrftoken"]) {
      expect(isAuthLikeCookieName(name)).toBe(false);
    }
  });
});

describe("evaluateMixedContent", () => {
  it("flags an http subresource on an https document, with the query string stripped", () => {
    const signal = evaluateMixedContent("https://app.example.com/page", `http://cdn.example.com/lib.js?key=${SECRET_QUERY_VALUE}`);
    expect(signal?.rule).toBe("mixed-content");
    expect(JSON.stringify(signal)).not.toContain(SECRET_QUERY_VALUE);
    expect(signal?.summary).toContain("http://cdn.example.com/lib.js");
  });

  it("attributes the signal to the https page origin", () => {
    expect(evaluateMixedContent("https://app.example.com/page", "http://cdn.other.com/lib.js")?.origin).toBe("https://app.example.com");
  });

  it("does not flag https subresources or http documents", () => {
    expect(evaluateMixedContent("https://app.example.com/", "https://cdn.example.com/lib.js")).toBeUndefined();
    expect(evaluateMixedContent("http://localhost:3000/", "http://localhost:3000/lib.js")).toBeUndefined();
  });
});

describe("sensitive query parameters", () => {
  it("reports parameter name and pathname only, never the value", () => {
    const signals = evaluateSensitiveQuery(`https://app.example.com/reset?token=${SECRET_QUERY_VALUE}&page=2`);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.summary).toContain('"token"');
    expect(signals[0]?.summary).toContain("/reset");
    expect(JSON.stringify(signals)).not.toContain(SECRET_QUERY_VALUE);
    expect(JSON.stringify(signals)).not.toContain("page=2");
  });

  it("detects every listed name case-insensitively and skips empty values", () => {
    const url = "https://app.example.com/?API_KEY=a&apikey=b&secret=c&password=d&jwt=e&access_token=f&auth=g&token=";
    expect(sensitiveQueryParameterNames(url).sort()).toEqual(["access_token", "api_key", "apikey", "auth", "jwt", "password", "secret"].sort());
  });

  it("ignores harmless parameters", () => {
    expect(evaluateSensitiveQuery("https://app.example.com/?page=2&sort=asc")).toEqual([]);
  });

  it("redacts sensitive values for persistence while keeping other parameters", () => {
    const redacted = redactSensitiveQueryValues(`https://app.example.com/x?token=${SECRET_QUERY_VALUE}&page=2`);
    expect(redacted).not.toContain(SECRET_QUERY_VALUE);
    expect(redacted).toContain("page=2");
    expect(redactSensitiveQueryValues("https://app.example.com/x?page=2")).toBe("https://app.example.com/x?page=2");
  });

  it("detects and redacts sensitive parameters carried in the URL fragment", () => {
    const implicitFlow = `https://app.example.com/cb#access_token=${SECRET_QUERY_VALUE}&state=ok`;
    const hashRoute = `https://app.example.com/#/cb?token=${SECRET_QUERY_VALUE}&page=2`;

    expect(sensitiveQueryParameterNames(implicitFlow)).toEqual(["access_token"]);
    expect(sensitiveQueryParameterNames(hashRoute)).toEqual(["token"]);
    expect(JSON.stringify(evaluateSensitiveQuery(implicitFlow))).not.toContain(SECRET_QUERY_VALUE);
    for (const url of [implicitFlow, hashRoute]) {
      const redacted = redactSensitiveQueryValues(url);
      expect(redacted).not.toContain(SECRET_QUERY_VALUE);
    }
    expect(redactSensitiveQueryValues(implicitFlow)).toContain("state=ok");
    expect(redactSensitiveQueryValues(hashRoute)).toContain("#/cb?");
    expect(redactSensitiveQueryValues(hashRoute)).toContain("page=2");
  });

  it("covers oauth and signed-url parameter names", () => {
    const url = "https://app.example.com/?refresh_token=a&id_token=b&client_secret=c&auth_code=d&reset_code=h&sig=e&signature=f&session=g";
    expect(sensitiveQueryParameterNames(url).sort()).toEqual([
      "auth_code",
      "client_secret",
      "id_token",
      "refresh_token",
      "reset_code",
      "session",
      "sig",
      "signature",
    ]);
  });

  it("does not flag a bare code parameter such as a promo or redirect code", () => {
    expect(sensitiveQueryParameterNames("https://app.example.com/cart?code=SPRING10&state=x")).toEqual([]);
    expect(evaluateSensitiveQuery("https://app.example.com/cart?code=SPRING10")).toEqual([]);
  });

  it("leaves plain fragments without parameters alone", () => {
    expect(sensitiveQueryParameterNames("https://app.example.com/#section-2")).toEqual([]);
    expect(redactSensitiveQueryValues("https://app.example.com/#/orders")).toBe("https://app.example.com/#/orders");
  });

  it("redactUrl drops the query and fragment", () => {
    expect(redactUrl("https://app.example.com/a/b?token=x#frag")).toBe("https://app.example.com/a/b");
  });
});

describe("evaluateOpenerLinks", () => {
  it("returns a low-severity signal only when links exist", () => {
    expect(evaluateOpenerLinks("https://app.example.com/", 0)).toBeUndefined();
    expect(evaluateOpenerLinks("https://app.example.com/", 2)?.severity).toBe("LOW");
  });
});
