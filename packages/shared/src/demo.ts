import type { Role } from "./vocabulary.js";

/** The demo accounts' password. Public on purpose: the sign-in page uses it for its demo buttons. */
export const DEMO_PASSWORD = "sitequote-demo-2026";

export const DEMO_EMAILS: Record<Role, string> = {
  owner: "owner@sitequote.example",
  manager: "manager@sitequote.example",
  estimator: "estimator@sitequote.example",
};

/** The API's 403 messages for demo accounts; the web app translates them. */
export const DEMO_REFUSED = "Demo accounts cannot do this";
export const DEMO_LIMIT_REACHED = "Demo limit reached";
