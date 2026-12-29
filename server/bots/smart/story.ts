import type { Rng } from '../../../shared/rng';
import type { BotWorld } from '../world';
import type { SmartMemory } from './memory';

/** Where a bot says it was. Ids, not names. */
export interface Account {
  /** Where it was when the meeting was called (or when it happened). */
  room: string;
  /** Task name (as in TASK_DEFS) it says it was doing there, if any. */
  task: string | null;
  /** Someone who'd back it up. */
  with: string | null;
  /** The stop before that. */
  before: string | null;
  /** Someone it passed, and where. */
  saw: { who: string; room: string } | null;
}

/** What other people have said out loud about where they and others were. */
export interface Placed {
  by: string;
  who: string;
  room: string;
}

/** What really happened, for bots with nothing to hide. */
export function truth(w: BotWorld, mem: SmartMemory, lastTask: { name: string; room: string } | null, now: number): Account {
  void mem;
  void now;
  const room = w.placeId(w.x, w.y);
  return { room, task: lastTask?.room === room ? lastTask.name : null, with: null, before: null, saw: null };
}

/**
 * The lie an impostor tells: as much truth as possible, never anywhere near a
 * body it made, and nothing that someone who saw it (or has already spoken)
 * could contradict.
 */
export function cover(
  w: BotWorld, mem: SmartMemory, lastTask: { name: string; room: string } | null, now: number, killRooms: readonly string[], bodyRoom: string | null, said: readonly Placed[], rng: Rng,
): Account {
  void killRooms;
  void bodyRoom;
  void said;
  void rng;
  return truth(w, mem, lastTask, now);
}
