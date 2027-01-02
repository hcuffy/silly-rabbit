export type CharterStep = { kind: "navigate"; path: string } | { kind: "clickFirstLink" } | { kind: "visitMentionedLinks"; charter: string };

export interface CharterPlan {
  name: string;
  steps: CharterStep[];
}
