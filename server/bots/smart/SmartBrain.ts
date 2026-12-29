import type { BotLevel } from '../../../shared/settings';
import { BotBrain } from '../BotBrain';
import type { BotWorld } from '../world';
import { SmartCrew } from './crew';
import { SmartImpostor } from './impostor';
import { SmartMemory } from './memory';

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
}

/** The same character at the level the lobby asks for. */
export function atLevel(bot: BotBrain, level: BotLevel | undefined): BotBrain {
  const Wanted = level === 'smart' ? SmartBrain : BotBrain;
  if (bot.constructor === Wanted) return bot;
  return Object.assign(new Wanted(0), { rng: bot.rng, me: bot.me });
}
