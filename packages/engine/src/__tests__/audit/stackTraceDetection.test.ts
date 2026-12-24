import { describe, expect, it } from "vitest";
import {
  detectStackTraceKind,
  evaluateServerErrorBody,
  isInspectableErrorContentType,
  MAX_INSPECTED_BODY_CHARACTERS,
} from "../../audit/stackTraceDetection.js";

const NODE_TRACE = "Error: boom\n    at Object.<anonymous> (/srv/app/server.js:10:5)\n    at Module._compile (node:internal/modules/cjs/loader:1:1)";
const PYTHON_TRACE = 'Traceback (most recent call last):\n  File "app.py", line 3, in <module>\nValueError: x';
const JAVA_TRACE = "java.lang.NullPointerException\n\tat com.example.Service.run(Service.java:42)";
const DOTNET_TRACE = "System.NullReferenceException\n   at App.Controller.Get() in C:\\src\\Controller.cs:line 17";
const PHP_TRACE = "Fatal error: Uncaught Exception in /var/www/index.php on line 12";
const RUBY_TRACE = "app/models/user.rb:12:in `save'";

describe("detectStackTraceKind", () => {
  it.each([
    ["node", NODE_TRACE],
    ["python", PYTHON_TRACE],
    ["java", JAVA_TRACE],
    ["dotnet", DOTNET_TRACE],
    ["php", PHP_TRACE],
    ["ruby", RUBY_TRACE],
  ])("detects a %s stack trace", (kind, body) => {
    expect(detectStackTraceKind(body)).toBe(kind);
  });

  it("does not flag a friendly error page", () => {
    expect(detectStackTraceKind("<h1>Something went wrong</h1><p>Please try again later.</p>")).toBeUndefined();
  });

  it("only inspects a bounded prefix of the body", () => {
    expect(detectStackTraceKind(`${"x".repeat(MAX_INSPECTED_BODY_CHARACTERS + 10)}${PYTHON_TRACE}`)).toBeUndefined();
  });
});

describe("evaluateServerErrorBody", () => {
  it("flags a 5xx html or json response and never stores the body", () => {
    const signal = evaluateServerErrorBody({
      url: "https://app.example.com/api/x?token=abc",
      pageUrl: "https://app.example.com/page",
      status: 500,
      contentType: "text/html",
      body: NODE_TRACE,
    });
    expect(signal?.rule).toBe("stack-trace-exposed");
    expect(JSON.stringify(signal)).not.toContain("server.js");
    expect(JSON.stringify(signal)).not.toContain("token=abc");
  });

  it("attributes a cross-origin 5xx to the visited page origin while keeping the request URL in the signature", () => {
    const signal = evaluateServerErrorBody({
      url: "https://api.example.com/v1/orders",
      pageUrl: "https://app.example.com/home",
      status: 500,
      contentType: "application/json",
      body: NODE_TRACE,
    });

    expect(signal?.origin).toBe("https://app.example.com");
    expect(signal?.signature).toContain("https://api.example.com/v1/orders");
  });

  it("ignores non-5xx responses and binary content types", () => {
    expect(
      evaluateServerErrorBody({ url: "https://a.test/x", pageUrl: "https://a.test/page", status: 404, contentType: "text/html", body: NODE_TRACE }),
    ).toBeUndefined();
    expect(
      evaluateServerErrorBody({ url: "https://a.test/x", pageUrl: "https://a.test/page", status: 500, contentType: "image/png", body: NODE_TRACE }),
    ).toBeUndefined();
  });

  it("ignores a 5xx response without a stack trace", () => {
    expect(
      evaluateServerErrorBody({
        url: "https://a.test/x",
        pageUrl: "https://a.test/page",
        status: 503,
        contentType: "text/html",
        body: "Service unavailable",
      }),
    ).toBeUndefined();
  });
});

describe("stack trace detection stays linear on adversarial bodies", () => {
  const ADVERSARIAL_BODIES: Array<[string, string]> = [
    ["whitespace after at", `\n at ${" ".repeat(20_000)}`],
    ["blank lines", "\n".repeat(20_000)],
    ["blank lines then at", `${"\n \t".repeat(6_000)}at x`],
    ["repeated at markers", "\n at ".repeat(4_000)],
    ["repeated colons", `\n at ${":1".repeat(9_000)}`],
    ["repeated fatal error markers", "Fatal error:".repeat(1_600)],
    ["repeated stack trace markers", "Stack trace:    ".repeat(1_200)],
    ["repeated rb markers", ".rb:1:in     ".repeat(1_400)],
    ["long dotnet-like line", `\n at ${"a.".repeat(9_000)}`],
  ];

  it.each(ADVERSARIAL_BODIES)("finishes %s in under 50 ms", (_name, body) => {
    const started = performance.now();
    detectStackTraceKind(body);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it("still detects a Node trace written with CRLF line endings", () => {
    expect(detectStackTraceKind("Error: x\r\n    at run (/srv/app.js:1:2)\r\n")).toBe("node");
  });

  it("only treats text-like content types as inspectable", () => {
    expect(["text/html", "application/json", "application/xml", "application/javascript"].every(isInspectableErrorContentType)).toBe(true);
    expect(["image/png", "application/octet-stream", ""].some(isInspectableErrorContentType)).toBe(false);
  });
});
