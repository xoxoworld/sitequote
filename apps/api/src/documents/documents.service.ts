import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PdfState } from '@sitequote/shared';
import { StorageService } from '../storage/storage.service.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { renderQuotePdf } from './quote-pdf.js';
import { parseSnapshot } from './snapshot.js';

export type PdfFile = { body: Buffer; filename: string; asciiFilename: string };

/** The accepted version's PDF: rendered by the queue from the snapshot, stored, served. */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly storage: StorageService,
  ) {}

  /**
   * Renders and stores the PDF (the queue job). The key is fixed per version, so a job that runs
   * again overwrites the same object; the first ready time is kept.
   */
  async generate(tenantId: string, versionId: string): Promise<void> {
    const db = this.tenantDb.for(tenantId);
    const snapshot = await db.quoteSnapshot.findFirst({ where: { versionId } });
    if (!snapshot || snapshot.pdfKey) return;
    const key = this.storage.keyFor('pdf', tenantId, `${versionId}.pdf`);
    const pdf = await renderQuotePdf(parseSnapshot(snapshot.data));
    await this.storage.put(key, pdf, 'application/pdf');
    await db.quoteSnapshot.updateMany({
      where: { versionId, pdfKey: null },
      data: { pdfKey: key, pdfReadyAt: new Date() },
    });
  }

  /** 404 when the version was never accepted, 409 while the file is not stored yet. */
  async download(tenantId: string, versionId: string): Promise<PdfFile> {
    const db = this.tenantDb.for(tenantId);
    const snapshot = await db.quoteSnapshot.findFirst({ where: { versionId } });
    if (!snapshot) throw new NotFoundException();
    const body = snapshot.pdfKey
      ? await this.storage.get(snapshot.pdfKey)
      : null;
    if (!body) throw new ConflictException('PDF is being prepared');
    const { quoteNumber, versionNo } = parseSnapshot(snapshot.data);
    return {
      body,
      filename: `${quoteNumber}-${versionNo}판.pdf`,
      asciiFilename: `${quoteNumber}-v${versionNo}.pdf`,
    };
  }
}

/** The PDF state for a version, in the caller's scope. */
export async function pdfState(
  db: Pick<TenantTx, 'quoteSnapshot'>,
  versionId: string,
): Promise<PdfState> {
  const snapshot = await db.quoteSnapshot.findFirst({
    where: { versionId },
    select: { pdfKey: true },
  });
  return !snapshot ? 'none' : snapshot.pdfKey ? 'ready' : 'preparing';
}

/** Content-Disposition for a download: ASCII fallback plus the Korean name (RFC 6266). */
export function attachment(file: PdfFile): string {
  return `attachment; filename="${file.asciiFilename}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`;
}
