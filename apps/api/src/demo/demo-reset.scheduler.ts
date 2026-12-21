import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { DemoResetService } from './demo-reset.service.js';

export const BOOT_WAIT_MS = 30_000;
export const EVERY_MS = 10 * 60_000;

/**
 * Runs the demo reset inside the API: the free server sleeps, so no outside schedule can be
 * relied on. A plain timer rather than the queue, so it works while Redis is down.
 */
@Injectable()
export class DemoResetScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('DemoReset');
  private timer: NodeJS.Timeout | null = null;
  private resetting: Promise<void> | null = null;
  private cleaning: Promise<void> | null = null;

  constructor(
    private readonly demo: DemoResetService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Runs before the port opens, so the first visitor of the day meets fresh data. A reset that
   * fails or takes too long never keeps the API from starting; the timer tries again.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get('DEMO_ENABLED', { infer: true })) return;
    this.timer = setInterval(() => void this.check(), EVERY_MS);
    this.timer.unref();
    let giveUp: NodeJS.Timeout | undefined;
    await Promise.race([
      this.check(),
      new Promise<void>((resolve) => {
        giveUp = setTimeout(() => {
          this.logger.warn('the reset is slow; starting without it');
          resolve();
        }, BOOT_WAIT_MS);
      }),
    ]);
    clearTimeout(giveUp);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.resetting;
    await this.cleaning;
  }

  /** One check at a time; a call during a run joins it. Never rejects. */
  private check(): Promise<void> {
    this.resetting ??= this.run().finally(() => {
      this.resetting = null;
    });
    return this.resetting;
  }

  private async run(): Promise<void> {
    try {
      if (await this.demo.resetIfDue(new Date())) this.clean();
    } catch (err) {
      this.logger.error(`reset failed: ${(err as Error).message}`);
    }
    // Apart from the reset, which is due once a day: a list billing missed is sent again here.
    await this.demo.flushBillingReset();
  }

  /** In the background: files left over for a day harm nobody. */
  private clean(): void {
    this.cleaning = this.demo.cleanFiles(new Date()).then(
      () => undefined,
      (err: Error) => this.logger.error(`file cleanup failed: ${err.message}`),
    );
  }
}
