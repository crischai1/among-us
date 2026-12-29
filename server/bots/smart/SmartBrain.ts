import type { ServerMessage } from '../../../shared/protocol';
import type { BotLevel } from '../../../shared/settings';
import { BotBrain } from '../BotBrain';
import type { Mind } from '../BotBrain';
import type { Context } from '../meeting';
import type { BotWorld } from '../world';
import { Casebook } from './casebook';
import { SmartCrew } from './crew';
import { SmartImpostor } from './impostor';
import { SmartMemory } from './memory';
import { SmartMind } from './mind';

/**
 * A bot that thinks harder: it remembers who was where and when, reasons about
 * who could have done it, sticks to a story when it lies, and answers what
 * people say. It sees and does nothing a plain bot (or a person) couldn't.
 */
export class SmartBrain extends SmartCrew {
  protected override setUp(w: BotWorld): void {
    this.mem = new SmartMemory();
    this.impostor = new SmartImpostor(this, w);
  }

  /** Opened once we know who's playing. */
  private get file(): Casebook {
    if (!this.book) {
      const w = this.w!;
      const [book, mem] = [new Casebook(w, this.mem, w.pub!.players.length, w.impostor ? null : w.selfId), this.mem];
      if (!w.impostor) {
        mem.judge = book.judge;
        mem.hunch = (id, n) => book.hunch(id, n);
      }
      this.book = book;
    }
    return this.book;
  }
  book: Casebook | null = null;

  /** The server hands bots its own lists. A person gets a copy, made when the message was sent, so that's what we take too. */
  override onMessage(msg: ServerMessage, now: number): void {
    super.onMessage(msg.t === 'pub' || msg.t === 'priv' ? structuredClone(msg) : msg, now);
  }

  protected override look(w: BotWorld, now: number): void {
    const file = this.file;
    super.look(w, now);
    if (!w.impostor && w.alive) file.gather();
  }

  protected override firsthand(id: string): boolean {
    return this.file.reasons(id).some((r) => /^(?:saw|faked|at|kill|absent|lied|notwithme):/.test(r.key) && r.weight > 0.35);
  }

  protected override newMind(w: BotWorld, ctx: Context, now: number): Mind {
    return new SmartMind(w, this.mem, this.me, ctx, this.rng, now, this.file);
  }

  protected override onPhase(w: BotWorld, now: number): void {
    const out = w.pub!.phase === 'ejection' ? w.pub!.ejection?.ejectedId : null;
    if (out) this.file.out.add(out);
    super.onPhase(w, now);
    if (this.phase === 'playing') this.file.newRound();
  }
}

/** The same character at the level the lobby asks for. */
export function atLevel(bot: BotBrain, level: BotLevel | undefined): BotBrain {
  const Wanted = level === 'smart' ? SmartBrain : BotBrain;
  if (bot.constructor === Wanted) return bot;
  return Object.assign(new Wanted(0), { rng: bot.rng, me: bot.me });
}
