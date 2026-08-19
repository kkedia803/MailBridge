import { config } from './config.js';
import { describe } from './google.js';
import { checkAllUsers } from './mailService.js';

/**
 * Background reply poller. Uses a self-rescheduling timeout rather than
 * setInterval so a slow Gmail round-trip can never stack up runs.
 */
export function startPoller(): void {
  const tick = async () => {
    try {
      await checkAllUsers();
    } catch (err) {
      console.error('[poll] cycle failed:', describe(err));
    } finally {
      setTimeout(tick, config.pollIntervalMs).unref();
    }
  };

  console.log(`[poll] checking every linked mailbox every ${config.pollIntervalMs / 1000}s`);
  setTimeout(tick, config.pollIntervalMs).unref();
}
