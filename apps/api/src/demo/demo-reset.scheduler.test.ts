import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import {
  BOOT_WAIT_MS,
  DemoResetScheduler,
  EVERY_MS,
} from './demo-reset.scheduler.js';
import type { DemoResetService } from './demo-reset.service.js';

describe('DemoResetScheduler', () => {
  const resetIfDue = vi.fn<DemoResetService['resetIfDue']>();
  const cleanFiles = vi.fn<DemoResetService['cleanFiles']>();
  const flushBillingReset = vi.fn<DemoResetService['flushBillingReset']>();
  let error: ReturnType<typeof vi.spyOn>;
  let scheduler: DemoResetScheduler;

  const create = (enabled: boolean) =>
    new DemoResetScheduler(
      {
        resetIfDue,
        cleanFiles,
        flushBillingReset,
      } as unknown as DemoResetService,
      { get: () => enabled } as unknown as ConfigService<Env, true>,
    );
  /** Starts it and tells whether boot has gone on. */
  const boot = () => {
    const state = { done: false };
    void scheduler.onApplicationBootstrap().then(() => (state.done = true));
    return state;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetIfDue.mockReset().mockResolvedValue(false);
    cleanFiles.mockReset().mockResolvedValue(0);
    flushBillingReset.mockReset().mockResolvedValue(true);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    scheduler = create(true);
  });
  afterEach(async () => {
    await scheduler.onModuleDestroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('boot waits for the reset', async () => {
    let finish!: (done: boolean) => void;
    resetIfDue.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const state = boot();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.done).toBe(false);
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
  });

  it('boot goes on after 30 seconds when the reset hangs, and no second one starts', async () => {
    let finish!: (done: boolean) => void;
    resetIfDue.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const state = boot();
    await vi.advanceTimersByTimeAsync(BOOT_WAIT_MS);
    expect(state.done).toBe(true);
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(resetIfDue).toHaveBeenCalledTimes(1);
    finish(true);
  });

  it('boot goes on when the reset fails, says so, and tries again ten minutes later', async () => {
    resetIfDue.mockRejectedValueOnce(new Error('storage is down'));
    const state = boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    expect(String(error.mock.calls[0]![0])).toContain('storage is down');
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(resetIfDue).toHaveBeenCalledTimes(2);
  });

  it('cleans files only after a reset, and a failing cleanup stops nothing', async () => {
    boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(cleanFiles).not.toHaveBeenCalled();
    resetIfDue.mockResolvedValue(true);
    cleanFiles.mockRejectedValue(new Error('storage is down'));
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(cleanFiles).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(resetIfDue).toHaveBeenCalledTimes(3);
  });

  it('boot does not wait for the cleanup', async () => {
    resetIfDue.mockResolvedValueOnce(true);
    let finish!: (n: number) => void;
    cleanFiles.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const state = boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    finish(0);
  });

  it('does nothing with the demo turned off', async () => {
    scheduler = create(false);
    const state = boot();
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
    expect(state.done).toBe(true);
    expect(resetIfDue).not.toHaveBeenCalled();
  });

  it('every check sends a pending billing reset, also when no reset is due', async () => {
    boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(resetIfDue).toHaveBeenCalledTimes(1);
    expect(flushBillingReset).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(flushBillingReset).toHaveBeenCalledTimes(2);
  });
});
