import { BadRequestException, ConflictException } from '@nestjs/common';
import { changeTotals, type Contract } from '@sitequote/shared';

export const DUPLICATE_STEPS = '같은 이름의 금액 있는 공정이 둘 이상입니다';
export const BELOW_ZERO = '공종 금액이 0보다 작아집니다';
export const NO_SUPPLY = '계약 공급가액이 0원이 됩니다';
export const BELOW_DEPOSIT = '계약 총액이 받은 계약금보다 작아집니다';

export type MatchedLine = {
  stepId: string | null;
  name: string;
  amountAfter: bigint;
};

/**
 * The step each line changes (spec "공종 맞추기"): the priced step of that trimmed name, else a
 * 0-won step of that name (staff added it), else a new step (stepId null).
 */
export function matchSteps(
  steps: { id: string; name: string; contractAmount: bigint }[],
  lines: { name: string; amount: bigint }[],
): MatchedLine[] {
  return lines.map((line) => {
    const name = line.name.trim();
    const same = steps.filter((s) => s.name.trim() === name);
    const priced = same.filter((s) => s.contractAmount > 0n);
    if (priced.length > 1) throw new BadRequestException(DUPLICATE_STEPS);
    const step = priced[0] ?? same[0];
    return {
      stepId: step?.id ?? null,
      name,
      amountAfter: (step?.contractAmount ?? 0n) + line.amount,
    };
  });
}

/** The checks on every save, submit and send (400); returns the new contract. */
export function checkAmounts(
  contract: Contract,
  matched: MatchedLine[],
  lines: { amount: bigint }[],
  depositReceived: bigint,
) {
  if (matched.some((m) => m.amountAfter < 0n))
    throw new BadRequestException(BELOW_ZERO);
  const totals = changeTotals(contract, lines);
  if (totals.supplyAfter <= 0n) throw new BadRequestException(NO_SUPPLY);
  if (totals.totalAfter < depositReceived)
    throw new BadRequestException(BELOW_DEPOSIT);
  return totals;
}

export const BELOW_CLAIMED =
  '변경 후 공종 금액이 이미 청구한 금액보다 작습니다.';
export const DEPOSIT_LEFT =
  '남은 계약 금액이 아직 차감하지 않은 계약금보다 작아집니다.';

/**
 * The send-time checks against billing's rounds (409): no trade below what its latest valid
 * round claimed, and enough of the contract left for the deposit still to deduct (billing 11a
 * refuses both, so an accepted change could otherwise block every later claim).
 */
export function checkClaims(
  claims: {
    status: string;
    gross: number;
    depositDeduction: number;
    lines: { stepId: string; cumulativeSupply: number }[];
  }[],
  matched: MatchedLine[],
  totalAfter: bigint,
  depositHeld: bigint,
): void {
  const valid = claims.filter((c) => c.status !== 'canceled');
  const latest = new Map(
    valid.at(-1)?.lines.map((l) => [l.stepId, BigInt(l.cumulativeSupply)]) ??
      [],
  );
  for (const m of matched)
    if (m.stepId && m.amountAfter < (latest.get(m.stepId) ?? 0n))
      throw new ConflictException(BELOW_CLAIMED);
  const gross = valid.reduce((s, c) => s + BigInt(c.gross), 0n);
  const deducted = valid.reduce((s, c) => s + BigInt(c.depositDeduction), 0n);
  if (totalAfter - gross < depositHeld - deducted)
    throw new ConflictException(DEPOSIT_LEFT);
}
