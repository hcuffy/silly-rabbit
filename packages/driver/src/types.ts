export type CharterStep = { kind: "navigate"; path: string } | { kind: "clickFirstLink" } | { kind: "visitMentionedLinks"; charter: string };

export interface CharterPlan {
  name: string;
  steps: CharterStep[];
}

export interface CharterIntent {
  routes: string[];
  negatedRoutes: string[];
  negatedPhrases: string[];
  rejectedRoutes: string[];
}
