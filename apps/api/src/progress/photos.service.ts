import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { StepPhotoView } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { DemoLimitsService } from '../demo/demo-limits.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { StorageService } from '../storage/storage.service.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { isTooManyPixels, sniffImage } from './image.js';

/** Photos one step may hold. */
export const MAX_PHOTOS_PER_STEP = 30;
export const PHOTO_SIZES = ['original', 'view', 'thumb'] as const;
export type PhotoSize = (typeof PHOTO_SIZES)[number];

const NOT_ACCEPTED = 'Progress is only for an accepted quote';

/** Where each size of a photo is stored; the keys are fixed by the photo, so a delete knows them all. */
export function photoKeys(
  storage: StorageService,
  tenantId: string,
  photoId: string,
): Record<PhotoSize, string> {
  return {
    original: storage.keyFor('photos', tenantId, photoId, 'original'),
    view: storage.keyFor('photos', tenantId, photoId, 'view.webp'),
    thumb: storage.keyFor('photos', tenantId, photoId, 'thumb.webp'),
  };
}

/** The outbox row that removes a deleted photo's files (the photo row is already gone). */
export async function queuePhotoDelete(
  outbox: OutboxService,
  storage: StorageService,
  tx: TenantTx,
  p: { tenantId: string; versionId: string; photoId: string },
): Promise<void> {
  await outbox.add(tx, {
    tenantId: p.tenantId,
    kind: 'step_photo_delete',
    versionId: p.versionId,
    dedupeKey: p.photoId,
    payload: {
      photoId: p.photoId,
      keys: Object.values(photoKeys(storage, p.tenantId, p.photoId)),
    },
  });
}

/** Step photos: the original is kept as sent; the queue makes the sizes people look at. */
@Injectable()
export class PhotosService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly storage: StorageService,
    private readonly outbox: OutboxService,
    private readonly demoLimits: DemoLimitsService,
  ) {}

  async upload(
    actor: Principal,
    stepId: string,
    bytes: Buffer,
  ): Promise<StepPhotoView<Date>> {
    const contentType = sniffImage(bytes);
    if (!contentType) {
      throw new UnsupportedMediaTypeException(
        'A photo must be a JPEG, PNG or WebP image',
      );
    }
    if (await isTooManyPixels(bytes)) {
      throw new PayloadTooLargeException('A photo may have 25 megapixels');
    }
    await this.demoLimits.assertBelow(actor, 'photo');
    const photoId = crypto.randomUUID();
    const keys = photoKeys(this.storage, actor.tenantId, photoId);
    // A cheap check first, so an unknown step never touches storage. The original is stored
    // before the transaction: a slow put must not hold the version lock (or outlive the
    // transaction's time limit). The checks are repeated under the lock; a refusal there
    // deletes what was stored.
    const exists = await this.tenantDb
      .for(actor.tenantId)
      .progressStep.count({ where: { id: stepId } });
    if (!exists) throw new NotFoundException();
    let stored = false;
    try {
      await this.storage.put(keys.original, bytes, contentType);
      stored = true;
      const photo = await this.tenantDb
        .for(actor.tenantId)
        .$transaction(async (tx) => {
          const step = await tx.progressStep.findFirst({
            where: { id: stepId },
            select: { versionId: true },
          });
          if (!step) throw new NotFoundException();
          const locked = await this.tenantDb.lockVersion(tx, step.versionId);
          if (locked?.status !== 'accepted') {
            throw new ConflictException(NOT_ACCEPTED);
          }
          // The step may have been deleted while this request waited for the lock.
          const count = await tx.stepPhoto.count({ where: { stepId } });
          if (!(await tx.progressStep.count({ where: { id: stepId } }))) {
            throw new NotFoundException();
          }
          if (count >= MAX_PHOTOS_PER_STEP) {
            throw new ConflictException(
              `A step holds at most ${MAX_PHOTOS_PER_STEP} photos`,
            );
          }
          const created = await tx.stepPhoto.create({
            data: {
              id: photoId,
              tenantId: actor.tenantId,
              stepId,
              contentType,
              originalKey: keys.original,
              createdById: actor.id,
            },
            select: { id: true, state: true, createdAt: true },
          });
          await this.outbox.add(tx, {
            tenantId: actor.tenantId,
            kind: 'step_photo',
            versionId: step.versionId,
            dedupeKey: photoId,
            payload: { photoId },
          });
          return created;
        });
      this.outbox.kick();
      return photo;
    } catch (err) {
      if (stored) await this.storage.delete(keys.original).catch(() => {});
      throw err;
    }
  }

  /** Removes the photo now; its files go in the queue. */
  async remove(actor: Principal, photoId: string): Promise<void> {
    await this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const photo = await tx.stepPhoto.findFirst({
        where: { id: photoId },
        select: { step: { select: { versionId: true } } },
      });
      if (!photo) throw new NotFoundException();
      await this.tenantDb.lockVersion(tx, photo.step.versionId);
      const { count } = await tx.stepPhoto.deleteMany({
        where: { id: photoId },
      });
      if (count === 0) throw new NotFoundException();
      await queuePhotoDelete(this.outbox, this.storage, tx, {
        tenantId: actor.tenantId,
        versionId: photo.step.versionId,
        photoId,
      });
    });
    this.outbox.kick();
  }

  /** One size of a photo, for staff. The rendered sizes exist once the queue made them. */
  async file(
    tenantId: string,
    photoId: string,
    size: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    if (!(PHOTO_SIZES as readonly string[]).includes(size)) {
      throw new BadRequestException(
        `size must be one of ${PHOTO_SIZES.join(', ')}`,
      );
    }
    const photo = await this.tenantDb.for(tenantId).stepPhoto.findFirst({
      where: { id: photoId },
    });
    if (!photo) throw new NotFoundException();
    return this.read(photo, size as PhotoSize);
  }

  /** The stored bytes of a size: 409 while the queue is still making it, 404 when it could not. */
  async read(
    photo: {
      state: 'processing' | 'ready' | 'failed';
      contentType: string;
      originalKey: string;
      viewKey: string | null;
      thumbKey: string | null;
    },
    size: PhotoSize,
  ): Promise<{ body: Buffer; contentType: string }> {
    const key =
      size === 'original'
        ? photo.originalKey
        : size === 'view'
          ? photo.viewKey
          : photo.thumbKey;
    if (size !== 'original') {
      if (photo.state === 'processing') {
        throw new ConflictException('The photo is still being prepared');
      }
      if (photo.state === 'failed' || !key) throw new NotFoundException();
    }
    const body = await this.storage.get(key!);
    if (!body) throw new NotFoundException();
    return {
      body,
      contentType: size === 'original' ? photo.contentType : 'image/webp',
    };
  }
}
