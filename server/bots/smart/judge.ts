/**
 * Works out who the impostors are the way a careful player would: by weighing
 * every possible set of impostors against everything seen and heard, instead
 * of adding up points per person. That way "one of you two is lying", "nobody
 * else was near there" and "it can't be all three" come out right by themselves.
 */

/** How well a possible set of impostors explains one thing that happened (any positive scale). */
export type Fit = (isImpostor: (id: string) => boolean) => number;

/** Nothing seen or heard is ever completely certain (people misread, mistype and make things up). */
const FLOOR = 1e-6;

export class Judge {
  private readonly at = new Map<string, number>();
  /** Every possible set of impostors, as bits. */
  private sets: number[] = [];
  private readonly fits = new Map<string, Fit>();
  private cache: Map<string, number> | null = null;
  private weights: number[] = [];

  constructor(
    /** Everyone it could be (leave yourself out when you know it isn't you). */
    readonly ids: readonly string[],
    readonly impostors: number,
  ) {
    ids.forEach((id, i) => this.at.set(id, i));
    const k = Math.max(0, Math.min(impostors, ids.length));
    const grow = (from: number, bits: number, left: number) => {
      if (!left) this.sets.push(bits);
      else for (let i = from; i <= ids.length - left; i++) grow(i + 1, bits | (1 << i), left - 1);
    };
    grow(0, 0, k);
  }

  /** Take something into account. The same key replaces what was there before. */
  note(key: string, fit: Fit): void {
    this.fits.set(key, fit);
    this.cache = null;
  }
  forget(key: string): void {
    if (this.fits.delete(key)) this.cache = null;
  }
  has(key: string): boolean {
    return this.fits.has(key);
  }

  /** Settled for good: they are (or aren't) an impostor. */
  settle(id: string, impostor: boolean): void {
    this.note(`settled:${id}`, (imp) => (imp(id) === impostor ? 1 : FLOOR / 100));
  }

  /** `n` times as likely if they're an impostor as if they aren't. */
  lean(key: string, id: string, n: number): void {
    this.note(key, (imp) => (imp(id) ? n : 1));
  }

  private weigh(set: readonly number[], keys?: ReadonlySet<string>): number[] {
    const w = set.map(() => 1);
    for (const [key, fit] of this.fits) {
      if (keys && !keys.has(key)) continue;
      let max = 0;
      set.forEach((bits, i) => {
        const v = Math.max(FLOOR, fit((id) => {
          const j = this.at.get(id);
          return j !== undefined && (bits & (1 << j)) !== 0;
        }));
        w[i] *= v;
        if (w[i] > max) max = w[i];
      });
      // Keep the numbers in a sensible range.
      if (max > 0) for (let i = 0; i < w.length; i++) w[i] /= max;
    }
    return w;
  }

  private work(): Map<string, number> {
    if (this.cache) return this.cache;
    this.weights = this.weigh(this.sets);
    this.cache = this.sum(this.weights);
    return this.cache;
  }

  private sum(w: readonly number[]): Map<string, number> {
    const out = new Map<string, number>(this.ids.map((id) => [id, 0]));
    let total = 0;
    this.sets.forEach((bits, i) => {
      total += w[i];
      this.ids.forEach((id, j) => {
        if (bits & (1 << j)) out.set(id, out.get(id)! + w[i]);
      });
    });
    for (const [id, v] of out) out.set(id, total ? v / total : this.impostors / Math.max(1, this.ids.length));
    return out;
  }

  /** How likely this player is an impostor, 0 to 1. */
  p(id: string): number {
    return this.work().get(id) ?? 0;
  }

  /** What anyone would say about a player nothing is known about. */
  get base(): number {
    return Math.min(1, this.impostors / Math.max(1, this.ids.length));
  }

  /**
   * How much one noted thing speaks against a player: the change in log-odds
   * if it had never happened. Used to give reasons in chat.
   */
  weight(key: string, id: string): number {
    if (!this.fits.has(key)) return 0;
    const all = this.p(id);
    const rest = this.sum(this.weigh(this.sets, new Set([...this.fits.keys()].filter((k) => k !== key)))).get(id) ?? 0;
    const odds = (p: number) => Math.log(Math.max(1e-4, p) / Math.max(1e-4, 1 - p));
    return odds(all) - odds(rest);
  }

  keys(): string[] {
    return [...this.fits.keys()];
  }
}
