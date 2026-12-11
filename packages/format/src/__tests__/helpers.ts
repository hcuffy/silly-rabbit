import { describeFormatError, type FormatError, type ParseResult } from "../errors.js";

export function expectOk<Value>(result: ParseResult<Value>): Value {
  if (!result.ok) {
    throw new Error(`expected success, got errors:\n${result.errors.map(describeFormatError).join("\n")}`);
  }
  return result.value;
}

export function expectErrors<Value>(result: ParseResult<Value>): FormatError[] {
  if (result.ok) {
    throw new Error("expected errors, got success");
  }
  return result.errors;
}

export function lines(...content: string[]): string {
  return `${content.join("\n")}\n`;
}
