import { describe, expect, it } from "vitest";
import { redactStoredCredentials, redactUrlCredentials } from "../urlCredentials.js";

const withCredentials = "https://fake-user:fake-pass@inner.example.com/path";
const withoutCredentials = "https://inner.example.com/path";
const outer = "https://outer.example.com/login?redirect=";

function encodeTimes(value: string, times: number): string {
  return times === 0 ? value : encodeTimes(encodeURIComponent(value), times - 1);
}

describe("redactUrlCredentials", () => {
  it.each([0, 1, 2, 3, 5])("redacts a URL in a query parameter encoded %i times", (times) => {
    expect(redactUrlCredentials(outer + encodeTimes(withCredentials, times))).toBe(outer + encodeTimes(withoutCredentials, times));
  });

  it("redacts lowercase percent escapes", () => {
    const encoded = "https%3a%2f%2ffake-user%3afake-pass%40inner.example.com%2f";
    expect(redactUrlCredentials(outer + encoded)).toBe(`${outer}https%3a%2f%2finner.example.com%2f`);
  });

  it("redacts every level when outer and nested URLs all carry credentials", () => {
    const innermost = encodeTimes("wss://c-user:c-pass@c.example.com/", 2);
    const middle = encodeTimes(`https://b-user:b-pass@b.example.com/?next=`, 1) + innermost;
    const redacted = redactUrlCredentials(`https://a-user:a-pass@a.example.com/?next=${middle}`);
    expect(redacted).toBe(`https://a.example.com/?next=${encodeTimes("https://b.example.com/?next=", 1)}${encodeTimes("wss://c.example.com/", 2)}`);
  });

  it.each([
    ["Failed to load https://fake-user:fake-pass@host.example.com: refused", "Failed to load https://host.example.com: refused"],
    ['{"url":"https://fake-user@host.example.com"}', '{"url":"https://host.example.com"}'],
    ["https://fake-user:p@ss@host.example.com/", "https://host.example.com/"],
    ["https://fake%40corp.example:fake-pass@host.example.com/", "https://host.example.com/"],
    ["https://fake-user:p%2Fss&word@host.example.com/", "https://host.example.com/"],
    ["mongodb://fake-user:fake-pass@db.example.com:27017/app", "mongodb://db.example.com:27017/app"],
    ["src=//fake-user:fake-pass@cdn.example.com/a.js", "src=//cdn.example.com/a.js"],
    [String.raw`https:\/\/fake-user:fake-pass@host.example.com\/`, String.raw`https:\/\/host.example.com\/`],
    ["HTTPS://fake-user:fake-pass@host.example.com https://other:secret@two.example.com", "HTTPS://host.example.com https://two.example.com"],
  ])("redacts %s", (input, expected) => {
    expect(redactUrlCredentials(input)).toBe(expected);
  });

  it.each([
    "https://host.example.com/path?query=1#fragment",
    "https://host.example.com/@scope/package",
    "https://host.example.com/a//b@2x.png",
    "https://host.example.com?email=person@example.com",
    "https://host.example.com/?to=https://other.example.com&email=person@example.com",
    `${outer}${encodeURIComponent("https://other.example.com")}&email=person@example.com`,
    `${outer}${encodeURIComponent("https://other.example.com?email=person@example.com")}`,
    "https://host.example.com:8080 contact person@example.com",
    "mailto:person@example.com",
    "// ask person@example.com",
    "plain text with 100% @ signs",
  ])("leaves %s unchanged", (input) => {
    expect(redactUrlCredentials(input)).toBe(input);
  });
});

describe("redactUrlCredentials selectors", () => {
  it.each([
    "//input[@type='email']",
    '//input[@type="email"]',
    "xpath=//input[@type='email']",
    "//*[contains(text(),'person@example.com')]",
    "//div/@class",
    "//@href",
    "//a|//@id",
    "//ns:item[@name='a@b']",
    '[data-cy-id="login.password"]',
    "//a[@href='https://host.example.com']",
  ])("never alters %s", (selector) => {
    expect(redactUrlCredentials(selector)).toBe(selector);
  });
});

describe("redactUrlCredentials quotes in userinfo", () => {
  it.each(["'", '"', "<", ">", "`"])("redacts a password containing %s", (quote) => {
    const url = `https://fake-user:fa${quote}ke@host.example.com/`;
    expect(redactUrlCredentials(url)).toBe("https://host.example.com/");
    expect(redactUrlCredentials(`open ${url} now`)).toBe("open https://host.example.com/ now");
    expect(redactUrlCredentials(outer + encodeURIComponent(url))).toBe(outer + encodeURIComponent("https://host.example.com/"));
  });

  it.each([
    [`"https://fake-user:fa'ke@host.example.com/"`, `"https://host.example.com/"`],
    ["'https://fake-user:fa'ke@host.example.com/'", "'https://host.example.com/'"],
    [outer + encodeURIComponent("https://fake-user:fa&ke@host.example.com/"), outer + encodeURIComponent("https://host.example.com/")],
  ])("redacts %s", (input, expected) => {
    expect(redactUrlCredentials(input)).toBe(expected);
  });

  it.each([
    '{"url":"https://host.example.com","email":"person@example.com"}',
    '{"url":"https://host.example.com:8080","email":"person@example.com"}',
    "['https://host.example.com:8080','person@example.com']",
    "<a href=https://host.example.com>person@example.com</a>",
    "<https://host.example.com:80>person@example.com",
    encodeURIComponent('{"url":"https://host.example.com","email":"person@example.com"}'),
  ])("leaves %s unchanged", (input) => {
    expect(redactUrlCredentials(input)).toBe(input);
  });
});

describe("redactUrlCredentials JSON escapes", () => {
  it("redacts a URL with unicode-escaped slashes", () => {
    const input = String.raw`{"next":"https:\u002f\u002ffake-user:fake-pass@host.example.com\u002f"}`;
    expect(redactUrlCredentials(input)).toBe(String.raw`{"next":"https:\u002f\u002fhost.example.com\u002f"}`);
  });
});

describe("redactUrlCredentials performance", () => {
  it.each(["\\", "/", "%2f", "\\/", "%25", "'", "//a'"])("handles a long run of %s quickly", (unit) => {
    const input = `https:${unit.repeat(80_000)}`;
    const startedAt = performance.now();
    redactUrlCredentials(input);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});

describe("credential-free documents", () => {
  const urls = [
    "https://h.example",
    "https://h.example.",
    "https://h.example:8080",
    "https://h.example:8080.",
    "https://h.example:8080!",
    "https://[::1]:3000",
    "//h.example",
  ];
  const prefixes = ["", "see ", "Listening at ", "(", "url=", "it's "];
  const suffixes = ["", ".", ")", ";", "'", '"'];
  const documents = urls.flatMap((url) =>
    prefixes.flatMap((prefix) =>
      suffixes.flatMap((suffix) => {
        const message = `${prefix}${url}${suffix}`;
        const object = { message, email: "p@e.example", id: 1 };
        const compact = JSON.stringify(object);
        return [
          compact,
          JSON.stringify(object, null, 2),
          JSON.stringify([message, 1, "p@e.example"]),
          JSON.stringify({ [message]: "p@e.example" }),
          `{'m':'${message}','e':'p@e.example'}`,
          `['${message}','p@e.example']`,
          `"${message}","p@e.example"`,
          JSON.stringify({ nested: compact }),
          encodeURIComponent(compact),
          `https://outer.example.com/?payload=${encodeURIComponent(compact)}`,
        ];
      }),
    ),
  );

  it("are all unchanged", () => {
    expect(documents.filter((document) => redactUrlCredentials(document) !== document)).toEqual([]);
  });

  it.each(['{"message":"Listening at https://h.example:8080.","email":"p@e.example","id":1}', "{'m':'see https://h.example','e':'p@e.example'}"])(
    "keeps every field of %s",
    (input) => {
      expect(redactUrlCredentials(input)).toBe(input);
    },
  );

  it("still redacts a quoted password followed by another address", () => {
    const input = `{"message":"see https://fake-user:fa'ke@h.example","email":"p@e.example"}`;
    expect(redactUrlCredentials(input)).toBe('{"message":"see https://h.example","email":"p@e.example"}');
  });

  it("redacts a unicode-escaped at sign", () => {
    const input = String.raw`{"url":"https://fake-user:fake-pass\u0040h.example/"}`;
    expect(redactUrlCredentials(input)).toBe(String.raw`{"url":"https://h.example/"}`);
  });
});

describe("redactStoredCredentials", () => {
  it("keeps preserved keys as they are and redacts the rest", () => {
    const redacted = redactStoredCredentials({ baseUrl: withCredentials, other: withCredentials }, ["baseUrl"]);
    expect(redacted).toEqual({ baseUrl: withCredentials, other: withoutCredentials });
  });

  it("walks nested objects and arrays and keeps non-plain values", () => {
    const capturedAt = new Date();
    const image = Buffer.from("image");
    const redacted = redactStoredCredentials({ capturedAt, image, count: 2, steps: [{ url: withCredentials }] });
    expect(redacted).toEqual({ capturedAt, image, count: 2, steps: [{ url: withoutCredentials }] });
    expect(redacted.capturedAt).toBe(capturedAt);
    expect(redacted.image).toBe(image);
  });
});
