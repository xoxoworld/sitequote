import { maskInquiry, maskName, maskPhone, maskText } from './mask.js';

describe('maskName', () => {
  it.each([
    ['홍길동', '홍*동'],
    ['남궁민수', '남**수'],
    ['홍길', '홍*'],
    ['홍', '*'],
  ])('%s', (name, masked) => expect(maskName(name)).toBe(masked));
});

describe('maskPhone', () => {
  it('keeps the first 3 and the last 4 digits', () => {
    expect(maskPhone('01012345678')).toBe('010****5678');
    expect(maskPhone('0212345678')).toBe('021***5678');
  });
});

describe('maskText', () => {
  it('masks phone numbers however they are spaced', () => {
    expect(maskText('연락은 010-1234-5678 로')).toBe('연락은 [가림] 로');
    expect(maskText('010 1234 5678')).toBe('[가림]');
    expect(maskText('01012345678번')).toBe('[가림]번');
  });

  it("masks phone numbers written with dots, brackets, dashes of other widths or full-width digits", () => {
    expect(maskText("010.1234.5678 로")).toBe("[가림] 로");
    expect(maskText("번호 (010)1234-5678")).toBe("번호 [가림]");
    expect(maskText("010\u20131234\u20135678")).toBe("[가림]");
    expect(maskText("０１０-１２３４-５６７８")).toBe("[가림]");
  });

  it('masks emails', () => {
    expect(maskText('메일 a.b@c.co.kr 주세요')).toBe('메일 [가림] 주세요');
  });

  it('leaves ordinary numbers alone', () => {
    const text = '30평 아파트, 2026-12-18 시작, 예산 2,000,000원';
    expect(maskText(text)).toBe(text);
  });
});

describe('maskInquiry', () => {
  it('masks every personal field and drops the email', () => {
    expect(
      maskInquiry({
        customerName: '홍길동',
        customerPhone: '01012345678',
        customerEmail: 'a@b.co',
        description: '010-1234-5678 연락 주세요',
      }),
    ).toEqual({
      customerName: '홍*동',
      customerPhone: '010****5678',
      customerEmail: null,
      description: '[가림] 연락 주세요',
    });
  });
});
