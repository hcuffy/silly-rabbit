import { redactUrlCredentials } from "@silly-rabbit/shared";
import type { SpecSource } from "./types.js";

const ENVIRONMENT_PLACEHOLDER = /\{\{ env\.(\w+) \}\}/;

const REQUIRE_ENVIRONMENT_HELPER = `function requireEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error(\`set the \${name} environment variable before running this test\`);
  }
  return value;
}`;

export function environmentValue(name: string): string {
  return `requireEnvironment(${JSON.stringify(name)})`;
}

export function literal(text: string): string {
  const parts = text
    .split(ENVIRONMENT_PLACEHOLDER)
    .map((part, index) => (index % 2 === 1 ? environmentValue(part) : part && JSON.stringify(part)))
    .filter(Boolean);
  return parts.join(" + ") || '""';
}

export function urlExpression(url: string, baseOrigin: string): string {
  const safeUrl = redactUrlCredentials(url);
  return safeUrl.startsWith(`${baseOrigin}/`) ? `resolveUrl(${literal(safeUrl.slice(baseOrigin.length))})` : literal(safeUrl);
}

export function renderSpec(source: SpecSource): string {
  const { title, baseOrigin, fixtures, body } = source;
  const code = body.join("\n");
  const imports = code.includes("expect") ? "expect, test" : "test";
  const blocks = [`import { ${imports} } from "@playwright/test";`];
  if (code.includes("resolveUrl(")) {
    const baseDeclaration = `const baseUrl = process.env.BASE_URL ?? ${JSON.stringify(baseOrigin)};`;
    blocks.push(`${baseDeclaration}\nconst resolveUrl = (path: string): string => new URL(path, baseUrl).href;`);
  }
  if (code.includes("requireEnvironment(")) {
    blocks.push(REQUIRE_ENVIRONMENT_HELPER);
  }
  const indented = body.map((line) => `  ${line}`).join("\n");
  blocks.push(`test(${literal(title)}, async ({ ${fixtures.join(", ")} }) => {\n${indented}\n});`);
  return `${blocks.join("\n\n")}\n`;
}
