import { DEFAULT_ID_PATTERN, ERROR_NUMBER, maskErrorMessage, normalizeUrl, ROUTE_FRAGMENT, STACK_LOCATION } from "@silly-rabbit/engine";
import { redactUrlCredentials, type Finding } from "@silly-rabbit/shared";
import { maskPatternSource } from "./reproSpecSnapshotMask.js";

type NetworkError = NonNullable<Finding["evidence"]["networkErrors"]>[number];

const USERINFO = /(?<=\/\/)[^/?#\s"']*@/g;

export function consoleSignature(message: string): string {
  return maskErrorMessage(redactUrlCredentials(message).replace(USERINFO, ""));
}

export function httpSignature({ method, url, status }: NetworkError): string {
  return `${method} ${normalizeUrl(url)} ${Math.floor(status / 100)}xx`;
}

export function consoleSignatureSource(): string {
  return `${maskPatternSource()}
const userinfo = ${String(USERINFO)};
const stackLocation = ${String(STACK_LOCATION)};
const errorNumber = ${String(ERROR_NUMBER)};

function consoleSignature(message: string): string {
  const masked = replacePatterns(replacePatterns(message.replace(userinfo, ""), timePatterns, "<TIME>"), idPatterns, "<ID>");
  return masked.replace(stackLocation, ":<LINE>:<COL>").replace(errorNumber, "<NUM>");
}
`;
}

export function httpSignatureSource(): string {
  return `const idSegment = ${String(DEFAULT_ID_PATTERN)};
const routeFragment = ${String(ROUTE_FRAGMENT)};

function normalizePath(path: string): string {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  if (idSegment.test(segments[segments.length - 1] ?? "")) {
    segments[segments.length - 1] = ":id";
  }
  return segments.join("/");
}

function httpSignature(method: string, rawUrl: string, status: number): string {
  const url = new URL(rawUrl);
  const path = normalizePath(url.pathname);
  const route = routeFragment.exec(url.hash);
  const fragment = route ? "#" + route[1] + "/" + normalizePath(url.hash.slice(route[0].length).split("?")[0] ?? "") : "";
  return method + " " + url.protocol + "//" + url.host + (path ? "/" + path : "") + fragment + " " + Math.floor(status / 100) + "xx";
}
`;
}
