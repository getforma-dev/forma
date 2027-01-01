import { LimitError, type Limits } from './limits.js';

type Timer = 'idleTimeoutMs' | 'responseTimeoutMs';

export interface Timeouts {
  /** Something arrived: the silence starts again. */
  heard(): void;
  clear(): void;
}

/** Starts the silence timer and the timer for the whole response. The first to pass calls `expire`. */
export function startTimeouts(limits: Limits, expire: (error: LimitError) => void): Timeouts {
  // One more millisecond: a cap is passed when it is exceeded, not when it is met.
  const start = (timer: Timer) => setTimeout(() => expire(new LimitError(timer, limits[timer], 'timeout')), limits[timer] + 1);
  const whole = start('responseTimeoutMs');
  let idle = start('idleTimeoutMs');
  return {
    heard() {
      clearTimeout(idle);
      idle = start('idleTimeoutMs');
    },
    clear() {
      clearTimeout(idle);
      clearTimeout(whole);
    },
  };
}
