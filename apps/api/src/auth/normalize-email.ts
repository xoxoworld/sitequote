/** The form every email is stored and looked up in: trimmed, Unicode NFC, lowercase. */
export function normalizeEmail(raw: string): string {
  return raw.trim().normalize('NFC').toLowerCase();
}
