export interface FormatError {
  file: string;
  line: number;
  column: number;
  message: string;
}

export type ParseResult<Value> = { ok: true; value: Value } | { ok: false; errors: FormatError[] };

export function describeFormatError(error: FormatError): string {
  return `${error.file}:${error.line}:${error.column}: ${error.message}`;
}

export function failure<Value>(errors: FormatError[]): ParseResult<Value> {
  return { ok: false, errors };
}
