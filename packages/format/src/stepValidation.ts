import type { z } from "zod";
import { isPlainObject } from "./isPlainObject.js";
import { mapZodIssues, type PathIssue } from "./issueMapping.js";
import type { PathSegment } from "./sourceDocument.js";
import { ASSERT_KINDS, RESERVED_STEP_KEYS } from "./stepSchemas.js";

export interface StepSection {
  key: string;
  shapes: Record<string, z.ZodType>;
}

function pickKind(keys: string[], shapes: Record<string, z.ZodType>): string[] {
  return keys.filter((key) => Object.hasOwn(shapes, key));
}

function validateAssert(value: unknown, path: PathSegment[]): PathIssue[] {
  const assertPath = [...path, "assert"];
  if (!isPlainObject(value)) {
    return [{ path: assertPath, message: `expected an assertion such as ${Object.keys(ASSERT_KINDS).join(", ")}` }];
  }
  const keys = Object.keys(value);
  const kinds = keys.filter((key) => Object.hasOwn(ASSERT_KINDS, key));
  if (kinds.length !== 1 || keys.length !== 1) {
    const expected = Object.keys(ASSERT_KINDS).join(", ");
    return [{ path: assertPath, message: `an assertion needs exactly one of: ${expected}` }];
  }
  const kind = kinds[0] as keyof typeof ASSERT_KINDS;
  const result = ASSERT_KINDS[kind].safeParse(value);
  return result.success ? [] : mapZodIssues(result.error.issues, assertPath);
}

function validateStep(step: unknown, path: PathSegment[], shapes: Record<string, z.ZodType>): PathIssue[] {
  if (!isPlainObject(step)) {
    return [{ path, message: "each step must be a mapping such as `click: Submit`" }];
  }
  const keys = Object.keys(step);
  const reserved = keys.filter((key) => (RESERVED_STEP_KEYS as readonly string[]).includes(key));
  if (reserved.length > 0) {
    return reserved.map((key) => ({ path, keyName: key, message: `"${key}" is reserved for Phase 2 and is not supported in v1` }));
  }
  const kinds = pickKind(keys, shapes);
  const expected = Object.keys(shapes).join(", ");
  if (kinds.length === 0) {
    const first = keys[0];
    return [{ path, keyName: first, message: `unknown step ${first === undefined ? "(empty)" : `"${first}"`}. Expected one of: ${expected}` }];
  }
  if (kinds.length > 1) {
    return [{ path, keyName: kinds[1], message: `a step has exactly one kind, found: ${kinds.join(", ")}` }];
  }
  const kind = kinds[0] as string;
  const result = (shapes[kind] as z.ZodType).safeParse(step);
  if (!result.success) {
    return mapZodIssues(result.error.issues, path);
  }
  return kind === "assert" ? validateAssert(step["assert"], path) : [];
}

export function validateStepSections(data: Record<string, unknown>, sections: StepSection[]): PathIssue[] {
  return sections.flatMap((section) => {
    const steps = data[section.key];
    if (!Array.isArray(steps)) {
      return [];
    }
    return steps.flatMap((step: unknown, index) => validateStep(step, [section.key, index], section.shapes));
  });
}
