import { createOutageLogger } from './outage-logger.js';

describe('createOutageLogger', () => {
  it('warns once per outage', () => {
    const warn = vi.fn();
    const logger = createOutageLogger(warn);
    logger.onError(new Error('a'));
    logger.onError(new Error('b'));
    logger.onError(new Error('c'));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('warns again after a recovery', () => {
    const warn = vi.fn();
    const logger = createOutageLogger(warn);
    logger.onError(new Error('a'));
    logger.onReady();
    logger.onError(new Error('b'));
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
