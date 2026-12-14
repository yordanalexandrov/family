import { MANUALS, type Manuals } from './household-appliances.js';

/**
 * The manuals `--timing` compares, for the attempt from 1: in turns, the other first in every next attempt, so that
 * neither gets the slower minutes of the gateway.
 */
export function timedManuals(attempt: number): Manuals[] {
  return attempt % 2 === 1 ? ['none', 'long'] : ['long', 'none'];
}

/** The seconds of every answered question by the manuals it went with. */
export interface ManualTimes {
  add(manuals: Manuals, seconds: number): void;
  /** A line for each of the manuals that had answers: the median, the mean, the range and how many. */
  lines(): string[];
}

export function createManualTimes(): ManualTimes {
  const times: Record<Manuals, number[]> = { none: [], short: [], long: [] };
  return {
    add(manuals, seconds) {
      times[manuals].push(seconds);
    },

    lines() {
      return MANUALS.filter((mode) => times[mode].length > 0).map((mode) => {
        const seconds = times[mode].toSorted((a, b) => a - b);
        const middle = seconds.length / 2;
        const median =
          ((seconds[Math.ceil(middle) - 1] ?? 0) +
            (seconds[Math.floor(middle)] ?? 0)) /
          2;
        const mean =
          seconds.reduce((sum, each) => sum + each, 0) / seconds.length;
        return `Време, упътвания ${mode}: медиана ${median.toFixed(1)} s, средно ${mean.toFixed(1)} s, от ${seconds[0]} до ${seconds.at(-1)} s, ${seconds.length} отговора`;
      });
    },
  };
}
