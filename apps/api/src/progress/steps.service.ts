import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ProgressView,
  PublicProgressView,
  StepView,
} from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { AuditService } from '../audit/audit.service.js';
import { DemoLimitsService } from '../demo/demo-limits.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { StorageService } from '../storage/storage.service.js';
import { isoDate } from '../quotes/quote-views.js';
import { isCalendarDate } from '../quotes/quote-number.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { groupStepAmounts } from './group-steps.js';
import { queuePhotoDelete } from './photos.service.js';
import {
  closesAt,
  progressView,
  publicProgressView,
  stepView,
} from './progress-views.js';
import { applyStepPatch } from './step-rules.js';
import type { PatchStepDto } from './steps.dto.js';

const RENAME_WHILE_SENT =
  '고객이 변경 견적을 검토하는 동안에는 공정 이름을 바꿀 수 없습니다.';
const NOT_ACCEPTED = 'Progress is only for an accepted quote';
const STEP_ORDER = [
  { position: 'asc' as const },
  { createdAt: 'asc' as const },
];
const WITH_PHOTOS = {
  photos: {
    orderBy: { createdAt: 'asc' as const },
    select: { id: true, state: true, createdAt: true },
  },
};

/** Construction steps of accepted versions (spec stage 6). */
@Injectable()
export class StepsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly outbox: OutboxService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly demoLimits: DemoLimitsService,
  ) {}

  /** The version's starting steps, written in the acceptance's transaction. */
  async createForAcceptance(
    tx: TenantTx,
    tenantId: string,
    versionId: string,
  ): Promise<void> {
    const items = await tx.quoteItem.findMany({
      where: { versionId },
      orderBy: { position: 'asc' },
      select: { name: true, amount: true },
    });
    const steps = groupStepAmounts(items);
    if (steps.length === 0) return;
    await tx.progressStep.createMany({
      data: steps.map(({ name, amount }, position) => ({
        tenantId,
        versionId,
        position,
        name,
        contractAmount: amount,
      })),
    });
  }

  /** The customer's view of an accepted version's progress. */
  async forCustomer(
    tenantId: string,
    version: { id: string; progressCompletedAt: Date | null },
  ): Promise<PublicProgressView<Date>> {
    const steps = await this.tenantDb.for(tenantId).progressStep.findMany({
      where: { versionId: version.id },
      orderBy: STEP_ORDER,
      include: WITH_PHOTOS,
    });
    return publicProgressView(version, steps);
  }

  /** The quote's accepted version and its steps; 404 when nothing was accepted. */
  async get(actor: Principal, quoteId: string): Promise<ProgressView<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    const version = await db.quoteVersion.findFirst({
      where: { quoteId, status: 'accepted' },
    });
    if (!version) throw new NotFoundException();
    return this.read(db, version.id);
  }

  async add(
    actor: Principal,
    quoteId: string,
    name: string,
  ): Promise<StepView<Date>> {
    await this.demoLimits.assertBelow(actor, 'step');
    return this.write(actor.tenantId, async (tx) => {
      const versionId = await this.lockAccepted(tx, quoteId);
      const last = await tx.progressStep.findFirst({
        where: { versionId },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      const step = await tx.progressStep.create({
        data: {
          tenantId: actor.tenantId,
          versionId,
          position: (last?.position ?? -1) + 1,
          name,
          updatedById: actor.id,
        },
        include: WITH_PHOTOS,
      });
      await this.audit.record(tx, actor, 'progress.step_added', step.id, {
        quoteId,
      });
      await this.syncCompletion(tx, actor.tenantId, versionId);
      return stepView(step);
    });
  }

  async patch(
    actor: Principal,
    stepId: string,
    dto: PatchStepDto,
  ): Promise<StepView<Date>> {
    if (dto.name !== undefined && actor.role === 'estimator') {
      throw new ForbiddenException('Only owner, manager may rename a step');
    }
    return this.write(actor.tenantId, async (tx) => {
      const current = await this.lockStep(tx, stepId);
      const startDate = pickDate(dto.startDate, current.startDate);
      const endDate = pickDate(dto.endDate, current.endDate);
      if (startDate && endDate && startDate > endDate) {
        throw new BadRequestException('startDate must not be after endDate');
      }
      // The change's lines name their steps, and acceptance matches them by that name (stage 11).
      if (dto.name !== undefined && dto.name !== current.name) {
        const sent = await tx.contractChange.findFirst({
          where: { versionId: current.versionId, status: 'sent' },
          select: { id: true },
        });
        if (sent) throw new ConflictException(RENAME_WHILE_SENT);
      }
      const next = applyStepPatch(current, dto);
      if (next === 'percent_not_in_progress') {
        throw new BadRequestException(
          'percent can be set only while the step is in progress',
        );
      }
      const step = await tx.progressStep.update({
        where: { id: stepId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.memo !== undefined && { memo: dto.memo }),
          startDate: toDate(startDate),
          endDate: toDate(endDate),
          status: next.status,
          percent: next.percent,
          // Saving the progress is the staff's answer to "the amount changed" (stage 11).
          ...((dto.percent !== undefined || dto.status !== undefined) && {
            amountChangedAt: null,
          }),
          updatedById: actor.id,
        },
        include: WITH_PHOTOS,
      });
      await this.syncCompletion(tx, actor.tenantId, current.versionId);
      return stepView(step);
    });
  }

  async remove(actor: Principal, stepId: string): Promise<void> {
    await this.write(actor.tenantId, async (tx) => {
      const step = await this.lockStep(tx, stepId);
      // Billing claims are figured from step amounts; they must keep adding up to the subtotal.
      if (step.contractAmount > 0n)
        throw new ConflictException('금액이 있는 공정은 지울 수 없습니다');
      const photos = await tx.stepPhoto.findMany({
        where: { stepId },
        select: { id: true },
      });
      await tx.progressStep.delete({ where: { id: stepId } });
      for (const p of photos) {
        await queuePhotoDelete(this.outbox, this.storage, tx, {
          tenantId: actor.tenantId,
          versionId: step.versionId,
          photoId: p.id,
        });
      }
      await this.syncCompletion(tx, actor.tenantId, step.versionId);
    });
  }

  /** Every step id of the version in a new order; a different set (stale page) is 409. */
  async reorder(
    actor: Principal,
    quoteId: string,
    stepIds: string[],
  ): Promise<ProgressView<Date>> {
    const db = this.tenantDb.for(actor.tenantId);
    const versionId = await db.$transaction(async (tx) => {
      const versionId = await this.lockAccepted(tx, quoteId);
      const current = await tx.progressStep.findMany({
        where: { versionId },
        select: { id: true },
      });
      const given = new Set(stepIds);
      const same =
        given.size === stepIds.length &&
        given.size === current.length &&
        current.every((s) => given.has(s.id));
      if (!same) {
        throw new ConflictException('The steps changed; reload and try again');
      }
      for (const [position, id] of stepIds.entries()) {
        await tx.progressStep.update({ where: { id }, data: { position } });
      }
      return versionId;
    });
    return this.read(db, versionId);
  }

  /**
   * Keeps the version's completion time true: set while every step (at least one) is done,
   * cleared otherwise. The first completion ever also writes the customer's email (when there
   * is an address then); later ones never do. Runs last in every step write, under the version
   * lock, so two writers cannot both see themselves finishing the job.
   */
  async syncCompletion(
    tx: TenantTx,
    tenantId: string,
    versionId: string,
  ): Promise<void> {
    const [all, done, version] = await Promise.all([
      tx.progressStep.count({ where: { versionId } }),
      tx.progressStep.count({ where: { versionId, status: 'done' } }),
      tx.quoteVersion.findFirstOrThrow({
        where: { id: versionId },
        select: {
          progressCompletedAt: true,
          progressFirstCompletedAt: true,
          progressClosedAt: true,
          quote: { select: { request: { select: { customerEmail: true } } } },
        },
      }),
    ]);
    const complete = all > 0 && all === done;
    if (!complete) {
      if (version.progressCompletedAt) {
        // Reopened after the link's 90 days ran out (nobody recorded the closure yet, e.g. the
        // server slept): the link closed then, and stays closed.
        const closes = closesAt(version.progressCompletedAt)!;
        const overdue = !version.progressClosedAt && closes <= new Date();
        await tx.quoteVersion.update({
          where: { id: versionId },
          data: {
            progressCompletedAt: null,
            ...(overdue && { progressClosedAt: new Date() }),
          },
        });
      }
      return;
    }
    if (version.progressCompletedAt) return;
    const now = new Date();
    const first = !version.progressFirstCompletedAt;
    await tx.quoteVersion.update({
      where: { id: versionId },
      data: {
        progressCompletedAt: now,
        ...(first && { progressFirstCompletedAt: now }),
      },
    });
    if (first && version.quote.request.customerEmail) {
      await this.outbox.add(tx, {
        tenantId,
        kind: 'progress_complete_email',
        versionId,
        dedupeKey: 'once',
        payload: {},
      });
    }
  }

  /** A step write: one transaction, then the outbox is told at once (a completion email). */
  private async write<T>(
    tenantId: string,
    fn: (tx: TenantTx) => Promise<T>,
  ): Promise<T> {
    const result = await this.tenantDb.for(tenantId).$transaction(fn);
    this.outbox.kick();
    return result;
  }

  private async read(
    db: Pick<TenantTx, 'quoteVersion' | 'progressStep'>,
    versionId: string,
  ): Promise<ProgressView<Date>> {
    const [version, steps] = await Promise.all([
      db.quoteVersion.findFirstOrThrow({ where: { id: versionId } }),
      db.progressStep.findMany({
        where: { versionId },
        orderBy: STEP_ORDER,
        include: WITH_PHOTOS,
      }),
    ]);
    return progressView(version, steps);
  }

  /** Locks the quote's accepted version: 404 for an unknown quote, 409 when none is accepted. */
  private async lockAccepted(tx: TenantTx, quoteId: string): Promise<string> {
    const quote = await tx.quote.findFirst({
      where: { id: quoteId },
      select: {
        versions: { where: { status: 'accepted' }, select: { id: true } },
      },
    });
    if (!quote) throw new NotFoundException();
    const versionId = quote.versions[0]?.id;
    if (!versionId) throw new ConflictException(NOT_ACCEPTED);
    const locked = await this.tenantDb.lockVersion(tx, versionId);
    if (locked?.status !== 'accepted')
      throw new ConflictException(NOT_ACCEPTED);
    return versionId;
  }

  /** Locks the step's version and returns the step as it is under the lock. */
  private async lockStep(tx: TenantTx, stepId: string) {
    const found = await tx.progressStep.findFirst({
      where: { id: stepId },
      select: { versionId: true },
    });
    if (!found) throw new NotFoundException();
    const locked = await this.tenantDb.lockVersion(tx, found.versionId);
    if (locked?.status !== 'accepted')
      throw new ConflictException(NOT_ACCEPTED);
    const step = await tx.progressStep.findFirst({ where: { id: stepId } });
    if (!step) throw new NotFoundException();
    return step;
  }
}

/** The date after a patch, as YYYY-MM-DD: undefined keeps, null clears. */
function pickDate(
  given: string | null | undefined,
  current: Date | null,
): string | null {
  if (given === undefined) return current ? isoDate(current) : null;
  if (given !== null && !isCalendarDate(given)) {
    throw new BadRequestException(`${given} is not a date`);
  }
  return given;
}

const toDate = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
