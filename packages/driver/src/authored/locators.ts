import type { FrameLocator, Locator, Page } from "playwright";
import { AuthoredTestError } from "./errors.js";
import { ownTextSelector } from "./ownTextSelector.js";
import type { ResolvedLocator, TargetModifiers } from "./types.js";

type AriaRole = Parameters<Page["getByRole"]>[0];

export type TargetKind = "click" | "type" | "select" | "press" | "assert";

const FALLBACK_TIER_GRACE_MS = 1000;
const POLL_INTERVAL_MS = 100;

const CLICK_ROLES = ["button", "link", "menuitem", "tab", "checkbox", "radio", "switch", "option"];
const FIELD_ROLES = ["textbox", "searchbox", "spinbutton", "combobox"];
const SELECT_ROLES = ["combobox", "listbox"];

const ASSERTABLE_ROLES: ReadonlySet<string> = new Set([
  ...CLICK_ROLES,
  ...FIELD_ROLES,
  ...SELECT_ROLES,
  ..."alert alertdialog application article banner blockquote caption cell code columnheader complementary contentinfo".split(" "),
  ..."definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img".split(" "),
  ..."insertion list listitem log main marquee math meter menu menubar menuitemcheckbox menuitemradio navigation none".split(" "),
  ..."note paragraph presentation progressbar radiogroup region row rowgroup rowheader scrollbar search separator".split(" "),
  ..."slider status strong subscript superscript table tablist tabpanel term time timer toolbar tooltip tree treegrid".split(" "),
  "treeitem",
]);

type LocatorRoot = Page | FrameLocator | Locator;

function resolveRoot(page: Page, modifiers: TargetModifiers): LocatorRoot {
  const { frame, within } = modifiers;
  const base = frame === undefined ? page : page.frameLocator(frame);
  if (!within) {
    return base;
  }
  const { role, name, text, selector } = within;
  const container =
    selector === undefined ? base.getByRole(role as AriaRole, name === undefined ? {} : { name, exact: true }) : base.locator(selector);
  return (text === undefined ? container : filterByExactText(page, container, text)).filter({ visible: true });
}

function filterByExactText(page: Page, container: Locator, text: string): Locator {
  const exactText = page.getByText(text, { exact: true }).or(page.locator(ownTextSelector(text)));
  return container.filter({ has: exactText }).or(container.and(exactText));
}

export function buildScopeLocator(page: Page, modifiers: TargetModifiers): Locator | undefined {
  if (modifiers.within) {
    return (resolveRoot(page, modifiers) as Locator).first();
  }
  return modifiers.frame === undefined ? undefined : page.frameLocator(modifiers.frame).locator("body");
}

export function buildLocator(page: Page, descriptor: ResolvedLocator): Locator {
  const name = descriptor.name ?? "";
  const options = { exact: descriptor.exact };
  const root = resolveRoot(page, descriptor);
  const byRole = (role: string): Locator => root.getByRole(role as AriaRole, { name, exact: descriptor.exact });
  const builders = {
    role: () => (descriptor.otherRoles ?? []).reduce((combined, role) => combined.or(byRole(role)), byRole(descriptor.role ?? "")),
    label: () => root.getByLabel(name, options),
    placeholder: () => root.getByPlaceholder(name, options),
    text: () => root.getByText(name, options),
  };
  const matched = builders[descriptor.strategy]();
  const locator = descriptor.visibleOnly ? matched.filter({ visible: true }) : matched;
  return descriptor.nth === undefined ? locator : locator.nth(descriptor.nth);
}

export function describeAssertionRole(role: string, name: string): ResolvedLocator {
  if (!ASSERTABLE_ROLES.has(role)) {
    throw new AuthoredTestError(`unknown ARIA role "${role}"`);
  }
  return { strategy: "role", role, name, exact: true, visibleOnly: true };
}

function buildTiers(kind: TargetKind, name: string): ResolvedLocator[][] {
  const describe = (strategy: ResolvedLocator["strategy"], role?: string): ResolvedLocator => ({
    strategy,
    role,
    name,
    exact: true,
    visibleOnly: true,
  });
  const byRoles = (roles: string[]): ResolvedLocator[] => roles.map((role) => describe("role", role));
  const tiers: Record<TargetKind, ResolvedLocator[][]> = {
    click: [byRoles(CLICK_ROLES), [describe("label")], [describe("text")]],
    type: [byRoles(FIELD_ROLES), [describe("label")], [describe("placeholder")]],
    select: [byRoles(SELECT_ROLES), [describe("label")]],
    press: [byRoles([...CLICK_ROLES, ...FIELD_ROLES, "listbox"]), [describe("label")], [describe("placeholder")]],
    assert: [byRoles([...CLICK_ROLES, ...FIELD_ROLES, "listbox"]), [describe("label")], [describe("placeholder")]],
  };
  return tiers[kind];
}

export interface TargetQuery {
  kind: TargetKind;
  name: string;
  timeoutMs: number;
  modifiers?: TargetModifiers;
}

export interface ResolvedTarget {
  locator: Locator;
  descriptor: ResolvedLocator;
}

interface TierMatch {
  tier: number;
  count: number;
  descriptor?: ResolvedLocator;
}

async function findFirstMatchingTier(page: Page, tiers: ResolvedLocator[][], modifiers: TargetModifiers): Promise<TierMatch> {
  const { nth, ...scope } = modifiers;
  for (const [tier, descriptors] of tiers.entries()) {
    const counts = await Promise.all(descriptors.map((descriptor) => buildLocator(page, { ...descriptor, ...scope }).count()));
    const count = counts.reduce((total, entry) => total + entry, 0);
    const [first, ...others] = descriptors.filter((_descriptor, index) => (counts[index] ?? 0) > 0);
    if (first) {
      const otherRoles = nth !== undefined && others.length > 0 ? others.map((other) => other.role ?? "") : undefined;
      return { tier, count, descriptor: { ...first, ...scope, ...(nth === undefined ? {} : { nth }), ...(otherRoles && { otherRoles }) } };
    }
  }
  return { tier: 0, count: 0 };
}

function describeProblem(query: TargetQuery, count: number): string {
  const nth = query.modifiers?.nth;
  if (nth !== undefined) {
    return `${count} visible elements match (nth ${nth} is out of range) for`;
  }
  return count > 1 ? `${count} visible elements match` : "no visible element matches";
}

export async function resolveTarget(page: Page, query: TargetQuery): Promise<ResolvedTarget> {
  const tiers = buildTiers(query.kind, query.name);
  const modifiers = query.modifiers ?? {};
  const startedAt = performance.now();
  const grace = Math.min(FALLBACK_TIER_GRACE_MS, query.timeoutMs / 2);
  let lastCount = 0;
  while (performance.now() - startedAt < query.timeoutMs) {
    const match: TierMatch = await findFirstMatchingTier(page, tiers, modifiers).catch(() => ({ tier: 0, count: 0 }));
    lastCount = match.count;
    const tierIsTrusted = match.tier === 0 || performance.now() - startedAt >= grace;
    const isResolved = modifiers.nth === undefined ? match.count === 1 : match.count > modifiers.nth;
    if (isResolved && match.descriptor && tierIsTrusted) {
      return { locator: buildLocator(page, match.descriptor), descriptor: match.descriptor };
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  throw new AuthoredTestError(`${describeProblem(query, lastCount)} "${query.name}" for ${query.kind} (waited ${query.timeoutMs} ms)`);
}
