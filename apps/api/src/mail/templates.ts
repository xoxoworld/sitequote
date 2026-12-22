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
  linkLabel = '견적서 보기',
): RenderedEmail {
  const text = [...lines, '', linkUrl].join('\n');
  const html = [
    ...lines.map((l) => `<p>${escape(l)}</p>`),
    `<p><a href="${escape(linkUrl)}">${escape(linkLabel)}</a><br>${escape(linkUrl)}</p>`,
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

/** Once, the first time every step of an accepted job is done. */
export function progressCompleteEmail(
  q: QuoteEmailInput & { closesOn: string },
): RenderedEmail {
  return render(
    `[${q.companyName}] ${q.quoteNumber} 공사가 완료되었습니다`,
    [
      `${q.customerName}님, 안녕하세요. ${q.companyName}입니다.`,
      `견적서 ${q.quoteNumber}의 모든 공정이 완료되었습니다. 함께해 주셔서 감사합니다.`,
      `아래 링크에서 공정별 진행 기록과 사진을 ${q.closesOn}까지 보실 수 있습니다.`,
      '공정이 다시 진행되면 닫히는 날짜가 늦춰집니다.',
    ],
    q.linkUrl,
    '진행 상황 보기',
  );
}

/** A contract change sent to the customer (stage 11): they decide on the same link. */
export function contractChangeEmail(
  q: QuoteEmailInput & { changeNo: number; title: string },
): RenderedEmail {
  return render(
    `[${q.companyName}] 견적서 ${q.quoteNumber}의 계약 변경 ${q.changeNo}번을 확인해 주세요`,
    [
      `${q.customerName}님, 안녕하세요. ${q.companyName}입니다.`,
      `진행 중인 공사의 계약 변경을 보내드립니다: ${q.title}`,
      '아래 링크에서 바뀌는 공종과 금액을 확인하시고 승인 또는 거절을 선택해 주세요. 로그인은 필요 없습니다.',
    ],
    q.linkUrl,
    '계약 변경 보기',
  );
}
