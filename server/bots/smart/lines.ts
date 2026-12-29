import type { Rng } from '../../../shared/rng';

/** Why someone looks guilty (or not), with names and rooms already filled in as text. */
export type Reason =
  | { k: 'kill'; victim: string; room: string }
  | { k: 'vent'; room: string }
  | { k: 'shift'; as: string }
  | { k: 'atBody'; victim: string }
  | { k: 'lastWith'; victim: string; room: string }
  | { k: 'headed'; room: string }
  | { k: 'faked'; room: string }
  | { k: 'lied'; said: string; actual: string }
  | { k: 'madeUp' } // used me as an alibi, and I wasn't there
  | { k: 'story'; other: string } // their story and another player's can't both be true
  | { k: 'accused'; by: string; saw: 'kill' | 'vent' | 'shift' | null }
  | { k: 'wrongVote'; victim: string } // pushed to vote out someone innocent
  | { k: 'defended'; impostor: string } // stood up for a confirmed impostor
  | { k: 'noAlibi' }
  | { k: 'only'; room: string }; // nobody else could have been there

/** Something a smart bot wants to say, with names and rooms already filled in as text. */
export type Say =
  | { k: 'sawKill'; who: string; victim: string; room: string; again?: boolean }
  | { k: 'sawVent'; who: string; room: string; again?: boolean }
  | { k: 'sawShift'; who: string; as: string; room: string; again?: boolean }
  /** Found the body. `near`: people who were around it. `last`: where we'd last seen the victim alive, and with whom. */
  | { k: 'found'; victim: string; room: string; near: string[]; last?: { room: string; with?: string } }
  | { k: 'button'; who?: string; why?: Reason }
  | { k: 'vitals'; victim: string }
  | { k: 'askBody' }
  | { k: 'tellBody'; victim: string; room: string }
  /** Where I was. `before`: the stop before that. `saw`: people passed on the way. */
  | { k: 'account'; room: string; task: string | null; with?: string; before?: string; saw?: { who: string; room: string } }
  /** Not me: same facts, said back to an accuser. */
  | { k: 'defend'; accuser: string; room: string; task: string | null; with?: string; before?: string }
  | { k: 'myTask'; task: string; room: string }
  /** Where I saw someone. `with`: who they were with. */
  | { k: 'sawAt'; who: string; room: string; with?: string }
  | { k: 'didntSee'; who: string }
  /** Backs up what someone said about where they were. */
  | { k: 'confirm'; who: string; room: string }
  /** They can't have done it: they were in `room` at the time. */
  | { k: 'couldnt'; who: string; room: string }
  | { k: 'vouch'; who: string; room: string }
  | { k: 'scanned'; who: string }
  /** Someone's account doesn't fit what I saw. */
  | { k: 'liar'; who: string; said: string; actual: string }
  /** I was in the room they claim and they weren't there. */
  | { k: 'notThere'; who: string; room: string }
  | { k: 'notWithMe'; who: string }
  /** Two people's stories clash. */
  | { k: 'conflict'; a: string; b: string }
  | { k: 'accuse'; who: string; why?: Reason }
  /** Answers "why X?" */
  | { k: 'because'; who: string; why: Reason }
  | { k: 'agree'; who: string; why?: Reason }
  | { k: 'doubt'; who: string }
  | { k: 'counter'; accuser: string; why?: Reason }
  | { k: 'engineer' }
  | { k: 'askWhere'; who: string }
  | { k: 'askSaw'; who: string }
  | { k: 'askWhy'; who: string }
  | { k: 'voting'; who: string; why?: Reason }
  | { k: 'mustVote'; who: string }
  /** Answers "who is it?" when we have no idea. */
  | { k: 'noIdea' }
  | { k: 'skip' }
  | { k: 'nothing'; room: string };

/** One way of saying it. Every line has to survive a round trip through `understand()`. */
export function render(s: Say, rng: Rng): string {
  void rng;
  return s.k;
}
