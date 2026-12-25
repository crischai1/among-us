import { pick, type Rng } from '../../shared/rng';
import type { Persona } from './persona';

/** Something a bot wants to say, with names and rooms already filled in as text. */
export type Say =
  | { k: 'sawKill'; who: string; victim: string; room: string; again?: boolean }
  | { k: 'sawVent'; who: string; room: string; again?: boolean }
  | { k: 'sawShift'; who: string; as: string; room: string; again?: boolean }
  | { k: 'found'; victim: string; room: string; near?: string }
  | { k: 'button'; who?: string }
  | { k: 'askBody' }
  | { k: 'tellBody'; victim: string; room: string }
  | { k: 'atBody'; who: string; victim: string }
  | { k: 'lastWith'; who: string; victim: string; room: string }
  | { k: 'aroundBody'; who: string; room: string }
  | { k: 'faked'; who: string; room: string }
  | { k: 'vitals'; victim: string }
  | { k: 'liar'; who: string; said: string; actual: string }
  | { k: 'alibi'; room: string; task: string | null; with?: string; saw?: { who: string; room: string } }
  | { k: 'defend'; accuser: string; room: string; task: string | null; with?: string }
  | { k: 'counter'; accuser: string }
  | { k: 'engineer' }
  | { k: 'vouch'; who: string; room: string }
  | { k: 'scanned'; who: string }
  | { k: 'agree'; who: string }
  | { k: 'doubt'; who: string }
  | { k: 'askWhere'; who: string }
  | { k: 'accuse'; who: string }
  | { k: 'voting'; who: string }
  | { k: 'mustVote'; who: string }
  | { k: 'notWithMe'; who: string }
  | { k: 'skip' }
  | { k: 'nothing'; room: string };

const doing = (task: string | null) => (task ? pickTaskWord(task) : 'a task');
/** People say "wires", not "Fix Wiring". */
const TASK_WORDS: Record<string, string> = {
  'Fix Wiring': 'wires', 'Swipe Card': 'card swipe', 'Download Data': 'download', 'Upload Data': 'upload', 'Submit Scan': 'scan',
  'Clear Asteroids': 'asteroids', 'Empty Garbage': 'garbage', 'Start Reactor': 'simon says', 'Fuel Engines': 'fuel', 'Divert Power': 'divert power',
  'Accept Diverted Power': 'divert power', 'Stabilize Steering': 'steering', 'Align Engine Output': 'align engine', 'Prime Shields': 'the shield task',
  'Calibrate Distributor': 'calibrate', 'Chart Course': 'chart course', 'Clean O2 Filter': 'leaves', 'Unlock Manifolds': 'manifolds',
};
const pickTaskWord = (t: string) => TASK_WORDS[t] ?? t.toLowerCase();

/** One way of saying it. Every line has to survive a round trip through `listen()`. */
export function render(s: Say, rng: Rng): string {
  return phrase(s, rng).replace(/\b(?:in|to|near|around|just in) (?:the )?Outside\b/g, 'outside');
}

function phrase(s: Say, rng: Rng): string {
  const p = (...o: string[]) => pick(rng, o);
  switch (s.k) {
    case 'sawKill':
      if (s.again) return p(`i already told you, ${s.who} killed ${s.victim}`, `why are we still here, i saw ${s.who} kill ${s.victim}`, `${s.who} is still alive?? i watched them kill ${s.victim}`);
      return p(`${s.who} killed ${s.victim} in ${s.room}, i saw it`, `ITS ${s.who}! killed ${s.victim} right in front of me`, `i literally watched ${s.who} kill ${s.victim}`,
        `${s.who} just killed ${s.victim} in ${s.room}`, `saw ${s.who} kill ${s.victim}. vote ${s.who}`);
    case 'sawVent':
      if (s.again) return p(`${s.who} vented last time too, i saw it`, `still saying ${s.who} vented in ${s.room}`, `i saw ${s.who} vent earlier, please vote ${s.who}`);
      return p(`${s.who} vented in ${s.room}`, `i saw ${s.who} vent in ${s.room}`, `${s.who} just used the vent in ${s.room}`, `caught ${s.who} venting in ${s.room}`);
    case 'sawShift':
      if (s.again) return p(`i saw ${s.who} shapeshift earlier`, `${s.who} is the shapeshifter, i said that already`);
      return p(`${s.who} shapeshifted into ${s.as}`, `i saw ${s.who} shapeshift into ${s.as} in ${s.room}`, `${s.who} just shapeshifted in ${s.room}`);
    case 'found':
      if (s.near) return p(`found ${s.victim} in ${s.room}. ${s.near} was right there`, `body in ${s.room}, ${s.near} was standing near it`, `${s.victim} dead in ${s.room}, and ${s.near} was next to the body`);
      return p(`found ${s.victim} in ${s.room}`, `body in ${s.room}`, `${s.victim} is dead in ${s.room}, didn't see anyone`, `its ${s.victim}, body was in ${s.room}. nobody around`, `just walked into ${s.room} and found ${s.victim}`);
    case 'button':
      return s.who ? p(`i called it, ${s.who} is sus`, `had to press it, its about ${s.who}`) : p('i called it, we need to talk', 'pressed the button, too quiet');
    case 'askBody': return p('where', 'where?', 'where was the body?', 'where was it', 'location?', 'who and where');
    case 'tellBody': return p(`body was in ${s.room}`, `in ${s.room}`, `${s.victim} was in ${s.room}`);
    case 'atBody': return p(`${s.who} was right by the body`, `${s.who} was near the body when i got there`, `${s.who} was standing by ${s.victim}'s body and didn't report`);
    case 'lastWith':
      return p(`last i saw ${s.victim} they were with ${s.who}`, `${s.who} was with ${s.victim} in ${s.room} right before`, `${s.victim} was with ${s.who} last time i saw them`, `${s.who} was following ${s.victim} around ${s.room}`);
    case 'aroundBody': return p(`i saw ${s.who} go to ${s.room} right before`, `${s.who} was near ${s.room} right before this`, `i saw ${s.who} in ${s.room} just before, thats kinda sus`);
    case 'faked': return p(`${s.who} was faking tasks in ${s.room}, the bar didn't move`, `pretty sure ${s.who} faked a task in ${s.room}`, `${s.who} is sus, stood at a task in ${s.room} and the bar never went up`);
    case 'vitals': return p(`${s.victim} died on vitals and nobody reported`, `vitals say ${s.victim} is dead`, `checked vitals, ${s.victim} is dead somewhere`);
    case 'liar': return p(`${s.who} said ${s.said} but i saw them in ${s.actual}`, `${s.who} is lying, they were in ${s.actual} not ${s.said}`, `${s.who} is lying about ${s.said}, i saw them in ${s.actual}`);
    case 'alibi': {
      const base = p(`i was in ${s.room}`, `i was in ${s.room} doing ${doing(s.task)}`, `was doing ${doing(s.task)} in ${s.room}`, `${s.room}, doing ${doing(s.task)}`, `me in ${s.room}`);
      if (s.with) return p(`${base}, ${s.with} was with me`, `i was with ${s.with} in ${s.room}`, `me and ${s.with} were in ${s.room}`);
      if (s.saw) return p(`${base}. saw ${s.saw.who} in ${s.saw.room}`, `${base}, passed ${s.saw.who} in ${s.saw.room}`, base);
      return p(base, `${base}, didn't see anything`, `${base}. saw nobody`);
    }
    case 'defend':
      if (s.with) return p(`not me, i was with ${s.with} in ${s.room}`, `ask ${s.with}, we were in ${s.room} together`);
      return p(`not me, i was in ${s.room}`, `what? i was in ${s.room} doing ${doing(s.task)}`, `${s.accuser} no, i was doing ${doing(s.task)} in ${s.room}`, `its not me lol i was in ${s.room}`, `i didn't do anything, i was in ${s.room}`);
    case 'counter': return p(`${s.accuser} is lying`, `no way, ${s.accuser} is trying to frame me`, `thats a lie. its ${s.accuser}`, `${s.accuser} is sus for that`, `funny how ${s.accuser} is so sure. vote ${s.accuser}`);
    case 'engineer': return p("i'm engineer, i can vent", 'im the engineer guys', "i'm engineer, thats why i vented");
    case 'vouch': return p(`${s.who} was with me in ${s.room}`, `not ${s.who}, i was with them in ${s.room}`, `${s.who} is clear, we were in ${s.room}`, `it can't be ${s.who}, they were with me`);
    case 'scanned': return p(`${s.who} is clear, i saw the scan`, `i saw ${s.who} do medbay scan, they're safe`, `${s.who} scanned, not ${s.who}`);
    case 'agree': return p(`yeah ${s.who} is sus`, `i think its ${s.who} too`, `${s.who} makes sense`, `ok voting ${s.who} then`, `agreed, its ${s.who}`);
    case 'doubt': return p(`why ${s.who}?`, `any proof on ${s.who}?`, `are you sure about ${s.who}?`, `idk about ${s.who}, did anyone see it?`);
    case 'askWhere': return p(`${s.who} where were you?`, `where was ${s.who}?`, `${s.who}, where were you`, `${s.who} you're quiet, where were you?`);
    case 'accuse': return p(`${s.who} is kinda sus ngl`, `${s.who} has been acting weird`, `i don't trust ${s.who}`, `my guess is ${s.who}`, `${s.who} sus`);
    case 'voting': return p(`voting ${s.who}`, `i'm voting ${s.who}`, `going ${s.who}`, `vote ${s.who}`);
    case 'mustVote': return p(`we can't skip now, voting ${s.who}`, `if we skip we lose. going ${s.who}`, `it has to be ${s.who}`, `not sure but i'm voting ${s.who}`);
    case 'notWithMe': return p(`${s.who} you weren't with me, thats a lie`, `${s.who} is lying, i was not with them`, `what? ${s.who} wasn't with me`);
    case 'skip':
      return p('skip?', "i'm skipping", 'no proof, skip', 'skip for now', 'not enough info, skipping', 'lets skip');
    case 'nothing': return p(`didn't see anything, i was in ${s.room}`, `no idea, was in ${s.room}`, `nothing from me. was in ${s.room}`);
  }
}

/** Type it the way this bot types. */
export function typed(line: string, style: Persona['style'], rng: Rng): string {
  switch (style) {
    case 'lazy': return line.toLowerCase().replace(/'/g, '').replace(/\.$/, '').replace(/\byou\b/g, 'u').replace(/\bbecause\b/g, 'bc').replace(/\bpeople\b/g, 'ppl');
    case 'neat': {
      const s = line.replace(/\bi\b/g, 'I').replace(/\b(its|thats)\b/gi, (m) => `${m.slice(0, -1)}'s`);
      return s[0].toUpperCase() + s.slice(1) + (/[.?!]$/.test(s) ? '' : '.');
    }
    case 'chatty': {
      const r = rng();
      if (/[?!]$/.test(line)) return line;
      return r < 0.15 ? `${line} lol` : r < 0.3 ? `${line} tbh` : r < 0.4 ? `ok so ${line}` : line;
    }
    default: return line;
  }
}
