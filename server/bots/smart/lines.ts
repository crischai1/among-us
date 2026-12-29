import { pick, type Rng } from '../../../shared/rng';

/** Why someone looks guilty (or not), with names and rooms already filled in as text. */
export type Reason =
  | { k: 'kill'; victim: string; room: string }
  | { k: 'vent'; room: string }
  | { k: 'shift'; as: string }
  | { k: 'atBody'; victim: string }
  /** `alone`: nobody else was with the two of them. */
  | { k: 'lastWith'; victim: string; room: string; alone: boolean }
  | { k: 'headed'; room: string }
  | { k: 'faked'; room: string }
  | { k: 'lied'; said: string; actual: string }
  | { k: 'madeUp' } // used me as an alibi, and I wasn't there
  | { k: 'framed' } // said they saw me do it, and I didn't
  | { k: 'confessed' } // said it was them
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

/** The most a line should run to: people don't type essays in a meeting. */
const LONGEST = 110;

/** What people call rooms when they're typing fast. */
const ROOM_WORDS: Record<string, string[]> = {
  Cafeteria: ['cafe', 'cafeteria'], Electrical: ['elec', 'electrical'], Navigation: ['nav'], Communications: ['comms'], Laboratory: ['lab'],
  Decontamination: ['decon'], 'Specimen Room': ['specimen'],
};
/** What people say they're doing: "doing wires", never "Fix Wiring". */
const TASK_WORDS: Record<string, string[]> = {
  'Fix Wiring': ['doing wires', 'fixing wires'], 'Swipe Card': ['doing card swipe', 'swiping my card'], 'Calibrate Distributor': ['doing calibrate', 'calibrating'],
  'Divert Power': ['doing divert power', 'diverting power'], 'Download Data': ['doing download', 'downloading'], 'Align Engine Output': ['doing align engine', 'aligning the engine'],
  'Stabilize Steering': ['doing steering', 'fixing the steering'], 'Fuel Engines': ['doing fuel', 'fueling'], 'Clear Asteroids': ['doing asteroids', 'shooting asteroids'],
  'Empty Garbage': ['doing trash', 'emptying the garbage'], 'Submit Scan': ['doing scan', 'scanning'], 'Start Reactor': ['doing simon says', 'doing start reactor'],
  'Enter ID Code': ['doing the id code', 'entering my id code'], 'Run Diagnostics': ['doing diagnostics', 'running diagnostics'], 'Water Plants': ['doing the plants', 'watering plants'],
  'Buy Beverage': ['getting a drink', 'doing the vending machine'], 'Measure Weather': ['doing weather', 'measuring the weather'], 'Sort Samples': ['doing samples', 'sorting samples'],
  'Assemble Artifact': ['doing the artifact', 'assembling the artifact'], 'Process Data': ['doing process data', 'processing data'], 'Unlock Manifolds': ['doing manifolds', 'unlocking manifolds'],
  'Clean O2 Filter': ['doing leaves', 'cleaning the filter'], 'Prime Shields': ['doing the shield task', 'priming shields'], 'Chart Course': ['doing chart course', 'charting course'],
  'Insert Keys': ['doing keys', 'putting my keys in'], 'Scan Boarding Pass': ['doing boarding pass', 'scanning my boarding pass'], 'Align Telescope': ['doing telescope', 'aligning the telescope'],
  'Fill Canisters': ['doing canisters', 'filling canisters'], 'Fix Weather Node': ['doing the weather node', 'fixing the weather node'], 'Monitor Tree': ['doing the tree', 'monitoring the tree'],
  'Open Waterways': ['doing waterways', 'opening the waterways'], 'Reboot Wifi': ['doing wifi', 'rebooting the wifi'], 'Record Temperature': ['doing temperature', 'recording the temperature'],
  'Repair Drill': ['doing the drill', 'fixing the drill'], 'Replace Water Jug': ['doing the water jug', 'replacing the water jug'], 'Store Artifacts': ['doing artifacts', 'storing artifacts'],
  'Inspect Sample': ['doing the sample', 'inspecting the sample'],
  // Second halves of a task go by another name.
  'Upload Data': ['doing upload', 'uploading'], 'Accept Diverted Power': ['accepting power', 'doing divert power'], 'Retrieve Watering Can': ['getting the watering can', 'grabbing the watering can'],
  'Fill Water Jug': ['filling the water jug', 'doing the water jug'], 'Start Weather Node': ['starting the weather node', 'turning on the weather node'],
};

/** Reasons that point at somebody all by themselves. */
const PLAIN_ENOUGH = new Set<Reason['k']>(['kill', 'vent', 'shift', 'atBody', 'faked', 'lied', 'madeUp', 'framed', 'confessed']);

/** One way of saying it. Every line has to survive a round trip through `understand()`. */
export function render(s: Say, rng: Rng): string {
  let best = phrase(s, rng);
  // Long names and a lot to tell: look for a shorter way to put it, then leave out the small stuff.
  for (let i = 0; i < 6 && best.length > LONGEST; i++) {
    const t = phrase(i > 3 && s.k === 'account' ? { ...s, saw: undefined } : i > 3 && s.k === 'found' ? { ...s, last: undefined } : s, rng);
    if (t.length < best.length) best = t;
  }
  return best;
}

function phrase(s: Say, rng: Rng): string {
  const p = (...o: string[]) => pick(rng, o);
  const word = (r: string) => p(...(ROOM_WORDS[r] ?? [r.toLowerCase()]));
  const out = (r: string) => r === 'Outside';
  // You're never "in outside".
  const at = (r: string) => (out(r) ? 'outside' : `in ${word(r)}`);
  const to = (r: string) => (out(r) ? 'outside' : `to ${word(r)}`);
  const by = (r: string) => (out(r) ? 'outside' : `near ${word(r)}`);
  const task = (t: string) => p(...(TASK_WORDS[t] ?? [`doing ${t.toLowerCase()}`]));
  const list = (names: string[]) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

  /** The reason as something that follows a name ("rex sus, saw them vent in elec"), or with the name in it. */
  const why = (r: Reason, name?: string): string => {
    const [they, them, their, were] = name ? [name, name, `${name}'s`, 'was'] : ['they', 'them', 'their', 'were'];
    switch (r.k) {
      case 'kill': return p(`i saw ${them} kill ${r.victim}`, `${they} killed ${r.victim} ${at(r.room)}`, `i watched ${them} kill ${r.victim} ${at(r.room)}`);
      case 'vent': return p(`i saw ${them} vent ${at(r.room)}`, `${they} vented ${at(r.room)}`, `${they} came out of the vent ${at(r.room)}`);
      case 'shift': return p(`i saw ${them} shapeshift into ${r.as}`, `${they} shifted into ${r.as} right in front of me`, `${they} shapeshifted into ${r.as}`);
      case 'atBody': return p(`${they} ${were} right next to ${r.victim}'s body`, `${they} ${were} standing over ${r.victim}'s body`, `${they} ${were} by the body and didn't report it`);
      case 'lastWith': return r.alone && rng() < 0.5 ? p(`${they} ${were} alone with ${r.victim} ${at(r.room)}`, `${they} ${were} alone with ${r.victim} ${at(r.room)} last i saw`)
        : p(`${they} ${were} with ${r.victim} ${at(r.room)} last i saw`, `last time i saw ${r.victim} ${they} ${were} with them ${at(r.room)}`, `${they} ${were} with ${r.victim} ${at(r.room)} not long before`);
      case 'headed': return p(`i saw ${them} going ${to(r.room)} right before`, `${they} ${were} heading ${to(r.room)} right before it happened`, `${they} went ${to(r.room)} just before the body`);
      case 'faked': return p(`${they} ${were} faking tasks ${at(r.room)}`, `${they} faked a task ${at(r.room)}, the bar didn't move`, `${they} stood at a task ${at(r.room)} and the bar never went up`);
      case 'lied': return p(`${they} said ${word(r.said)} but i saw them ${at(r.actual)}`, `${they} lied about ${word(r.said)}, they were ${at(r.actual)}`, `${they} said ${word(r.said)} and that's not true, they were ${at(r.actual)}`);
      case 'madeUp': return p(`${they} said they were with me and they weren't`, `${they} made up being with me`, `${they} used me as an alibi but wasn't with me`);
      case 'framed': return p(`${they} said they saw me do it and thats a lie`, `${they} made up seeing me do something`, `${they} ${name ? 'is' : 'are'} making things up about me`, `${they} lied about seeing me, i never did anything`);
      case 'confessed': return p(`${they} literally said its them`, `${they} admitted it`, `${they} told everyone it was them`, `${they} confessed`);
      case 'story': return p(`${their} story doesn't match what ${r.other} said`, ...(name ? [] : [`their story and ${r.other}'s don't add up`]), `${their} story and ${r.other}'s don't match`, `what ${they} said doesn't fit with ${r.other}'s story`);
      case 'accused': return r.saw === 'kill' ? p(`${r.by} saw ${them} kill`, `${r.by} says they saw ${them} kill`, `${r.by} literally saw ${them} do it`)
        : r.saw ? p(`${r.by} saw ${them} ${r.saw === 'vent' ? 'vent' : 'shapeshift'}`, `${r.by} says ${they} ${r.saw === 'vent' ? 'vented' : 'shapeshifted'}`)
        : p(...(name ? [`${r.by} thinks its ${name} too`, `${r.by} was saying ${name} as well`] : [`${r.by} thinks so too`, `${r.by} said the same`]), `even ${r.by} thinks its ${them}`);
      case 'wrongVote': return p(`${they} got ${r.victim} voted out and ${r.victim} was innocent`, `${they} ${were} so sure about ${r.victim} and that was wrong`, `${they} pushed the vote on ${r.victim} for nothing`);
      case 'defended': return p(`${they} kept defending ${r.impostor}`, `${they} stood up for ${r.impostor} and look how that went`, `${they} said ${r.impostor} was safe and it was the impostor`);
      case 'noAlibi': return p(`${they} still ${name ? 'has' : 'have'} no alibi`, `nobody saw ${them} anywhere`, `${they} never said where they were`);
      case 'only': return p(`nobody else was ${by(r.room)}`, `${they} ${were} the only one ${by(r.room)}`, `nobody else could have been ${at(r.room)}`);
    }
  };
  /** Where I was, with whatever else there is to tell. */
  const story = (a: { room: string; task: string | null; with?: string; before?: string }): string => {
    const t = a.task ? ` ${task(a.task)}` : '';
    const w = a.with;
    if (a.before) {
      const base = p(`i was ${at(a.before)} then ${word(a.room)}${t}`, `i went from ${word(a.before)} ${to(a.room)}${t && `, was${t}`}`, `was ${at(a.before)} first, then ${at(a.room)}${t}`, `${word(a.before)} then ${word(a.room)}${t}`,
        `started ${at(a.before)} then went ${to(a.room)}${t && `, was${t}`}`);
      return w ? p(`${base}, ${w} was with me`, `${base} with ${w}`, `${base}. ${w} can vouch`) : base;
    }
    if (w) {
      return p(`i was ${at(a.room)} with ${w}${t}`, `me and ${w} were ${at(a.room)}${t && `, i was${t}`}`, `was ${at(a.room)}${t}, ${w} was with me`, `i was with ${w} ${at(a.room)}${t}`, `${at(a.room)}${t}, ${w} was there with me`);
    }
    if (t) return p(`i was ${at(a.room)}${t}`, `was${t} ${at(a.room)}`, `${word(a.room)},${t}`, `i was${t} ${at(a.room)}`, `me? ${at(a.room)}${t}`);
    return p(`i was ${at(a.room)}`, `was ${at(a.room)} the whole time`, `me ${at(a.room)}`, `i've been ${at(a.room)}`, `i was just ${at(a.room)}`, `${at(a.room)}, nothing going on there`);
  };

  switch (s.k) {
    case 'sawKill':
      if (s.again) return p(`i already told you, ${s.who} killed ${s.victim}`, `why is ${s.who} still here, i saw them kill ${s.victim}`, `again, i watched ${s.who} kill ${s.victim} ${at(s.room)}`, `last time i said ${s.who} killed ${s.victim}, please vote them`);
      return p(`${s.who} killed ${s.victim} ${at(s.room)}, i saw it`, `ITS ${s.who}! killed ${s.victim} right in front of me`, `i literally watched ${s.who} kill ${s.victim}`, `${s.who} just killed ${s.victim} ${at(s.room)}`,
        `saw ${s.who} kill ${s.victim} ${at(s.room)}. vote ${s.who}`, `its ${s.who} 100%, saw them kill ${s.victim}`);
    case 'sawVent':
      if (s.again) return p(`${s.who} vented last round too, i saw it`, `still saying it, ${s.who} vented ${at(s.room)}`, `i saw ${s.who} vent ${at(s.room)} earlier, please vote ${s.who}`);
      return p(`${s.who} vented ${at(s.room)}`, `i saw ${s.who} vent ${at(s.room)}`, `${s.who} just used the vent ${at(s.room)}`, `caught ${s.who} venting ${at(s.room)}`, `its ${s.who}, they came out of the vent ${at(s.room)}`);
    case 'sawShift':
      if (s.again) return p(`i saw ${s.who} shapeshift earlier`, `${s.who} is the shapeshifter, i already said i saw them shift`, `still ${s.who}, i saw them shift into ${s.as}`);
      return p(`${s.who} shapeshifted into ${s.as}`, `i saw ${s.who} shapeshift into ${s.as} ${at(s.room)}`, `${s.who} just turned into ${s.as} ${at(s.room)}`, `${s.who} is the shapeshifter, saw them change into ${s.as}`);
    case 'found': {
      const base = p(`found ${s.victim} ${at(s.room)}`, `body ${at(s.room)}`, `${s.victim} is dead ${at(s.room)}`, `just walked ${out(s.room) ? 'outside' : `into ${word(s.room)}`} and found ${s.victim}`, `its ${s.victim}, body was ${at(s.room)}`);
      const near = list(s.near);
      const who = !near ? '' : s.near.length > 1 ? p(`${near} were close by`, `${near} were around there`, `saw ${near} around there`) : p(`${near} was close by`, `${near} was around there`, `saw ${near} around there`, `${near} was right there`);
      const last = !s.last ? '' : s.last.with ? p(`last i saw ${s.victim} was with ${s.last.with} ${at(s.last.room)}`, `saw ${s.victim} with ${s.last.with} ${at(s.last.room)} before that`)
        : p(`last saw ${s.victim} ${at(s.last.room)}`, `i last saw ${s.victim} ${at(s.last.room)}`);
      const more = [who, last].filter(Boolean).join('. ');
      return more ? `${base}, ${more}` : p(base, `${base}, didn't see anyone`, `${base}. nobody around`);
    }
    case 'button':
      if (s.who && s.why) return p(`i called it, ${s.who} is sus. ${why(s.why)}`, `had to press it. ${s.who} sus, ${why(s.why)}`, `called it because of ${s.who}, ${why(s.why)}`, `its about ${s.who}, ${why(s.why)}`);
      if (s.who) return p(`i called it, ${s.who} is sus`, `had to press it, its about ${s.who}`, `we need to talk about ${s.who}`);
      return p('i called it, we need to talk', 'pressed the button, too quiet', 'called it so we can compare stories', 'i pressed it, lets go over where everyone was');
    case 'vitals': return p(`${s.victim} died on vitals and nobody reported`, `vitals say ${s.victim} is dead`, `checked vitals, ${s.victim} is dead somewhere`, `${s.victim} is dead on vitals, no report`);
    case 'askBody': return p('where', 'where was the body?', 'where was it', 'body location?', 'where did you find it');
    case 'tellBody': return p(`body was ${at(s.room)}`, `it was ${at(s.room)}, the body`, `${s.victim}'s body was ${at(s.room)}`, `found it ${at(s.room)}`);
    case 'account': {
      const base = story(s);
      if (s.saw) return p(`${base}. saw ${s.saw.who} ${at(s.saw.room)}`, `${base}, passed ${s.saw.who} ${at(s.saw.room)}`, `${base}. ${s.saw.who} was ${at(s.saw.room)} when i went by`, `${base}, and i saw ${s.saw.who} ${at(s.saw.room)}`);
      return s.with ? base : p(base, base, `${base}, didn't see anything`, `${base}. saw nobody`);
    }
    case 'defend': {
      const base = story(s);
      if (s.with && !s.before && rng() < 0.3) return p(`ask ${s.with}, we were ${at(s.room)} together`, `${s.with} knows its not me, we were ${at(s.room)}`);
      return p(`not me, ${base}`, `what? ${base}`, `${s.accuser} no, ${base}`, `its not me, ${base}`, `i didn't do anything, ${base}`, `nope, ${base}`);
    }
    case 'myTask': return p(`i was ${task(s.task)} ${at(s.room)}`, `${task(s.task)} ${at(s.room)}`, `was ${task(s.task)}, ${at(s.room)}`, `${task(s.task)}. i was ${at(s.room)}`);
    case 'sawAt':
      if (s.with) return p(`saw ${s.who} with ${s.with} ${at(s.room)}`, `${s.who} was ${at(s.room)} with ${s.with}`, `${s.who} and ${s.with} were ${at(s.room)}`, `i saw ${s.who} and ${s.with} ${at(s.room)}`, `last i saw ${s.who} they were with ${s.with} ${at(s.room)}`);
      return p(`saw ${s.who} ${at(s.room)}`, `${s.who} was ${at(s.room)}`, `i passed ${s.who} ${at(s.room)}`, `last i saw ${s.who} they were ${at(s.room)}`, `${s.who} was ${at(s.room)} when i went by`);
    case 'didntSee': return p(`didn't see ${s.who}`, `haven't seen ${s.who} at all`, `no idea where ${s.who} was`, `never ran into ${s.who}`);
    case 'confirm': return p(`yeah ${s.who} was ${at(s.room)}`, `true, i saw ${s.who} ${at(s.room)}`, `can confirm, ${s.who} was ${at(s.room)}`, `yep ${s.who} was ${at(s.room)}, i saw them`);
    case 'couldnt': return p(`can't be ${s.who}, they were ${at(s.room)}`, `its not ${s.who}, i saw them ${at(s.room)}`, `${s.who} was ${at(s.room)}, no way they did it`, `not ${s.who}, they were ${at(s.room)} the whole time`);
    case 'vouch': return p(`${s.who} was with me ${at(s.room)}`, `not ${s.who}, i was with them ${at(s.room)}`, `${s.who} is clear, we were ${at(s.room)}`, `can't be ${s.who}, they were with me ${at(s.room)}`, `i can vouch for ${s.who}, we were ${at(s.room)}`);
    case 'scanned': return p(`${s.who} is clear, i saw the scan`, `i saw ${s.who} scan, they're safe`, `${s.who} scanned, not them`, `watched ${s.who} do medbay scan, hard clear`);
    case 'liar': return p(`${s.who} said ${word(s.said)} but i saw them ${at(s.actual)}`, `${s.who} is lying, they were ${at(s.actual)} not ${word(s.said)}`, `${s.who} is lying about ${word(s.said)}, i saw them ${at(s.actual)}`, `why lie ${s.who}, you were ${at(s.actual)}`);
    case 'notThere': return p(`${s.who} is lying, i was ${at(s.room)} and they weren't there`, `i was ${at(s.room)} and ${s.who} wasn't there, thats a lie`, `${s.who} wasn't ${at(s.room)}, i was there. sus`);
    case 'notWithMe': return p(`${s.who} you weren't with me, thats a lie`, `${s.who} is lying, i was not with them`, `what? ${s.who} wasn't with me`, `i wasn't with ${s.who}, why say that`);
    case 'conflict': return p(`${s.a} and ${s.b} can't both be telling the truth`, `one of ${s.a} or ${s.b} is lying`, `its either ${s.a} or ${s.b}, their stories don't match`, `${s.a} or ${s.b}, one of them is lying`);
    case 'accuse':
      if (s.why) return p(`${s.who} sus, ${why(s.why)}`, `i think its ${s.who}, ${why(s.why)}`, `its ${s.who}, ${why(s.why)}`, `my guess is ${s.who}, ${why(s.why)}`, `pretty sure its ${s.who}. ${why(s.why)}`, `i don't trust ${s.who}, ${why(s.why)}`);
      return p(`${s.who} is kinda sus ngl`, `${s.who} has been acting weird`, `i don't trust ${s.who}`, `my guess is ${s.who}`, `${s.who} sus`, `i think its ${s.who}`);
    case 'because':
      // Something they were seen doing speaks for itself. The rest needs the name with it.
      if (PLAIN_ENOUGH.has(s.why.k)) return p(`because ${why(s.why, s.who)}`, `${why(s.why, s.who)}, thats why`, `${why(s.why, s.who)}. seems sus to me`, `well, ${why(s.why, s.who)}. thats sus`, `${s.who} is sus because ${why(s.why)}`);
      return p(`${s.who} is sus because ${why(s.why)}`, `i don't trust ${s.who}, ${why(s.why)}`, `${why(s.why)}, thats why i think its ${s.who}`, `well, ${s.who} is weird. ${why(s.why)}`, `i think its ${s.who} because ${why(s.why)}`);
    case 'agree':
      if (s.why) return p(`yeah its ${s.who}, ${why(s.why)}`, `agreed, ${s.who} sus. ${why(s.why)}`, `i think its ${s.who} too, ${why(s.why)}`, `${s.who} makes sense, ${why(s.why)}`, `yep ${s.who} is sus, ${why(s.why)}`);
      return p(`yeah ${s.who} is sus`, `i think its ${s.who} too`, `${s.who} makes sense`, `agreed, its ${s.who}`, `same, i was gonna say ${s.who}`);
    case 'doubt': return p(`why ${s.who}?`, `any proof on ${s.who}?`, `are you sure about ${s.who}?`, `idk about ${s.who}, did anyone see it?`);
    case 'counter':
      if (s.why) return p(`its ${s.accuser}, ${why(s.why)}`, `no way, ${s.accuser} is trying to frame me. ${why(s.why)}`, `${s.accuser} is the sus one, ${why(s.why)}`, `funny how ${s.accuser} is so sure. ${why(s.why)}`, `${s.accuser} is lying, ${why(s.why)}`);
      return p(`${s.accuser} is lying`, `no way, ${s.accuser} is trying to frame me`, `thats a lie. its ${s.accuser}`, `${s.accuser} is sus for that`, `funny how ${s.accuser} is so sure. vote ${s.accuser}`);
    case 'engineer': return p("i'm engineer, i can vent", 'im the engineer guys', "i'm engineer, thats why i vented", 'engineer here, i can use vents');
    case 'askWhere': return p(`${s.who} where were you?`, `where was ${s.who}?`, `${s.who}, where were you`, `${s.who} you're quiet, where were you?`, `${s.who} whats your alibi?`);
    case 'askSaw': return p(`did anyone see ${s.who}?`, `who was with ${s.who}?`, `anyone seen ${s.who}?`, `can anyone vouch for ${s.who}?`);
    case 'askWhy': return p(`why ${s.who}?`, `${s.who}? why`, `what makes you think its ${s.who}?`, `any proof its ${s.who}?`);
    case 'voting':
      if (s.why) return p(`voting ${s.who}, ${why(s.why)}`, `i'm voting ${s.who}, ${why(s.why)}`, `vote ${s.who}, ${why(s.why)}`, `going ${s.who}. ${why(s.why)}`, `my vote is on ${s.who}, ${why(s.why)}`);
      return p(`voting ${s.who}`, `i'm voting ${s.who}`, `going ${s.who}`, `vote ${s.who}`, `my vote is on ${s.who}`, `lets vote ${s.who}`);
    case 'mustVote': return p(`we can't skip now, voting ${s.who}`, `if we skip we lose. going ${s.who}`, `no skipping this time, vote ${s.who}`, `not sure but i'm voting ${s.who}`);
    case 'noIdea': return p('no idea tbh', 'not sure, i saw nothing', 'idk, need more info', "couldn't tell you, didn't see much");
    case 'skip': return p('skip?', "i'm skipping", 'no proof, skip', 'skip for now', 'not enough info, skipping', 'lets skip');
    case 'nothing': return p(`didn't see anything, i was ${at(s.room)}`, `no idea, was ${at(s.room)}`, `nothing from me. was ${at(s.room)}`, `i was ${at(s.room)}, saw nothing`);
  }
}
