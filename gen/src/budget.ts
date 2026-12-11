import { CostCapExceeded } from './types.ts';
import { roundUsd } from './hash.ts';

export interface Reservation {
  id: string;
  usd: number;
}

/**
 * A hard cap on spend. `reserve` is synchronous and counts money that is spent, plus money promised to jobs still in flight,
 * so two jobs started together cannot both slip under a cap that only one of them fits. A job that would cross is refused
 * before anything is submitted.
 */
export class CostCap {
  readonly capUsd: number;
  private spent: number;
  private reserved = 0;

  constructor(capUsd: number, alreadySpentUsd = 0) {
    this.capUsd = capUsd;
    this.spent = alreadySpentUsd;
  }

  get spentUsd(): number {
    return roundUsd(this.spent);
  }

  get inFlightUsd(): number {
    return roundUsd(this.reserved);
  }

  reserve(jobId: string, usd: number): Reservation {
    if (this.spent + this.reserved + usd > this.capUsd + 1e-9) {
      throw new CostCapExceeded(jobId, roundUsd(usd), roundUsd(this.spent + this.reserved), this.capUsd);
    }
    this.reserved += usd;
    return { id: jobId, usd };
  }

  /** The job finished and was billed `actualUsd` (0 for a failure that cost nothing). */
  settle(res: Reservation, actualUsd: number): void {
    this.reserved -= res.usd;
    this.spent += actualUsd;
  }
}
