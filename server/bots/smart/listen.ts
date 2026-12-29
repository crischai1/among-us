import { listen, type Heard as PlainHeard, type Listener } from '../listen';

/** What a smart bot gets out of a line of chat, whoever (person or bot) typed it. Ids, never names. */
export type Heard =
  /** Points a finger. `witness`: claims to have seen it happen ('fake': saw them fake a task). */
  | { k: 'accuse'; who: string; witness: 'kill' | 'vent' | 'shift' | 'fake' | null; room?: string }
  /** Says someone is innocent. `scan`: because they saw the MedBay scan. */
  | { k: 'clear'; who: string; scan?: boolean }
  /** The speaker was with someone. */
  | { k: 'with'; who: string; room?: string }
  /** The speaker says someone they named as company was NOT with them. */
  | { k: 'notWith'; who: string }
  /** The speaker saw two other people together. */
  | { k: 'together'; a: string; b: string; room?: string }
  /** The speaker saw someone somewhere, without calling it suspicious. */
  | { k: 'saw'; who: string; room: string }
  /** Where the speaker was. `task` is a task name from TASK_DEFS. `before`: an earlier stop, not the last one. */
  | { k: 'self'; room?: string; task?: string; before?: boolean }
  /** Where the body was. */
  | { k: 'body'; room: string }
  /** "Where were you?" (null: everyone). */
  | { k: 'askWhere'; who: string | null }
  /** "Where was the body?" */
  | { k: 'askBody' }
  /** "Why X?", "any proof?" (null: whoever was accused last). */
  | { k: 'askWhy'; who: string | null }
  /** "Who is it?", "who do we vote?", "anyone sus?" */
  | { k: 'askWho' }
  /** "Did anyone see X?", "who was with X?" (null: "did you see anyone?") */
  | { k: 'askSaw'; who: string | null }
  /** "What task were you doing?" */
  | { k: 'askTask'; who: string | null }
  | { k: 'role'; role: 'engineer' | 'scientist' }
  /** Announces or asks for a vote. */
  | { k: 'vote'; who: string }
  | { k: 'skip' }
  /** "Yeah", "true", "same": backs up whoever spoke last. */
  | { k: 'agree' }
  | { k: 'disagree' };

export interface SmartListener extends Listener {
  /** Who the talk was last about, for "him", "they", "sus" without a name. */
  topic: string | null;
  /** Who said the previous line, for "you" and "liar". */
  previous: string | null;
}

/** Pick the meaning out of one chat message. */
export function understand(raw: string, speaker: string, l: SmartListener): Heard[] {
  return listen(raw, speaker, l).map((h: PlainHeard): Heard => (h.k === 'engineer' ? { k: 'role', role: 'engineer' } : h));
}
