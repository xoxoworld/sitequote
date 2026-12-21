/**
 * The steps an accepted quote starts with: one per trade name (공종명), in the order the names
 * first appear. Names are trimmed and must match exactly; staff merge near-duplicates by hand.
 */
export function groupSteps(itemNames: string[]): string[] {
  return [...new Set(itemNames.map((n) => n.trim()))];
}

/** groupSteps with each trade's supply amount summed: what the step is worth in billing. */
export function groupStepAmounts(
  items: { name: string; amount: bigint }[],
): { name: string; amount: bigint }[] {
  const sums = new Map<string, bigint>();
  for (const i of items) {
    const name = i.name.trim();
    sums.set(name, (sums.get(name) ?? 0n) + i.amount);
  }
  return [...sums].map(([name, amount]) => ({ name, amount }));
}
