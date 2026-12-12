import { QUOTE_STATUSES, ROLES } from '@sitequote/shared';
import { QuoteStatus, Role } from '../generated/prisma/enums.js';

describe('shared vocabulary', () => {
  it('shared statuses match the database enum', () => {
    expect([...QUOTE_STATUSES]).toEqual(Object.values(QuoteStatus));
  });

  it('shared roles match the database enum', () => {
    expect([...ROLES]).toEqual(Object.values(Role));
  });
});
