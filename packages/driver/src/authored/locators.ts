import type { Locator, Page } from "playwright";
import { AuthoredTestError } from "./errors.js";
import type { ResolvedLocator } from "./types.js";

type AriaRole = Parameters<Page["getByRole"]>[0];

export type TargetKind = "click" | "type" | "select" | "press";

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

export function buildLocator(page: Page, descriptor: ResolvedLocator): Locator {
  const name = descriptor.name ?? "";
  const options = { exact: descriptor.exact };
  const builders = {
    role: () => page.getByRole(descriptor.role as AriaRole, { name, exact: descriptor.exact }),
    label: () => page.getByLabel(name, options),
    placeholder: () => page.getByPlaceholder(name, options),
    text: () => page.getByText(name, options),
  };
  const locator = builders[descriptor.strategy]();
  return descriptor.visibleOnly ? locator.filter({ visible: true }) : locator;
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
  };
  return tiers[kind];
}

export interface TargetQuery {
  kind: TargetKind;
  name: string;
  timeoutMs: number;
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

async function findFirstMatchingTier(page: Page, tiers: ResolvedLocator[][]): Promise<TierMatch> {
  for (const [tier, descriptors] of tiers.entries()) {
    const counts = await Promise.all(descriptors.map((descriptor) => buildLocator(page, descriptor).count()));
    const count = counts.reduce((total, entry) => total + entry, 0);
    if (count > 0) {
      return { tier, count, descriptor: descriptors[counts.findIndex((entry) => entry > 0)] };
    }
  }
  return { tier: 0, count: 0 };
}

export async function resolveTarget(page: Page, query: TargetQuery): Promise<ResolvedTarget> {
  const tiers = buildTiers(query.kind, query.name);
  const startedAt = performance.now();
  const grace = Math.min(FALLBACK_TIER_GRACE_MS, query.timeoutMs / 2);
  let lastCount = 0;
  while (performance.now() - startedAt < query.timeoutMs) {
    const match = await findFirstMatchingTier(page, tiers).catch(() => ({ tier: 0, count: 0, descriptor: undefined }));
    lastCount = match.count;
    const tierIsTrusted = match.tier === 0 || performance.now() - startedAt >= grace;
    if (match.count === 1 && match.descriptor && tierIsTrusted) {
      return { locator: buildLocator(page, match.descriptor), descriptor: match.descriptor };
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  const problem = lastCount > 1 ? `${lastCount} visible elements match` : "no visible element matches";
  throw new AuthoredTestError(`${problem} "${query.name}" for ${query.kind} (waited ${query.timeoutMs} ms)`);
}
