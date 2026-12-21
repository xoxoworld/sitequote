import {
  expiryReminderEmail,
  linkEmail,
  progressCompleteEmail,
  contractChangeEmail,
} from './templates.js';

const base = {
  companyName: '자연건축',
  customerName: '홍길동',
  quoteNumber: 'Q-2027-0012',
  validUntil: '2027-01-31',
  linkUrl: 'https://sitequote.example/q/abc',
};

describe('email templates', () => {
  it('link email names the company, number, validity and link', () => {
    const m = linkEmail(base);
    expect(m.subject).toBe('[자연건축] 견적서 Q-2027-0012를 보내드립니다');
    for (const part of ['홍길동', 'Q-2027-0012', '2027-01-31', base.linkUrl]) {
      expect(m.text).toContain(part);
      expect(m.html).toContain(part);
    }
  });

  it('customer name with <script> is escaped in html', () => {
    const m = linkEmail({ ...base, customerName: '<script>x</script>' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
  });

  it('expiry reminder says the quote ends on its validity date', () => {
    const m = expiryReminderEmail(base);
    expect(m.subject).toBe(
      '[자연건축] 견적서 Q-2027-0012의 유효기간이 3일 남았습니다',
    );
    expect(m.text).toContain('2027-01-31');
    expect(m.html).toContain(base.linkUrl);
  });
});

describe('progress complete email', () => {
  it('names the job, the link, the closing date and that it can move', () => {
    const m = progressCompleteEmail({ ...base, closesOn: '2027-04-10' });
    expect(m.subject).toBe('[자연건축] Q-2027-0012 공사가 완료되었습니다');
    for (const part of [
      '홍길동',
      '2027-04-10',
      '공정이 다시 진행되면 닫히는 날짜가 늦춰집니다.',
      base.linkUrl,
    ]) {
      expect(m.text).toContain(part);
      expect(m.html).toContain(part);
    }
    expect(m.html).toContain('진행 상황 보기');
  });
});

describe('contract change email', () => {
  it('names the change and asks the customer to decide on the link', () => {
    const m = contractChangeEmail({
      ...base,
      changeNo: 2,
      title: '욕실 타일 <고급형>',
    });
    expect(m.subject).toBe(
      '[자연건축] 견적서 Q-2027-0012의 계약 변경 2번을 확인해 주세요',
    );
    expect(m.text).toContain('욕실 타일 <고급형>');
    expect(m.text).toContain(base.linkUrl);
    expect(m.html).toContain('욕실 타일 &lt;고급형&gt;');
  });
});
