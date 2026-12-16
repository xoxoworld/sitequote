/**
 * The steps an accepted quote starts with: one per trade name (공종명), in the order the names
 * first appear. Names are trimmed and must match exactly; staff merge near-duplicates by hand.
 */
export function groupSteps(itemNames: string[]): string[] {
  return [...new Set(itemNames.map((n) => n.trim()))];
}
