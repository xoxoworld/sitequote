export type QuoteEmailInput = {
  companyName: string;
  customerName: string;
  quoteNumber: string;
  /** YYYY-MM-DD */
  validUntil: string;
  linkUrl: string;
};

export type RenderedEmail = { subject: string; text: string; html: string };

const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

function render(
  subject: string,
  lines: string[],
  linkUrl: string,
): RenderedEmail {
  const text = [...lines, '', linkUrl].join('\n');
  const html = [
    ...lines.map((l) => `<p>${escape(l)}</p>`),
    `<p><a href="${escape(linkUrl)}">견적서 보기</a><br>${escape(linkUrl)}</p>`,
  ].join('\n');
  return { subject, text, html };
}

/** Sent with the link when a version goes to the customer. */
export function linkEmail(q: QuoteEmailInput): RenderedEmail {
  return render(
    `[${q.companyName}] 견적서 ${q.quoteNumber}를 보내드립니다`,
    [
      `${q.customerName}님, 안녕하세요. ${q.companyName}입니다.`,
      `요청하신 공사의 견적서 ${q.quoteNumber}를 보내드립니다.`,
      `아래 링크에서 내용을 확인하시고 승인, 수정 요청 또는 거절을 선택해 주세요. 로그인은 필요 없습니다.`,
      `유효기간: ${q.validUntil}까지`,
    ],
    q.linkUrl,
  );
}

/** Three days before a sent version's validity ends. */
export function expiryReminderEmail(q: QuoteEmailInput): RenderedEmail {
  return render(
    `[${q.companyName}] 견적서 ${q.quoteNumber}의 유효기간이 3일 남았습니다`,
    [
      `${q.customerName}님, 안녕하세요. ${q.companyName}입니다.`,
      `보내드린 견적서 ${q.quoteNumber}는 ${q.validUntil}까지 유효합니다.`,
      `기간이 지나면 이 링크로는 승인할 수 없습니다. 아래 링크에서 확인해 주세요.`,
    ],
    q.linkUrl,
  );
}
