import { describe, expect, it } from "vitest";
import { isRouteExcluded, matchesRoutePattern } from "../routeScope.js";

describe("matchesRoutePattern", () => {
  it.each([
    ["/logout", "/logout", true],
    ["/logout/", "/logout", true],
    ["/logout-all", "/logout", false],
    ["/admin", "/admin/**", true],
    ["/admin/users/7", "/admin/**", true],
    ["/administrator", "/admin/**", false],
    ["/users/7/edit", "/users/*/edit", true],
    ["/users/7/8/edit", "/users/*/edit", false],
    ["/a/b/c/edit", "/a/**/edit", true],
    ["/", "/**", true],
    ["/file.json", "/file.json", true],
    ["/fileXjson", "/file.json", false],
    ["/a+b", "/a+b", true],
  ])("path %s against %s -> %s", (path, pattern, expected) => {
    expect(matchesRoutePattern(path, pattern)).toBe(expected);
  });
});

describe("isRouteExcluded", () => {
  it("matches on the URL pathname and ignores the query string", () => {
    expect(isRouteExcluded("https://app.example.com/logout?next=/home", ["/logout"])).toBe(true);
    expect(isRouteExcluded("https://app.example.com/home", ["/logout"])).toBe(false);
  });

  it("also checks the hash route of hash-routed apps", () => {
    expect(isRouteExcluded("https://app.example.com/#/admin/users", ["/admin/**"])).toBe(true);
    expect(isRouteExcluded("https://app.example.com/#/home", ["/admin/**"])).toBe(false);
  });

  it("excludes nothing when there are no patterns", () => {
    expect(isRouteExcluded("https://app.example.com/logout", undefined)).toBe(false);
    expect(isRouteExcluded("https://app.example.com/logout", [])).toBe(false);
  });
});

describe("isRouteExcluded — encoded and hash-routed spellings", () => {
  it.each([
    "https://app.example.com/%61dmin/users",
    "https://app.example.com//admin/users",
    "https://app.example.com/admin%2Fusers",
    "https://app.example.com/%61dmin/%zz",
    "https://app.example.com/#/%61dmin/users",
    "https://app.example.com/#!/admin/users",
    "https://app.example.com/#%2Fadmin",
    "https://app.example.com/#/admin#top",
    "https://app.example.com/#/admin?tab=1",
  ])("excludes %s", (url) => {
    expect(isRouteExcluded(url, ["/admin/**"])).toBe(true);
  });

  it.each([
    "https://app.example.com/%61dministrator",
    "https://app.example.com/reports?next=%2Fadmin",
    "https://app.example.com/#administrator",
    "https://app.example.com/#/reports",
    "https://app.example.com/%zz",
  ])("keeps %s", (url) => {
    expect(isRouteExcluded(url, ["/admin/**"])).toBe(false);
  });

  it("matches a non-ASCII pattern written literally or percent-encoded", () => {
    expect(isRouteExcluded("https://app.example.com/café", ["/café"])).toBe(true);
    expect(isRouteExcluded("https://app.example.com/café", ["/caf%C3%A9"])).toBe(true);
  });
});
