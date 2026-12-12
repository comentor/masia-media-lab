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
    // `!(x >= 0)` also catches NaN, which would compare false with every limit and let every job through
    if (!(capUsd >= 0)) throw new RangeError(`the cap must be a number of dollars, 0 or more; got ${capUsd}`);
    if (!(alreadySpentUsd >= 0)) throw new RangeError(`the money already spent must be 0 or more; got ${alreadySpentUsd}`);
    this.capUsd = capUsd;
    this.spent = alreadySpentUsd;
  }

  get spentUsd(): number {
    return roundUsd(this.spent);
  }

  get inFlightUsd(): number {
    return roundUsd(this.reserved);
  }

  /**
   * The log moved under this cap (another run spent money since it was made): what is spent is what the log now says. Only for a
   * moment when nothing of this cap's own is in flight, so whatever is still reserved is a promise nobody will settle.
   */
  resync(spentUsd: number): void {
    if (!(spentUsd >= 0)) throw new RangeError(`the money already spent must be 0 or more; got ${spentUsd}`);
    this.spent = spentUsd;
    this.reserved = 0;
  }

  reserve(jobId: string, usd: number): Reservation {
    if (!Number.isFinite(usd) || usd < 0) throw new RangeError(`${jobId}: cannot reserve ${usd} dollars; an estimate is a finite amount, 0 or more`);
    if (this.spent + this.reserved + usd > this.capUsd + 1e-9) {
      throw new CostCapExceeded(jobId, roundUsd(usd), roundUsd(this.spent + this.reserved), this.capUsd);
    }
    this.reserved += usd;
    return { id: jobId, usd };
  }

  /**
   * The job finished and was billed `actualUsd` (0 for a failure that cost nothing). An amount that is not a finite number
   * of dollars is not believed: the job counts at what was reserved for it.
   */
  settle(res: Reservation, actualUsd: number): void {
    this.reserved -= res.usd;
    this.spent += Number.isFinite(actualUsd) && actualUsd >= 0 ? actualUsd : res.usd;
  }
}
