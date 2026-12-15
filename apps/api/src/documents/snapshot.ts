import { z } from 'zod';

/** The acceptance snapshot as stored in quote_snapshots.data (written at accept, never changed). */
const snapshotSchema = z.object({
  quoteNumber: z.string(),
  versionNo: z.number().int().positive(),
  companyName: z.string(),
  customer: z.object({
    name: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
  }),
  region: z.string(),
  category: z.string(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(
    z.object({
      position: z.number().int(),
      name: z.string(),
      spec: z.string().nullable(),
      unit: z.string(),
      quantity: z.string(),
      unitPrice: z.number().int(),
      amount: z.number().int(),
      note: z.string().nullable(),
    }),
  ),
  subtotal: z.number().int(),
  vat: z.number().int(),
  total: z.number().int(),
  acceptedAt: z.iso.datetime(),
});

export type SnapshotData = z.infer<typeof snapshotSchema>;

/** Reads a stored snapshot; throws when it does not have the expected shape. */
export function parseSnapshot(json: unknown): SnapshotData {
  return snapshotSchema.parse(json);
}
