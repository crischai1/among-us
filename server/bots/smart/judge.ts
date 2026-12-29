/**
 * Works out who the impostors are the way a careful player would: by weighing
 * every possible set of impostors against everything seen and heard, instead
 * of adding up points per person. That way "one of you two is lying", "nobody
 * else was near there" and "it can't be all three" come out right by themselves.
 */

/** How well a possible set of impostors explains one thing that happened (any positive scale). */
export type Fit = (isImpostor: (id: string) => boolean) => number;

/** Nothing is ever completely impossible, or two such things at once would leave nobody at all. */
const FLOOR = 1e-9;

export class Judge {
  private readonly at = new Map<string, number>();
  /** Every possible set of impostors, as bits. */
  private sets: number[] = [];
  /** What's been noted -> how well each of the sets explains it (as a logarithm). */
  private readonly fits = new Map<string, Float64Array>();
  /** All of it together, and what that makes of each player. Null: out of date. */
  private total: Float64Array | null = null;
  private cache: Map<string, number> | null = null;
  /** Goes up whenever anything changes. */
  version = 0;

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

  private changed(): void {
    this.total = null;
    this.cache = null;
    this.version++;
  }

  /** Take something into account. The same key replaces what was there before. */
  note(key: string, fit: Fit): void {
    let bits = 0;
    const imp = (id: string) => {
      const j = this.at.get(id);
      return j !== undefined && (bits & (1 << j)) !== 0;
    };
    const f = new Float64Array(this.sets.length);
    this.sets.forEach((b, i) => {
      bits = b;
      f[i] = Math.log(Math.max(FLOOR, fit(imp)));
    });
    this.fits.set(key, f);
    this.changed();
  }
  forget(key: string): void {
    if (this.fits.delete(key)) this.changed();
  }
  has(key: string): boolean {
    return this.fits.has(key);
  }

  /** Settled for good: they are (or aren't) an impostor. */
  settle(id: string, impostor: boolean): void {
    this.note(`settled:${id}`, (imp) => (imp(id) === impostor ? 1 : 0));
  }

  /** `n` times as likely if they're an impostor as if they aren't. */
  lean(key: string, id: string, n: number): void {
    this.note(key, (imp) => (imp(id) ? n : 1));
  }

  private get sums(): Float64Array {
    if (this.total) return this.total;
    const t = new Float64Array(this.sets.length);
    for (const f of this.fits.values()) for (let i = 0; i < t.length; i++) t[i] += f[i];
    return (this.total = t);
  }

  /** How likely one player (as a bit) is an impostor, with one noted thing left out if given. */
  private share(bit: number, without?: Float64Array): number {
    const t = this.sums;
    let max = -Infinity;
    for (let i = 0; i < t.length; i++) max = Math.max(max, t[i] - (without ? without[i] : 0));
    let [all, on] = [0, 0];
    for (let i = 0; i < t.length; i++) {
      const w = Math.exp(t[i] - (without ? without[i] : 0) - max);
      all += w;
      if (this.sets[i] & bit) on += w;
    }
    return all ? on / all : this.base;
  }

  /** How likely this player is an impostor, 0 to 1. */
  p(id: string): number {
    this.cache ??= new Map(this.ids.map((x, j) => [x, this.share(1 << j)]));
    return this.cache.get(id) ?? 0;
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
    const f = this.fits.get(key);
    const j = this.at.get(id);
    if (!f || j === undefined) return 0;
    const odds = (p: number) => Math.log(Math.max(1e-4, p) / Math.max(1e-4, 1 - p));
    return odds(this.p(id)) - odds(this.share(1 << j, f));
  }

  keys(): string[] {
    return [...this.fits.keys()];
  }
}
