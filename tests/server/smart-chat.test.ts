import { describe, expect, it } from 'vitest';
import { typed } from '../../server/bots/lines';
import { render, type Reason, type Say } from '../../server/bots/smart/lines';
import { understand, type Heard, type SmartListener } from '../../server/bots/smart/listen';
import { getMap } from '../../shared/map';
import { makeRng } from '../../shared/rng';
import { TASK_DEFS } from '../../shared/rules/tasks';
import type { MapId } from '../../shared/settings';

/** Ids are the colours people wear, so the tables read like chat. Cyan is the one talking, White is dead. */
const PEOPLE: [id: string, name: string, colour: number][] = [
  ['red', 'Pip', 0], ['blue', 'Mia', 1], ['green', 'Rex', 2], ['pink', 'Juno', 3], ['orange', 'Echo', 4], ['yellow', 'Luna', 5], ['black', 'Taco', 6], ['white', 'Nova', 7], ['purple', 'Player 3', 8], ['cyan', 'Cris', 10], ['lime', 'xX_Bob_Xx', 11],
];
const listener = (map: MapId = 'skeld', more: Partial<SmartListener> = {}): SmartListener => ({
  players: PEOPLE.map(([id, name, color]) => ({ id, name, color, dead: id === 'white' })), rooms: getMap(map).def.rooms, victim: 'white', topic: null, previous: null, ...more,
});

/** "accuse red vent @electrical": short enough to write two hundred of them. */
function short(h: Heard): string {
  const room = 'room' in h && h.room ? ` @${h.room}` : '';
  switch (h.k) {
    case 'accuse': return `accuse ${h.who}${h.witness ? ` ${h.witness}` : ''}${room}`;
    case 'clear': return `clear ${h.who}${h.scan ? ' scan' : ''}`;
    case 'together': return `together ${h.a} ${h.b}${room}`;
    case 'either': return `either ${h.who.join(' ')}`;
    case 'self': return `self${room}${h.task ? ` ~${h.task}` : ''}${h.before ? ' before' : ''}`;
    case 'role': return `role ${h.role}`;
    case 'askWhere': case 'askWhy': case 'askSaw': case 'askTask': return `${h.k} ${h.who ?? 'all'}${room}`;
    default: return `${h.k}${'who' in h ? ` ${h.who}` : ''}${room}`;
  }
}
const say = (h: Heard[]) => h.map(short).sort().join('; ');

/** What a person would take from a line. `topic`/`prev`: who the talk was about and who spoke before. */
type Row = [line: string, want: string, at?: { topic?: string; prev?: string; by?: string; map?: MapId; victim?: string | null }];
const HEAR: Record<string, Row[]> = {
  accusations: [
    ['red sus', 'accuse red'], ['its red', 'accuse red'], ["it's red!!", 'accuse red'], ['red is sus af', 'accuse red'], ['RED SUS VOTE RED', 'accuse red; vote red'], ['i think its red', 'accuse red'],
    ['maybe blue', 'accuse blue'], ['could be blue', 'accuse blue'], ['could be', ''], ['prob green tbh', 'accuse green'], ['kinda sus of pink ngl', 'accuse pink'], ['red', 'accuse red'],
    ['im telling u its red', 'accuse red'], ['i swear its red', 'accuse red'], ['red 100%', 'accuse red'], ['gotta be red', 'accuse red'], ['green is the imposter', 'accuse green'], ['green imp', 'accuse green'],
    ['rex did it', 'accuse green'], ['its def rex', 'accuse green'], ['bob sus', 'accuse lime'], ['purpel sus', 'accuse purple'], ['ornage is lying', 'accuse orange'], ['red is lying', 'accuse red'],
    ['orange was standing on the body', 'accuse orange'], ['pink was following me the whole game', 'accuse pink'], ['red self reported', 'accuse red'], ['blue and green are sus', 'accuse blue; accuse green'],
    ['red was acting weird in admin', 'accuse red; saw red @admin'], ['hes lying', 'accuse red', { topic: 'red' }], ['that guy is so sus', 'accuse red', { topic: 'red' }], ['sus', 'accuse red', { topic: 'red' }], ['sus', ''],
    ['liar', 'accuse green', { prev: 'green' }], ['u r lying', 'accuse green', { prev: 'green' }], ['youre so sus rn', 'accuse green', { prev: 'green' }], ['my money is on yellow', 'accuse yellow'],
    ['i dont trust blue', 'accuse blue'], ['something is off about pink', 'accuse pink'], ['red not blue', 'accuse red; clear blue'], ['its not red its blue', 'clear red; accuse blue'],
    ['im pretty sure its yellow', 'accuse yellow'], ['blue is acting sus', 'accuse blue'], ['why are you lying red', 'accuse red'],
  ],
  'things people say they saw happen': [
    ['red vented', 'accuse red vent'], ['saw red vent in elec', 'accuse red vent @electrical'], ['RED VNTED IN ELECRICAL', 'accuse red vent @electrical'], ['red just vented infront of me', 'accuse red vent'],
    ['i seen blue vent', 'accuse blue vent'], ['blue killed white', 'accuse blue kill'], ['i saw green kill white in nav', 'accuse green kill @navigation'], ['green killed him right in front of me', 'accuse green kill'],
    ['watched yellow come out of the vent in medbey', 'accuse yellow vent @medbay'], ['yellow jumped out of a vent', 'accuse yellow vent'], ['black is faking', 'accuse black fake'], ['taco was faking wires in storage', 'accuse black fake @storage'],
    ['black faked trash the bar didnt move', 'accuse black fake'], ['red shapeshifted', 'accuse red shift'], ['saw pink morph into green', 'accuse pink shift'], ['he vented', 'accuse red vent', { topic: 'red' }],
    ['its red he killed white in admin i saw it', 'accuse red kill @admin'], ['player 3 vented', 'accuse purple vent'], ['i saw him kill', 'accuse red kill', { topic: 'red' }], ['i saw u vent', 'accuse green vent', { prev: 'green' }],
    ['red why did you vent', 'accuse red vent'], ['white got killed by orange', 'accuse orange kill'], ['blue said he saw red vent', 'accuse red'], ['pink saw red vent', 'accuse red'],
  ],
  'one of the two': [
    ['its between red and blue', 'either red blue'], ['its either red or blue', 'either red blue'], ['if its not red its blue', 'either red blue'], ['red or blue', 'either red blue'], ['one of them is lying red or blue', 'either red blue'],
  ],
  'standing up for someone': [
    ['not red', 'clear red'], ['its not red', 'clear red'], ['red is safe', 'clear red'], ['red is clear i saw him scan', 'clear red scan'], ['red scanned', 'clear red scan'], ['watched blue scan in medbay', 'clear blue scan'],
    ['red didnt do anything', 'clear red'], ['cant be green', 'clear green'], ['green cant be imp', 'clear green'], ['i trust pink', 'clear pink'], ['pink is crew', 'clear pink'], ['i dont think its red', 'clear red'],
    ['red isnt sus', 'clear red'], ['red didnt vent', 'clear red'], ['dont vote red', 'clear red'], ['i can vouch for yellow', 'clear yellow'], ['yellow is hard cleared', 'clear yellow'], ['no way its orange', 'clear orange'],
    ['its not him', 'clear red', { topic: 'red' }], ['hes good', 'clear red', { topic: 'red' }], ['red is innocent trust me', 'clear red'], ['i doubt its black', 'clear black'], ['not red or blue', 'clear red; clear blue'],
  ],
  'not me': [
    ['i didnt vent', ''], ['wasnt me', ''], ['it wasnt me i was in nav', 'self @navigation'], ['not me', ''], ['i didnt kill anyone', ''], ['im not sus', ''], ['why would i kill in front of red', ''], ['why would i vent', ''],
    ['stop voting me', ''], ['im not the imposter', ''], ['i swear i didnt do it', ''], ['cyan sus', ''], ['i didnt see red', ''], ['bro i didnt even do anything', ''],
  ],
  'where I was': [
    ['i was in medbay', 'self @medbay'], ['in medbay', 'self @medbay'], ['medbay', 'self @medbay'], ['was in med', 'self @medbay'], ['im in nav', 'self @navigation'], ['i was at weps', 'self @weapons'], ['upper engine', 'self @upperEngine'],
    ['i was in top engine', 'self @upperEngine'], ['bottom engine', 'self @lowerEngine'], ['was in lower', 'self @lowerEngine'], ['i was on cams', 'self @security'], ['me stor', 'self @storage'], ['i was in elecrical', 'self @electrical'],
    ['i was doing wires in elec', 'self @electrical ~Fix Wiring'], ['i was doing wires', 'self ~Fix Wiring'], ['doing trash in cafe', 'self @cafeteria ~Empty Garbage'], ['i was scanning', 'self ~Submit Scan'], ['in o2 doing leaves', 'self @o2 ~Clean O2 Filter'],
    ['admin then elec', 'self @admin before; self @electrical'], ['i went from cafe to weapons then nav', 'self @cafeteria before; self @weapons before; self @navigation'], ['i was in o2, before that nav', 'self @o2; self @navigation before'],
    ['i wasnt in elec', ''], ['i never went to elec', ''], ['i was in lab', 'self @lab', { map: 'polus' }], ['spec', 'self @specimen', { map: 'polus' }], ['i was outside', 'self @outside', { map: 'polus' }], ['in greenhouse', 'self @greenhouse', { map: 'mira' }],
    ['i was fueling lower engine', 'self @lowerEngine ~Fuel Engines'], ['i just got to shields', 'self @shields'], ['downloading in comms', 'self @comms ~Download Data'],
  ],
  'who I was with': [
    ['i was with red', 'with red'], ['red was with me', 'with red'], ['me and red were in elec', 'with red @electrical; self @electrical'], ['i was in admin w red then cafe, blue was alone in elec', 'with red @admin; self @admin before; self @cafeteria; saw blue @electrical'],
    ['red can vouch for me', 'with red'], ['i was with red and blue in cafe', 'with red @cafeteria; with blue @cafeteria; self @cafeteria'], ['i was w him the whole time', 'with red', { topic: 'red' }], ['red wasnt with me', 'notWith red'],
    ['you werent with me', 'notWith green', { prev: 'green' }], ['i wasnt with red', 'notWith red'], ['red wasnt in admin', 'notIn red @admin'], ['red was never in medbay i was there', 'notIn red @medbay; self @medbay'], ['i was with u in nav', 'with green @navigation; self @navigation', { prev: 'green' }],
    ['blue was with me the whole time its not him', 'with blue; clear blue'], ['i was with red in medbay he scanned', 'with red @medbay; self @medbay; clear red scan'],
  ],
  'who was where': [
    ['saw red in elec', 'saw red @electrical'], ['red was in nav', 'saw red @navigation'], ['red was near storage', 'saw red @storage'], ['saw red going to elec', 'saw red @electrical'], ['red left admin', 'saw red @admin'],
    ['saw blue and green in cafe', 'together blue green @cafeteria'], ['blue was with green', 'together blue green'], ['last i saw red he was in admin', 'saw red @admin'], ['he was in shields', 'saw red @shields', { topic: 'red' }],
    ['white was with green last i saw', 'together white green'], ['i saw red w yellow in shields', 'together red yellow @shields'], ['juno was in the reactor', 'saw pink @reactor'], ['blue was alone in elec', 'saw blue @electrical'],
    ['red ran past me towards nav', 'saw red @navigation'], ['green was in admin and pink was in o2', 'saw green @admin; saw pink @o2'], ['red said nav but i saw him in elec', 'accuse red; saw red @electrical'],
  ],
  'the body': [
    ['body in elec', 'body @electrical'], ['found him in nav', 'body @navigation'], ['white is dead in admin', 'body @admin'], ['its in storage', 'body @storage'], ['found white dead in o2', 'body @o2'], ['he died in nav', 'body @navigation', { topic: 'white' }],
    ['dead body in reactor', 'body @reactor'], ['he was in elec', 'body @electrical', { topic: 'white' }], ['the body was right outside medbay', 'body @medbay'], ['found white in comms, green was right there', 'body @comms; saw green @comms'],
    ['elec body', 'body @electrical'], ['i found the body in cafe by the vent', 'body @cafeteria'],
  ],
  'questions about where': [
    ['where', 'askBody'], ['where?', 'askBody'], ['where was the body', 'askBody'], ['wheres the body', 'askBody'], ['body?', 'askBody'], ['location', 'askBody'], ['where was it', 'askBody'], ['where did u find it', 'askBody'], ['where did he die', 'askBody'],
    ['where', 'askWhere all', { victim: null }], ['wya red', 'askWhere red'], ['red wya', 'askWhere red'], ['where were you red', 'askWhere red'], ['red where were u', 'askWhere red'], ['where was blue', 'askWhere blue'], ['where were you', 'askWhere green', { prev: 'green' }],
    ['where was everyone', 'askWhere all'], ['everyone say where they were', 'askWhere all'], ['where r u blue', 'askWhere blue'], ['blue where have you been', 'askWhere blue'], ['where was he', 'askWhere red', { topic: 'red' }], ['red whats your alibi', 'askWhere red'],
    ['red where were you? i saw you in elec', 'askWhere red; saw red @electrical'],
  ],
  'questions about why': [
    ['why', 'askWhy all'], ['why red', 'askWhy red'], ['y red', 'askWhy red'], ['why me', 'askWhy cyan'], ['proof?', 'askWhy all'], ['any proof', 'askWhy all'], ['whats ur proof', 'askWhy all'], ['how do you know', 'askWhy all'], ['how do you know its red', 'askWhy red'],
    ['why do u think its blue', 'askWhy blue'], ['why tho', 'askWhy all'], ['why are you voting me', 'askWhy cyan'], ['red?', 'askWhy red'], ['is it red?', 'askWhy red'], ['why him', 'askWhy red', { topic: 'red' }], ['any proof on yellow', 'askWhy yellow'],
  ],
  'questions about who': [
    ['who', 'askWho'], ['who sus', 'askWho'], ['who is it', 'askWho'], ['who do we vote', 'askWho'], ['any sus?', 'askWho'], ['anyone sus', 'askWho'], ['who did it', 'askWho'], ['any ideas', 'askWho'], ['who we voting', 'askWho'], ['whos the imposter', 'askWho'], ['thoughts?', 'askWho'],
    ['who killed him', 'askWho'], ['so who is it then', 'askWho'],
  ],
  'questions about what people saw': [
    ['who was near elec', 'askSaw all @electrical'], ['anyone see blue', 'askSaw blue'], ['did anyone see red', 'askSaw red'], ['who was with green', 'askSaw green'], ['anyone see anything', 'askSaw all'], ['did you see anyone', 'askSaw all'], ['has anyone seen yellow', 'askSaw yellow'],
    ['who saw red last', 'askSaw red'], ['can anyone vouch for red', 'askSaw red'], ['was anyone in elec', 'askSaw all @electrical'], ['who was with white', 'askSaw white'], ['what did you see', 'askSaw all'],
  ],
  'questions about tasks': [
    ['what task', 'askTask all'], ['what task red', 'askTask red'], ['what were you doing', 'askTask green', { prev: 'green' }], ['what task were u doing blue', 'askTask blue'], ['wat task', 'askTask all'], ['blue what task did you do', 'askTask blue'],
  ],
  roles: [
    ['im engi', 'role engineer'], ['im engineer i can vent', 'role engineer'], ['i can vent', 'role engineer'], ['im the scientist', 'role scientist'], ['i have vitals im sci', 'role scientist'], ['i vented bc im engineer', 'role engineer'], ['bro im the engineer', 'role engineer'],
  ],
  votes: [
    ['vote red', 'vote red'], ['voting red', 'vote red'], ['lets vote red', 'vote red'], ['im voting blue', 'vote blue'], ['vote him', 'vote red', { topic: 'red' }], ['vote red out', 'vote red'], ['everyone vote red', 'vote red'], ['i voted red', 'vote red'], ['going green', 'vote green'],
    ['get red out', 'vote red'], ['vote red or we lose', 'vote red'], ['its red vote him', 'accuse red; vote red'], ['who voted red', ''], ['vote brown', ''],
  ],
  skipping: [
    ['skip', 'skip'], ['skip vote', 'skip'], ['just skip', 'skip'], ['skiip', 'skip'], ['i say we skip', 'skip'], ['im skipping', 'skip'], ['no proof just skip', 'skip'], ['skip unless someone saw something', 'skip'], ['dont skip', ''], ['we cant skip', ''], ['if we skip we lose', ''],
    ['why skip', ''], ['nobody saw anything lets skip', 'skip'], ['skip i have no info', 'skip'],
  ],
  'backing up and denying': [
    ['yeah', 'agree'], ['true', 'agree'], ['+1', 'agree'], ['same', 'agree'], ['facts', 'agree'], ['fr', 'agree'], ['agreed', 'agree'], ['yep', 'agree'], ['no cap', 'agree'], ['thats true', 'agree'], ['nah', 'disagree'], ['cap', 'disagree'], ['no way', 'disagree'], ['lies', 'disagree'],
    ['thats a lie', 'disagree'], ['not true', 'disagree'], ['nope', 'disagree'], ['yeah its red', 'agree; accuse red'], ['no its blue', 'disagree; accuse blue'], ['yeah i was in admin', 'self @admin'],
  ],
  'nothing to see here': [
    ['hello everyone', ''], ['gg', ''], ['lol', ''], ['brb', ''], ['who died', ''], ['can we play mira next', ''], ['brown sus', ''], ['its brown', ''], ['rip white', ''], ['ok', ''], ['stop spamming', ''], ['im new to this game', ''], ['hurry up red', ''], ['i have no idea', ''],
    ['nice job guys', ''], ['if red is safe then its fine', ''], ['lights were off', ''], ['i need one more task', ''], ['the green house one', ''], ['????', ''], ['😂😂😂', ''],
  ],
  'a lot at once': [
    ['i was in nav, found white in weapons, saw red run towards o2', 'self @navigation; body @weapons; saw red @o2'], ['red and blue were with me so its green or pink', 'with red; with blue; either green pink'],
    ['i was doing wires in elec when red vented', 'self @electrical ~Fix Wiring; accuse red vent'], ['green sus he was in elec alone and didnt report', 'accuse green; saw green @electrical'], ['red is safe blue is sus', 'clear red; accuse blue'],
    ['not me i was in admin swiping, ask pink', 'self @admin ~Swipe Card; with pink'], ['yellow wya and why is blue so quiet', 'askWhere yellow'], ['saw black in cafe then he went to med', 'saw black @cafeteria; saw black @medbay'],
  ],
};

describe('smart bots understand people', () => {
  for (const [about, rows] of Object.entries(HEAR)) {
    it(about, () => {
      const wrong = rows.flatMap(([line, want, at = {}]) => {
        const l = listener(at.map, { topic: at.topic ?? null, previous: at.prev ?? null, victim: at.victim === undefined ? 'white' : at.victim });
        const got = say(understand(line, at.by ?? 'cyan', l));
        const wanted = want.split('; ').sort().join('; ');
        return got === wanted ? [] : [`"${line}": wanted [${wanted}], got [${got}]`];
      });
      expect(wrong.join('\n')).toBe('');
    });
  }
});

// ---- bots talking to bots ----

const WHO = 'Rex';
const OTHER = 'Juno';
const VICTIM = 'Nova';
const REASONS = (room: string, said: string): Reason[] => [
  { k: 'kill', victim: VICTIM, room }, { k: 'vent', room }, { k: 'shift', as: OTHER }, { k: 'atBody', victim: VICTIM }, { k: 'lastWith', victim: VICTIM, room }, { k: 'headed', room }, { k: 'faked', room }, { k: 'lied', said, actual: room }, { k: 'madeUp' },
  { k: 'story', other: OTHER }, { k: 'accused', by: OTHER, saw: 'kill' }, { k: 'accused', by: OTHER, saw: 'vent' }, { k: 'accused', by: OTHER, saw: 'shift' }, { k: 'accused', by: OTHER, saw: null }, { k: 'wrongVote', victim: VICTIM }, { k: 'defended', impostor: VICTIM }, { k: 'noAlibi' }, { k: 'only', room },
];
/** What a reason lets the listener believe was seen. Hearsay isn't seeing it. */
const SEEN: Partial<Record<Reason['k'], string>> = { kill: 'kill', vent: 'vent', shift: 'shift', faked: 'fake' };

type Check = (h: Heard[]) => boolean;
const some = (want: Partial<Heard> & { k: Heard['k'] }): Check => (h) => h.some((x) => Object.entries(want).every(([k, v]) => (x as unknown as Record<string, unknown>)[k] === v));
const all = (...c: Check[]): Check => (h) => c.every((x) => x(h));
const any = (...c: Check[]): Check => (h) => c.some((x) => x(h));
/** Nobody gets a finger pointed at them, except these. */
const blames = (...ok: string[]): Check => (h) => h.every((x) => !(x.k === 'accuse' || x.k === 'vote') || ok.includes(x.who));
const clears = (...ok: string[]): Check => (h) => h.every((x) => x.k !== 'clear' || ok.includes(x.who));
const nothing: Check = (h) => h.every((x) => x.k === 'agree' || x.k === 'disagree');

function talk(room: string, id: string, other: string, otherId: string, task: string): [Say, Check][] {
  const sus = (w: string | null = null): Check => all(some({ k: 'accuse', who: 'green', witness: w as null }), blames('green'), clears());
  const accused: Check = all(any(some({ k: 'accuse', who: 'green' }), some({ k: 'notWith', who: 'green' })), blames('green'), clears());
  const self: Check = some({ k: 'self', room: id });
  const quiet: Check = all(blames(), clears());
  return [
    [{ k: 'sawKill', who: WHO, victim: VICTIM, room }, sus('kill')], [{ k: 'sawKill', who: WHO, victim: VICTIM, room, again: true }, sus('kill')],
    [{ k: 'sawVent', who: WHO, room }, sus('vent')], [{ k: 'sawVent', who: WHO, room, again: true }, sus('vent')],
    [{ k: 'sawShift', who: WHO, as: OTHER, room }, sus('shift')], [{ k: 'sawShift', who: WHO, as: OTHER, room, again: true }, sus('shift')],
    [{ k: 'found', victim: VICTIM, room, near: [] }, all(some({ k: 'body', room: id }), quiet)],
    [{ k: 'found', victim: VICTIM, room, near: [WHO] }, all(some({ k: 'body', room: id }), some({ k: 'saw', who: 'green', room: id }), quiet)],
    [{ k: 'found', victim: VICTIM, room, near: [WHO, OTHER], last: { room: other, with: 'Echo' } }, all(some({ k: 'body', room: id }), some({ k: 'together', a: 'green', b: 'pink', room: id }), some({ k: 'together', a: 'white', b: 'orange', room: otherId }), quiet)],
    [{ k: 'found', victim: VICTIM, room, near: [], last: { room: other } }, all(some({ k: 'body', room: id }), some({ k: 'saw', who: 'white', room: otherId }), quiet)],
    [{ k: 'button' }, quiet], [{ k: 'button', who: WHO }, sus()], ...REASONS(room, other).map((why): [Say, Check] => [{ k: 'button', who: WHO, why }, accused]),
    [{ k: 'vitals', victim: VICTIM }, all(quiet, (h) => !h.length)], [{ k: 'askBody' }, some({ k: 'askBody' })], [{ k: 'tellBody', victim: VICTIM, room }, all(some({ k: 'body', room: id }), (h) => h.length === 1)],
    ...[null, task].flatMap((t): [Say, Check][] => {
      const does: Check = t ? some({ k: 'self', task: t }) : () => true;
      const before: Check = all(some({ k: 'self', room: otherId, before: true }), (h) => h.some((x) => x.k === 'self' && x.room === id && !x.before));
      return [
        [{ k: 'account', room, task: t }, all(self, does, quiet, (h) => h.length === 1)],
        [{ k: 'account', room, task: t, with: WHO }, all(self, does, quiet, some({ k: 'with', who: 'green' }))],
        [{ k: 'account', room, task: t, before: other }, all(before, does, quiet)],
        [{ k: 'account', room, task: t, with: WHO, before: other }, all(before, does, quiet, some({ k: 'with', who: 'green' }))],
        [{ k: 'account', room, task: t, saw: { who: WHO, room: other } }, all(self, does, quiet, some({ k: 'saw', who: 'green', room: otherId }))],
        [{ k: 'account', room, task: t, with: OTHER, before: other, saw: { who: WHO, room: other } }, all(self, does, quiet, some({ k: 'with', who: 'pink' }))],
        [{ k: 'defend', accuser: WHO, room, task: t }, all(self, does, quiet)],
        [{ k: 'defend', accuser: WHO, room, task: t, with: OTHER }, all(self, quiet, some({ k: 'with', who: 'pink' }))],
        [{ k: 'defend', accuser: WHO, room, task: t, with: OTHER, before: other }, all(before, quiet, some({ k: 'with', who: 'pink' }))],
      ];
    }),
    [{ k: 'myTask', task, room }, all(self, some({ k: 'self', task }), quiet)],
    [{ k: 'sawAt', who: WHO, room }, all(some({ k: 'saw', who: 'green', room: id }), quiet)], [{ k: 'sawAt', who: WHO, room, with: OTHER }, all(some({ k: 'together', a: 'green', b: 'pink', room: id }), quiet)],
    [{ k: 'didntSee', who: WHO }, (h) => !h.length], [{ k: 'confirm', who: WHO, room }, all(some({ k: 'saw', who: 'green', room: id }), quiet)],
    [{ k: 'couldnt', who: WHO, room }, all(some({ k: 'clear', who: 'green' }), some({ k: 'saw', who: 'green', room: id }), blames())],
    [{ k: 'vouch', who: WHO, room }, all(some({ k: 'with', who: 'green' }), blames())], [{ k: 'scanned', who: WHO }, all(some({ k: 'clear', who: 'green', scan: true }), blames())],
    [{ k: 'liar', who: WHO, said: other, actual: room }, all(sus(), some({ k: 'saw', who: 'green', room: id }))], [{ k: 'notThere', who: WHO, room }, sus()], [{ k: 'notWithMe', who: WHO }, all(some({ k: 'notWith', who: 'green' }), blames('green'), clears())],
    [{ k: 'conflict', a: WHO, b: OTHER }, all((h) => h.some((x) => x.k === 'either' && x.who.join() === 'green,pink'), quiet)],
    [{ k: 'accuse', who: WHO }, sus()], [{ k: 'agree', who: WHO }, sus()], [{ k: 'counter', accuser: WHO }, all(any(sus(), some({ k: 'vote', who: 'green' })), blames('green'))],
    ...REASONS(room, other).flatMap((why): [Say, Check][] => {
      const seen = SEEN[why.k];
      const right: Check = seen ? some({ k: 'accuse', who: 'green', witness: seen as 'kill' }) : (h) => h.every((x) => x.k !== 'accuse' || !x.witness);
      return [
        [{ k: 'accuse', who: WHO, why }, all(sus(seen), right)], [{ k: 'agree', who: WHO, why }, all(sus(seen), right)], [{ k: 'counter', accuser: WHO, why }, all(sus(seen), right)], [{ k: 'because', who: WHO, why }, all(accused, right)],
        [{ k: 'voting', who: WHO, why }, all(some({ k: 'vote', who: 'green' }), blames('green'), clears(), right)],
      ];
    }),
    [{ k: 'doubt', who: WHO }, all(quiet, any(some({ k: 'askWhy', who: 'green' }), some({ k: 'askSaw' })))], [{ k: 'engineer' }, all(some({ k: 'role', role: 'engineer' }), (h) => h.length === 1)],
    [{ k: 'askWhere', who: WHO }, all(some({ k: 'askWhere', who: 'green' }), quiet)], [{ k: 'askSaw', who: WHO }, all(some({ k: 'askSaw', who: 'green' }), quiet)], [{ k: 'askWhy', who: WHO }, all(some({ k: 'askWhy', who: 'green' }), quiet)],
    [{ k: 'voting', who: WHO }, all(some({ k: 'vote', who: 'green' }), blames('green'))], [{ k: 'mustVote', who: WHO }, all(some({ k: 'vote', who: 'green' }), blames('green'), (h) => !h.some((x) => x.k === 'skip'))],
    [{ k: 'noIdea' }, nothing], [{ k: 'skip' }, all(some({ k: 'skip' }), (h) => h.length === 1)], [{ k: 'nothing', room }, all(self, (h) => h.length === 1)],
  ];
}

describe("smart bots understand each other's lines, however they are typed", () => {
  for (const map of ['skeld', 'mira', 'polus'] as const) {
    it(map, () => {
      const l = listener(map);
      // Polus has two rooms called Decontamination: by name you can't tell which.
      const rooms = l.rooms.filter((r, i) => l.rooms.findIndex((o) => o.name === r.name) === i);
      const tasks = Object.values(TASK_DEFS).map((t) => t.name);
      const rng = makeRng(11);
      const wrong = new Map<string, string>();
      rooms.forEach((r, i) => {
        const other = rooms[(i + 5) % rooms.length];
        for (const [j, [s, ok]] of talk(r.name, r.id, other.name, other.id, tasks[(i * 3 + map.length) % tasks.length]).entries()) for (let n = 0; n < 8; n++) {
          const line = typed(render(s, rng), (['plain', 'lazy', 'neat', 'chatty'] as const)[(n + j) % 4], rng);
          const h = understand(line, 'cyan', l);
          if (!ok(h)) wrong.set(`${s.k} ${'why' in s && s.why ? s.why.k : ''}`, `"${line}" -> ${say(h)}`);
        }
      });
      expect([...wrong].map((w) => w.join(': ')).join('\n')).toBe('');
    });
  }
});
