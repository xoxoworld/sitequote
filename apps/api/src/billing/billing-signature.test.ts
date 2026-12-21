import { signBilling } from './billing-signature.js';

describe('signBilling', () => {
  it('matches the billing service’s own test vector', () => {
    expect(
      signBilling(
        'k'.repeat(32),
        1700000000,
        'POST',
        '/internal/v1/claims',
        '{}',
      ),
    ).toBe('8d8f7ae8c5619e62828c1af0f29f04b31ff9bd493b254b33950a56194912902c');
  });
});
