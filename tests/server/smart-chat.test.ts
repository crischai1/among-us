import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { typed } from '../../server/bots/lines';
import { render, type Reason, type Say } from '../../server/bots/smart/lines';
import { understand, type Heard, type SmartListener } from '../../server/bots/smart/listen';
import { getMap } from '../../shared/map';
import { makeRng } from '../../shared/rng';
import { TASK_DEFS, taskName } from '../../shared/rules/tasks';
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
    case 'either': return `either ${h.of.join(' ')}`;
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
  'asking someone by name, with no question mark': [
    // Read as someone saying they saw it, these would get an innocent player thrown out.
    ['red did you kill white', 'askWhy red', { prev: 'green' }], ['red did u vent', 'askWhy red', { prev: 'green' }], ['red are you the imposter', 'askWhy red', { prev: 'green' }], ['red did he vent', 'askWhy red'],
    ['has red vented', 'askWhy red'], ['red did you do the wires', 'askTask red', { prev: 'green' }], ['red were you in o2', 'askWhere red', { prev: 'green' }], ['red did you see green', 'askSaw green', { prev: 'blue' }],
    ['red you vented', 'accuse red vent', { prev: 'green' }], ['did you vent red', 'askWhy red', { prev: 'green' }],
  ],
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
    // The bots end their own lines like this. Passing by isn't where they ended up.
    ['lower engine then electrical. mia can vouch. rex was in lower engine when i went by lol', 'self @electrical; self @lowerEngine before; with blue; saw green @lowerEngine'], ['rex was in admin when i went by tbh', 'saw green @admin'], ['i was by admin', 'self @admin'],
    ['i was in nav, found white in weapons, saw red run towards o2', 'self @navigation; body @weapons; saw red @o2'], ['red and blue were with me so its green or pink', 'with red; with blue; either green pink'],
    ['i was doing wires in elec when red vented', 'self @electrical ~Fix Wiring; accuse red vent'], ['green sus he was in elec alone and didnt report', 'accuse green; saw green @electrical'], ['red is safe blue is sus', 'clear red; accuse blue'],
    ['not me i was in admin swiping, ask pink', 'self @admin ~Swipe Card; with pink'], ['yellow wya and why is blue so quiet', 'askWhere yellow'], ['saw black in cafe then he went to med', 'saw black @cafeteria; saw black @medbay'],
  ],
  'more of the same, the way it really comes': [
    ['GUYS ITS YELLOW I SAW HIM VENT IN ELEC', 'accuse yellow vent @electrical'], ['just saw yellow go in a vent', 'accuse yellow vent'], ['yellow turned into black right in front of me', 'accuse yellow shift'], ['i have no proof but i think its black', 'accuse black'], ['black sus ngl fr fr', 'accuse black'],
    ['sus black', 'accuse black'], ['the killer is black', 'accuse black'], ['i think i saw pink vent', 'accuse pink vent'], ['i think pink vented', 'accuse pink'], ['pink might have vented', ''], ['orange says he saw pink kill', 'accuse pink'], ['someone saw pink vent', 'accuse pink'], ['we saw pink vent', 'accuse pink vent'],
    ['i didnt see pink vent', ''], ['no way pink killed him', 'clear pink'], ['pink couldnt have done it he was with me', 'clear pink; with pink'], ['pink has no alibi', 'accuse pink'], ['red vented but hes engi', ''], ['i saw the vent open in elec', ''], ['red couldve killed me but didnt', ''],
    ['bc he vented', 'accuse black vent', { topic: 'black' }], ['because i saw him', '', { topic: 'black' }], ['red knew where the body was', ''], ['its the same person who voted wrong last time', ''], ['i believe blue', 'clear blue'], ['i believe its blue', 'accuse blue'], ['dont believe red', 'accuse red'],
    ['red said he was in nav', ''], ['pink said he was in medbay but i was in medbay and he wasnt there', 'accuse pink; self @medbay; notIn pink @medbay'], ['lime isnt it, he was with me in weapons', 'clear lime; self @weapons; with lime @weapons'], ['everyone is sus', ''], ['no one is sus', ''],
    ['i wont vote red', 'clear red'], ['stop voting red its not him', 'clear red'], ['should we vote red', 'vote red'], ['red gotta go', 'vote red'], ['lets kick red', 'vote red'], ['dont u dare skip', ''], ['i dont think we should skip', ''], ['no info skip', 'skip'], ['we have 7 people just skip', 'skip'],
    ['me, orange and lime were in cafe', 'self @cafeteria; with orange @cafeteria; with lime @cafeteria'], ['i saw orange lime and pink in cafe', 'together orange lime @cafeteria; together orange pink @cafeteria'], ['nav -> o2 -> weps', 'self @navigation before; self @o2 before; self @weapons'],
    ['i was nowhere near elec', ''], ['was at reactor doing simon', 'self @reactor ~Start Reactor'], ['i was on cams and saw red go into elec', 'self @security; saw red @electrical'], ['saw red vent on cams', 'accuse red vent'], ['wait a sec', ''],
    ['white dead elec', 'body @electrical'], ['found in elec vent', 'body @electrical'], ['on fire in here', ''], ['who were you with', 'askWhere green', { prev: 'green' }], ['black what were you doing in shields', 'askTask black'], ['when did he die', ''], ['which of you did it', ''],
    ['you were with me', 'with green', { prev: 'green' }], ['no its you', 'disagree; accuse green', { prev: 'green' }], ['youre right', 'agree', { prev: 'green' }], ['agree with blue', 'agree'], ['blue pls', ''], ['no blue', ''], ['is red dead', ''], ['good job red', ''], ['red shut up', ''],
    ['saw pink go outside', 'saw pink @outside', { map: 'polus' }], ['i was fixing the weather node outside', 'self @outside ~Fix Weather Node', { map: 'polus' }], ['pink was on balc when i left', 'saw pink @balcony', { map: 'mira' }], ['found him in the greenhouse next to the door', 'body @greenhouse', { map: 'mira' }],
  ],
  'giving themselves up': [
    ['im the impostor', 'confess'], ['i killed white', 'confess'], ['it was me', 'confess'], ['i did it', 'confess'], ['vote me', 'confess'], ['vote me out', 'confess'], ['ok you got me', 'confess'],
    ['why would i kill him', ''], ['if i was impostor id have killed you', ''], ['if i was impostor', ''], ['you think im the impostor?', ''], ['dont vote me', ''], ['who said it was me', ''],
    ['it was me who found the body', ''], ['im the imposter?', ''], ['vote me and you lose', ''], ['if you vote me you lose', ''], ['i would never kill white', ''], ['i killed nobody', ''], ['i killed no one', ''],
    ['i didnt do it', ''], ['its me or pink', ''], ['its me pink', ''], ['why would i vote me', ''], ['you guys are voting me lol', ''], ['everyone voting me is dumb', ''], ['if u vote me out its gg', ''],
    ['black kill me', ''], ['imagine if i was imp', ''], ['i wish i was imp', ''], ['im not imp', ''], ['am i the imp?', ''], ['pink thinks im the imp', ''], ['pink thinks i killed white', ''], ['pink says i did it', ''],
    ['black accused me and im not the imp', ''], ['last game i was imp', ''], ['i was imp last round', ''], ['fine it was me', 'confess'], ['yes im the impostor', 'confess'], ['i am the impostor', 'confess'],
    ['ok ok i killed white', 'confess'], ['yeah i killed him so what', 'confess'], ['i killed white in elec', 'confess'], ['you caught me', 'confess'], ['just vote me out already', 'confess'], ['u can vote me', 'confess'],
    ['pink said he didnt do it', ''], ['pink said im imp', ''], ['pink said black is imp', ''],
  ],
  'taking it back': [
    ['jk', 'takeBack'], ['just kidding', 'takeBack'], ['im joking', 'takeBack'], ['i made it up', 'takeBack'], ['nvm its not pink', 'clear pink; takeBack'], ['nvm', 'takeBack'], ['wait no i was wrong', 'takeBack'],
    ['ok maybe not red', 'clear red; takeBack'], ['misclick sorry', ''], ['not kidding its pink', 'accuse pink'], ['no joke it was pink', 'accuse pink'], ['you must be joking', ''], ['are you kidding me', ''],
    ['is this a joke', ''], ['i kill people for a living jk', 'takeBack'], ['ok i lied', 'takeBack'], ['i lied about pink', 'clear pink; takeBack'], ['wait im wrong', 'takeBack'],
    ['wait nvm it was yellow', 'accuse yellow; takeBack'], ['pink vented jk', 'takeBack'], ['its pink jk', 'takeBack'], ['pink is sus, nvm', 'takeBack'], ['pink is sus nvm its black', 'accuse black; takeBack'],
    ['nvm skip', 'skip; takeBack'], ['nvm vote pink', 'takeBack; vote pink'],
  ],
  'putting it right': [
    ['i didn\'t', ''], ['nobody votes me', ''], ['i thought pink was sus but its yellow', 'accuse yellow'], ['pink killed yellow no wait it was orange', 'accuse orange kill'], ['yellow didnt see anything', ''],
    ['i didnt see yellow', ''], ['it wasnt me', ''], ['it wasnt me it was pink', 'accuse pink'], ['its not me', ''], ['thats me', ''], ['black voted me', ''], ['i vented', 'role engineer'], ['guilty as charged lol', ''],
    ['my mistake', ''], ['sorry pink', ''], ['im sorry pink its not you', 'clear pink'], ['i didnt make it up', ''], ['im not making this up', ''], ['why would i make that up', ''],
    ['you made that up', 'accuse pink', { prev: 'pink' }], ['black vented, wait no yellow', 'accuse yellow vent'], ['black killed white i mean yellow', 'accuse yellow kill'], ['i was in cafe i mean nav', 'self @navigation'],
    ['body in elec sorry i meant storage', 'body @storage'], ['black i mean yellow', 'accuse yellow'], ['its black no its yellow', 'accuse yellow'], ['its black actually its yellow', 'accuse yellow'],
    ['vote black actually vote yellow', 'vote yellow'], ['vote black no wait yellow', 'vote yellow'], ['i saw black in nav no wait it was yellow', 'saw yellow @navigation'], ['i was with black sorry yellow', 'with yellow'],
    ['i thought black was sus but he was with me', 'with black'], ['i thought it was black but its def yellow', 'accuse yellow'], ['i was gonna vote black but yellow is way more sus', 'accuse yellow'],
    ['i was gonna say black but he scanned', 'clear black scan'], ['black seemed sus but its yellow', 'accuse yellow'], ['i was sure it was black but it was yellow', 'accuse yellow'],
    ['it was black not yellow', 'accuse black; clear yellow'], ['it was black, not yellow', 'accuse black; clear yellow'], ['i saw black vent not yellow', 'accuse black vent'], ['i saw black and yellow but not pink', ''],
    ['black was in nav but not yellow', 'saw black @navigation'], ['black was with me but not yellow', 'with black'], ['i was with black and not yellow', 'with black'],
    ['i trust black but not yellow', 'accuse yellow; clear black'], ['i trust black not yellow', 'accuse yellow; clear black'], ['vote black not yellow', 'vote black'], ['i can vouch for black but not yellow', 'clear black'],
    ['black is sus but not yellow', 'accuse black; clear yellow'], ['black is clear but not yellow', 'clear black'], ['black is sus sorry pink', 'accuse black'], ['black vented i caught him', 'accuse black vent'],
    ['caught black venting', 'accuse black vent'], ['i caught pink in elec', 'saw pink @electrical'],
  ],
  'what others say about me': [
    ['im not lying', ''], ['yellow you didnt see me do anything', ''], ['pink made it up', 'accuse pink'], ['pink is lying i never vented', 'accuse pink'], ['pink said he saw me vent and thats a lie', 'accuse pink'],
    ['pink said they saw me kill white thats a lie', 'accuse pink'], ['pink said it was him', 'accuse pink'], ['pink said its not him', ''], ['pink admitted it was black', 'accuse black'], ['pink confessed', 'accuse pink'],
    ['pink said hes imp', 'accuse pink'], ['pink literally said its him', 'accuse pink'], ['pink admitted to killing white', 'accuse pink'], ['pink admitted he killed white', 'accuse pink'],
    ['pink just confessed vote pink', 'accuse pink; vote pink'], ['pink confessed in chat lol', 'accuse pink'],
  ],
  'a bit of everything': [
    ['bruh it was me the whole time', 'confess'], ['yeah yeah i did it whatever', 'confess'], ['ok fine im the killer', 'confess'], ['i cant believe you guys didnt catch me im imp', 'confess'],
    ['im not saying im imp but', ''], ['black is imp and im not', 'accuse black'], ['lol imagine thinking im the imp', ''], ['gg you got me', 'confess'], ['just vote me idc', 'confess'], ['if its me then vote me', ''],
    ['ur all voting me for no reason', ''], ['wait i mixed them up it was black not pink', 'accuse black; clear pink; takeBack'], ['actually nvm i trust pink', 'clear pink; takeBack'],
    ['i change my mind its yellow', 'accuse yellow; takeBack'], ['i take back what i said about pink', 'clear pink; takeBack'], ['forget what i said about pink', 'clear pink; takeBack'],
    ['im just messing with u', 'takeBack'], ['lol jk pink is fine', 'clear pink; takeBack'], ['sorry i was looking at the wrong person', ''], ['i swore it was pink but he scanned', 'clear pink scan'],
    ['i had pink as sus but yellow just vented', 'accuse yellow vent'], ['not black, yellow', 'accuse yellow; clear black'], ['everyone but pink was in cafe', ''], ['i saw everyone except pink', ''],
    ['only pink wasnt in cafe', 'notIn pink @cafeteria'], ['i passed yellow in storage but not black', 'saw yellow @storage'], ['black is framing me i never touched white', 'accuse black'],
    ['black is making stuff up', 'accuse black'], ['black never saw me do anything hes lying', 'accuse black'], ['why is black lying about me', 'accuse black'], ['black said he did it lmaooo', 'accuse black'],
    ['black already admitted he vented', 'accuse black'], ['uploading data in admin then went storage', 'self @admin ~Download Data before; self @storage'],
    ['i was at weapons accepting the diverted power', 'self @weapons ~Divert Power'], ['i did download in cafe then upload in admin', 'self @admin ~Download Data; self @cafeteria ~Download Data before'],
    ['white was last seen with green in nav', 'together white green @navigation'], ['last time i saw white they were with green', 'together white green'],
    ['okay i admit it it was me', 'confess'], ['ngl im the imp vote me', 'confess'], ['you got me', 'confess'], ['im imposter and i killed white lmao', 'confess'], ['im not the impostor bro', ''],
    ['nobody is voting me right', ''], ['if i was imp id have killed you already', '', { prev: 'green' }], ['you guys think im the impostor?', ''], ['jk jk', 'takeBack'], ['im kidding about pink', 'clear pink; takeBack'],
    ['sorry i meant orange not pink', 'accuse orange; clear pink'], ['scratch that its orange', 'accuse orange; takeBack'], ['my bad it wasnt pink', 'clear pink; takeBack'], ['i was wrong about pink', 'clear pink; takeBack'],
    ['wait no its orange', 'accuse orange'], ['not pink i meant black', 'accuse black; clear pink'], ['i thought it was pink but he was with me', 'with pink'], ['at first i thought lime but no its yellow', 'accuse yellow'],
    ['pink vented wait no it was black', 'accuse black vent'], ['i saw black kill, sorry i mean orange', 'accuse orange kill'], ['saw lime in cafe but not yellow', 'saw lime @cafeteria'],
    ['i was with lime not yellow', 'with lime'], ['lime was in cafe, yellow wasnt', 'notIn yellow @cafeteria; saw lime @cafeteria'], ['only saw lime', ''], ['i saw everyone except yellow', ''],
    ['everyone was in cafe except yellow', ''], ['yellow is lying about seeing me vent', 'accuse yellow'], ['yellow says i vented but i cant even vent', ''], ['yellow you didnt see me kill anyone stop lying', 'accuse yellow'],
    ['yellow made that up', 'accuse yellow'], ['yellow just confessed', 'accuse yellow'], ['yellow basically admitted it', 'accuse yellow'], ['yellow said hes the impostor', 'accuse yellow'],
    ['uploading in admin', 'self @admin ~Download Data'], ['i was accepting power in shields', 'self @shields ~Divert Power'], ['grabbing the watering can in storage', 'self @storage ~Water Plants', { map: 'mira' }],
    ['i filled the jug in boiler then office', 'self @boiler ~Replace Water Jug before; self @office', { map: 'polus' }], ['was turning on the weather node', 'self ~Fix Weather Node', { map: 'polus' }],
    ['green was the last one to see white alive', 'together green white'],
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
  { k: 'kill', victim: VICTIM, room }, { k: 'vent', room }, { k: 'shift', as: OTHER }, { k: 'atBody', victim: VICTIM }, { k: 'lastWith', victim: VICTIM, room, alone: true }, { k: 'lastWith', victim: VICTIM, room, alone: false }, { k: 'framed' }, { k: 'confessed' }, { k: 'headed', room }, { k: 'faked', room }, { k: 'lied', said, actual: room }, { k: 'madeUp' },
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
    [{ k: 'conflict', a: WHO, b: OTHER }, all((h) => h.some((x) => x.k === 'either' && x.of.join() === 'green,pink'), quiet)],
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
        for (const [j, [s, ok]] of talk(r.name, r.id, other.name, other.id, tasks[(i * 3 + map.length) % tasks.length]).entries()) for (let n = 0; n < 4; n++) {
          const line = typed(render(s, rng), (['plain', 'lazy', 'neat', 'chatty'] as const)[(n + j) % 4], rng);
          const h = understand(line, 'cyan', l);
          if (!ok(h)) wrong.set(`${s.k} ${'why' in s && s.why ? s.why.k : ''}`, `"${line}" -> ${say(h)}`);
        }
      });
      expect([...wrong].map((w) => w.join(': ')).join('\n')).toBe('');
    });
  }
});

describe('the way a bot ends its sentences', () => {
  it('changes nothing about what they mean', () => {
    const rng = makeRng(3);
    const wrong = new Map<string, string>();
    for (const map of ['skeld', 'mira', 'polus'] as const) {
      const l = listener(map);
      const [room, other] = l.rooms;
      for (const [s] of talk(room.name, room.id, other.name, other.id, 'Fix Wiring')) for (let n = 0; n < 10; n++) {
        const line = render(s, rng);
        if (/[?!]$/.test(line)) continue;
        // A lost "yeah" does no harm.
        const heard = (t: string) => say(understand(t, 'cyan', l).filter((h) => h.k !== 'agree'));
        const plain = heard(line);
        for (const odd of [`${line} lol`, `${line} tbh`, `ok so ${line}`]) {
          const got = heard(odd);
          if (got !== plain) wrong.set(`${s.k} ${odd.replace(line, '...')}`, `"${odd}": [${got}], not [${plain}]`);
        }
      }
    }
    expect([...wrong.values()].join('\n')).toBe('');
  }, 60_000);
});

describe('every task on every map', () => {
  // Half of a two-part task goes by another name ("Upload Data"), and the room after a name nobody knows gets lost.
  for (const map of ['skeld', 'mira', 'polus'] as const) {
    it(map, () => {
      const l = listener(map);
      const m = getMap(map);
      const rng = makeRng(23);
      const wrong = new Map<string, string>();
      for (const rec of m.def.tasks) for (const [step, ids] of rec.steps.entries()) for (const id of ids) {
        const room = m.def.rooms.find((x) => x.id === m.stations.get(id)!.room);
        if (!room || room.outdoor) continue;
        const task = taskName({ type: rec.type, step });
        const base = TASK_DEFS[rec.type].name;
        // Two rooms can share a name: either will do.
        const here = (x: string | undefined) => l.rooms.find((o) => o.id === x)?.name === room.name;
        const right = (h: Heard[], doing: boolean) => h.some((x) => x.k === 'self' && here(x.room) && !x.before && (!doing || x.task === base)) && blames()(h) && clears()(h);
        for (const before of [undefined, l.rooms.find((o) => o.name !== room.name)!.name]) for (const who of [undefined, WHO]) for (let n = 0; n < 8; n++) {
          const line = typed(render({ k: 'account', room: room.name, task, with: who, before }, rng), (['plain', 'lazy', 'neat', 'chatty'] as const)[n % 4], rng);
          if (!right(understand(line, 'cyan', l), false)) wrong.set(`${task}${before ? ' before' : ''}${who ? ' with' : ''}`, `"${line}" -> ${say(understand(line, 'cyan', l))}`);
        }
        // The way the task list words it.
        for (const line of [`i was doing ${task} in ${room.name}`, `${task} in ${room.name}`.toLowerCase(), `was in ${room.name} doing ${task} with rex`]) if (!right(understand(line, 'cyan', l), true)) wrong.set(line, say(understand(line, 'cyan', l)));
      }
      expect([...wrong].map((w) => w.join(': ')).join('\n')).toBe('');
    });
  }
});

describe('names', () => {
  const crowd = (names: [string, number][]): SmartListener => ({ players: names.map(([name, color], i) => ({ id: `p${i}`, name, color, dead: false })), rooms: getMap('skeld').def.rooms, victim: null, topic: null, previous: null });
  // The one talking is p0.
  const odd = crowd([['Cris', 10], ['The', 0], ['Me', 1], ['Skip', 2], ['Red', 3], ['Admin', 4], ['Dead', 5], ['xX_Bob_Xx', 6], ['Player 3', 7], ['Zoë', 8], ['大きい', 9]]);
  const cases: [string, string][] = [
    // Red is the name of whoever wears pink, so "red" is them, and the one in red goes by "The".
    ['red sus', 'accuse p4'], ['pink sus', 'accuse p4'], ['its the', ''], ['the is sus', 'accuse p1'], ['vote The', 'vote p1'], ['vote the guy in red', 'vote p4'], ['i saw the body', ''], ['i was in the cafe', 'self @cafeteria'],
    ['its me', 'confess'], ['it was not me', ''], ['blue killed him', 'accuse p2 kill'], ['tell me', ''], ['skip', 'skip'], ['lets skip', 'skip'], ['vote skip', 'skip'], ['skip is sus', 'accuse p3'], ['i was with skip', 'with p3'], ['green vented', 'accuse p3 vent'], ['just skip and move on', 'skip'],
    ['i was in admin', 'self @admin'], ['admin', 'self @admin'], ['admin vented', 'accuse p5 vent'], ['orange was in admin', 'saw p5 @admin'], ['white is dead', ''], ['found a dead body in nav', 'body @navigation'],
    ['bob vented', 'accuse p7 vent'], ['xx_bob_xx sus', 'accuse p7'], ['xX_Bob_Xx sus', 'accuse p7'], ['player 3 sus', 'accuse p8'], ['p3 sus', 'accuse p8'], ['player3 sus', 'accuse p8'], ['zoe sus', 'accuse p9'], ['Zoë is lying', 'accuse p9'], ['大きい sus', 'accuse p10'],
  ];
  it('odd ones work and ordinary words stay ordinary', () => {
    expect(cases.flatMap(([line, want]) => (say(understand(line, 'p0', odd)) === want ? [] : [`"${line}": wanted [${want}], got [${say(understand(line, 'p0', odd))}]`])).join('\n')).toBe('');
  });
  it('a name two people share means neither, unless something says which', () => {
    const l = crowd([['Cris', 10], ['Nova', 0], ['nova', 1], ['Rex', 2], ['xX_Rex_Xx', 3], ['Big Bob', 4], ['BIG BOB', 5]]);
    const rows: [string, string, string?][] = [
      ['nova vented', ''], ['its nova', ''], ['vote nova', ''], ['nova is safe', ''], ['i was with nova in elec', 'self @electrical'], ['where were you nova', ''], ['i saw nova in nav', ''], ['nova killed rex', ''], ['its nova or rex', ''], ['big bob sus', ''], ['bigbob sus', ''], ['bob sus', ''],
      ['red vented', 'accuse p1 vent'], ['red nova vented', 'accuse p1 vent'], ['nova (blue) vented', 'accuse p2 vent'], ['nova, the blue one, vented', 'accuse p2 vent'], ['blue nova sus', 'accuse p2'], ['vote red not blue', 'vote p1'], ['orange big bob is lying', 'accuse p5'],
      ['nova vented', 'accuse p2 vent', 'p2'], ['its nova', 'accuse p1', 'p1'], ['its nova', '', 'p3'], ['red nova vented', 'accuse p1 vent', 'p2'],
      // Close, but not the same name.
      ['rex vented', 'accuse p3 vent'], ['xX_Rex_Xx vented', 'accuse p4 vent'],
    ];
    expect(rows.flatMap(([line, want, topic]) => { const got = say(understand(line, 'p0', { ...l, topic: topic ?? null })); return got === want ? [] : [`"${line}" (${topic}): wanted [${want}], got [${got}]`]; }).join('\n')).toBe('');
  });
  it('two people called Red go by their colours', () => {
    const l = crowd([['Cris', 10], ['Red', 0], ['red', 1], ['Rex', 2]]);
    for (const [line, want] of [['red vented', 'accuse p1 vent'], ['its blue', 'accuse p2'], ['i was with red not blue', 'with p1']]) expect(say(understand(line, 'p0', l)), line).toBe(want);
  });
  it('an ordinary word for a name keeps out of ordinary sentences', () => {
    const l = crowd([['Cris', 10], ['Sus', 0], ['Where', 1], ['Not', 2], ['Vote', 3], ['Who', 4], ['Was', 5], ['Lol', 6], ['Ok', 7], ['Vent', 8], ['No', 9]]);
    for (const line of ['where was the body', 'who is it', 'i was in nav', 'lol', 'ok', 'no', 'i did not vent', 'no one was there', 'who was near elec', 'not me', 'ok where']) expect(understand(line, 'p0', l).every((h) => !['accuse', 'vote', 'clear', 'saw', 'with'].includes(h.k)), line).toBe(true);
  });
});

describe('any input at all', () => {
  const l = listener('polus', { topic: 'red', previous: 'green' });
  // Most colours belong to nobody here.
  const few = { ...l, players: l.players.filter((p) => ['cyan', 'white', 'red'].includes(p.id)), previous: null };
  it('never throws, however strange', () => {
    const rng = makeRng(5);
    // Everything in the tables above shuffled together, plus some nonsense.
    const table = Object.values(HEAR).flat().flatMap(([line]) => line.split(' '));
    const bits = [...table, ...table, 'brown', 'someone', 'red', 'blue', 'he', 'you', 'i', 'was', 'saw', 'vent', 'killed', 'in', 'elec', 'with', 'and', 'or', 'if', 'not', 'its', 'why', 'where', 'who', '?', ',', '.', '...', 'then', 'before', 'that', 'said', 'think', 'skip', 'vote', 'me', '@3', '#5', '%2', '@x', '#99', '%99', '@99', '\u0000', '😂', 'e\u0301', '日本語', 'ﷺ', '\ud800', '(', '[', '*', '\\', '$&', 'constructor', '__proto__', 'toString', '+1', '^', "'", 'proof', 'outside', 'wires', 'no', 'yeah'];
    for (let i = 0; i < 12000; i++) {
      const text = Array.from({ length: 1 + Math.floor(rng() * 14) }, () => bits[Math.floor(rng() * bits.length)]).join(rng() < 0.9 ? ' ' : '');
      // Only people and rooms that exist, and nobody accuses themselves or the dead.
      const fine = understand(text, 'cyan', i % 2 ? l : few).every((h) => (!('who' in h) || h.who === null || PEOPLE.some(([id]) => id === h.who)) && (!('room' in h) || !h.room || l.rooms.some((r) => r.id === h.room))
        && ((h.k !== 'accuse' && h.k !== 'vote' && h.k !== 'clear') || (h.who !== 'cyan' && h.who !== 'white')));
      if (!fine) expect(understand(text, 'cyan', i % 2 ? l : few), text).toEqual([]);
    }
    for (const odd of ['', ' ', '\n\n', '?', undefined as unknown as string, null as unknown as string, 7 as unknown as string]) expect(understand(odd, 'cyan', l).length).toBe(0);
    understand('red sus', 'nobody', { ...l, players: [], rooms: [], topic: 'gone', previous: 'gone', victim: 'gone' });
  });
  // One careless pattern can take twice as long for every word added, which freezes the whole server. Lines grow a
  // few words at a time here, so a bad one is caught while it's merely slow.
  const LIMIT_MS = 10;
  const tooSlow = (unit: string): string | null => {
    for (let n = 4; ; n += 4) {
      const line = `${unit} `.repeat(n).slice(0, 200);
      let best = Infinity;
      // Best of three: the computer may be busy with something else.
      for (let i = 0; i < 3 && best > LIMIT_MS; i++) {
        const t = performance.now();
        understand(line, 'cyan', l);
        best = Math.min(best, performance.now() - t);
      }
      if (best > LIMIT_MS) return `"${unit}" x${n}: ${best.toFixed(0)} ms`;
      if (line.length === 200) return null;
    }
  };
  /** Every word the parser has heard of, straight from its source. */
  const known = [...new Set(readFileSync(new URL('../../server/bots/smart/listen.ts', import.meta.url), 'utf8').toLowerCase().match(/[a-z0-9]+/g))];
  it('takes no longer over any word said again and again', () => {
    for (const line of Object.values(HEAR).flat()) understand(line[0], 'cyan', l); // warm up
    const odd = ['@red', '@name', ',', '.', '?', '!', '&', '+1', '^', '->', '/', '(', '*', "'", '\u0301', 'ﷺ', '😂', 'x', 'Player 3', 'xX_Bob_Xx', 'i can', 'in front of', 'no proof', 'do you have any proof', 'bar never moved', 'went out in the', 'saw red in', 'either red', 'one of red', 'red and', 'red and i', 'he said', 'if not', 'who was', 'a'.repeat(40)];
    expect(known.length).toBeGreaterThan(1500);
    expect([...known, ...odd].map(tooSlow).filter(Boolean).slice(0, 10)).toEqual([]);
  }, 60_000);
  it('takes no longer over any two words taking turns', () => {
    const count = new Map<string, number>();
    for (const w of Object.values(HEAR).flat().flatMap(([line]) => line.toLowerCase().split(' '))) count.set(w, (count.get(w) ?? 0) + 1);
    const common = [...new Set([...[...count].sort((x, y) => y[1] - x[1]).slice(0, 55).map(([w]) => w), 'going', 'being', 'can', 'yes', 'with', 'the', 'a', ','])];
    const bad: string[] = [];
    for (const x of common) for (const y of common) if (x !== y && bad.length < 10) bad.push(...[tooSlow(`${x} ${y}`)].filter((w) => w !== null));
    expect(bad).toEqual([]);
  }, 60_000);
  it('reads no further than the game lets anyone type', () => {
    const t = performance.now();
    understand('i was in elec with red and then '.repeat(20_000), 'cyan', l);
    expect(understand(`${'lol '.repeat(60)}red vented`, 'cyan', l)).toEqual([]);
    expect(performance.now() - t).toBeLessThan(250);
  });
});

describe('how smart bots talk', () => {
  const rng = makeRng(2);
  const says = getMap('polus').def.rooms.flatMap((r) => talk(r.name, r.id, 'Specimen Room', 'specimen', 'Align Engine Output').map(([s]) => s));
  it('keeps it short and plain', () => {
    for (const s of says) for (let i = 0; i < 12; i++) {
      const line = render(JSON.parse(JSON.stringify(s).replaceAll('Rex', 'Captain Cris').replaceAll('Juno', 'xX_Bobby_Xx').replaceAll('Nova', 'MrWhiskers99')) as Say, rng);
      expect(line.length, line).toBeLessThan(121);
      expect(/undefined|null|\s{2}|\s[,.?]|[^\x20-\x7e]|(?:in|to|near|into) outside/i.test(line), line).toBe(false);
    }
  });
  it('has more than one way to say everything', () => {
    const ways = (s: Say) => new Set(Array.from({ length: 150 }, () => render(s, rng))).size;
    for (const s of says.slice(0, talk('Admin', 'admin', 'O2', 'o2', 'Fix Wiring').length)) expect(ways(s), `${s.k} ${JSON.stringify(s)}`).toBeGreaterThan(['account', 'defend', 'accuse', 'found', 'because', 'sawAt', 'voting', 'skip'].includes(s.k) ? 4 : 2);
  });
  it('knows a better word for every task', () => {
    for (const t of Object.values(TASK_DEFS)) expect(render({ k: 'myTask', task: t.name, room: 'Admin' }, rng).includes(t.name), t.name).toBe(false);
  });
});
