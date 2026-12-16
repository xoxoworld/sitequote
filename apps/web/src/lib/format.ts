const WON = new Intl.NumberFormat("ko-KR");
const DATE = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
const DATE_TIME = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatWon(n: number): string {
  return `${WON.format(n)}원`;
}

/** Stored digits → how people write them: 010-1234-5678, 02-123-4567, 031-123-4567. */
export function formatPhone(digits: string): string {
  if (digits.startsWith("02")) {
    if (digits.length === 9)
      return `02-${digits.slice(2, 5)}-${digits.slice(5)}`;
    if (digits.length === 10)
      return `02-${digits.slice(2, 6)}-${digits.slice(6)}`;
    return digits;
  }
  if (digits.length === 11)
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10)
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

/** 2026. 12. 13. (Seoul) */
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

/** 2026. 12. 13. 14:05 (Seoul) */
export function formatDateTime(iso: string): string {
  return DATE_TIME.format(new Date(iso));
}

const ISO_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 2026-12-13 (the Seoul calendar date) */
export function formatIsoDate(iso: string): string {
  return ISO_DATE.format(new Date(iso));
}
