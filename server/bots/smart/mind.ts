import type { ClientMessage } from '../../../shared/protocol';
import { colorOf } from '../../../shared/colors';
import { pick, type Rng } from '../../../shared/rng';
import type { PubPlayer } from '../../../shared/types';
import { botLine, llmConfig } from '../chat';
import { typed } from '../lines';
import type { Context } from '../meeting';
import type { Persona } from '../persona';
import type { BotWorld } from '../world';
import type { Casebook } from './casebook';
import { render, type Reason, type Say } from './lines';
import { understand, type Heard } from './listen';
import type { SmartMemory } from './memory';
import { cover, truth, type Account, type Placed } from './story';

type Send = (msg: ClientMessage) => void;

interface Idea {
  key: string;
  say: Say;
  /** Higher goes first; 60 and up is worth interrupting for. */
  prio: number;
  /** Chance of bothering to say it at all. */
  chance: number;
}

/** Something somebody wants to know from us. */
interface Question {
  k: 'where' | 'why' | 'task' | 'saw' | 'who' | 'body';
  from: string;
  about: string | null;
  at: number;
}

/** Characters per second a bot appears to type. */
const TYPING_CPS = 17;
/** How to tell which reason a line gives, so that not everybody repeats the same one. */
const REASONS: [Reason['k'], RegExp][] = [
  ['faked', /\bbar\b|fak(?:e|ed|ing)\b/i], ['story', /\bstor(?:y|ies)\b|add up|said something else/i], ['headed', /(?:right|just) before/i],
  ['lastWith', /alone with|with (?:them|him|her)\b|last (?:i|time) /i], ['only', /only one|nobody else/i], ['noAlibi', /alibi|nobody saw|never said where/i], ['wrongVote', /innocent|for nothing|was wrong/i],
  ['accused', /\b(?:thinks? (?:so|its)|said the same|was saying|literally saw|says they|saw (?:them|him|her) (?:kill|vent|do|shape))/i], ['confessed', /admitted|confessed|literally said|told everyone/i],
];
/** "Who did wires", "juno did you fix the lights": talk of chores, in which "i did it" is nothing to own up to. */
const CHORE = /\b(?:who|did|have|has|what|anyone)\b.*\b(?:tasks?|wires?|wiring|lights?|o2|reactor|comms|fix\w*|download|upload|trash|scan|card|swipe|finish\w*|doing)\b/i;
/** How far off someone's word may be before it's a lie: people round things up. */
const LEEWAY = 330;

/**
 * A smart bot's side of one meeting. It listens, weighs what people say
 * against what it saw (through its casebook), says what others need to know,
 * answers when spoken to, and votes on the odds. Impostors follow the same
 * talk with the same ears, but argue from a cover story and vote to blend in.
 */
export class SmartMind {
  private readonly chat: { name: string; text: string }[] = [];
  private readonly done = new Set<string>();
  private readonly rolls = new Map<string, boolean>();
  private readonly picks = new Map<string, string | null>();
  private readonly said = new Set<string>();
  /** Where people say they were at the end, and everywhere they say they'd been. */
  private readonly claims = new Map<string, { room: string; at: number }>();
  private readonly stops = new Map<string, Set<string>>();
  /** Player -> what's been held against them out loud already. */
  private readonly told = new Map<string, Set<Reason['k']>>();
  private readonly placed: Placed[] = [];
  /** ...and where others say they weren't. */
  private readonly denied: Placed[] = [];
  /** Accused -> who says so, and what they claim to have seen. */
  private readonly pointed = new Map<string, Map<string, 'kill' | 'vent' | 'shift' | 'fake' | null>>();
  private readonly cleared = new Map<string, Set<string>>();
  private readonly spoke = new Map<string, number>();
  private readonly lies = new Map<string, { said: string; actual: string }>();
  private readonly absent = new Map<string, string>();
  private readonly notWithMe = new Set<string>();
  private readonly engineers = new Set<string>();
  /** ...and those of them we saw vent. */
  private readonly excused = new Set<string>();
  private readonly clashes: { a: string; b: string }[] = [];
  private questions: Question[] = [];
  private topic: string | null = null;
  private previous: string | null = null;
  /** When anyone last asked about a task: "i did it" right after that is no confession. */
  private taskTalk = -Infinity;
  private lastAccuser: string | null = null;

  private readonly victim: string | null;
  private readonly caller: string;
  private readonly report: boolean;
  private readonly reporter: boolean;
  private readonly startedAt: number;
  private bodyRoom: string | null = null;
  private bodyAsked = false;
  private story: Account | null = null;
  /** What was known when it was made up, and whether we've started to tell it. */
  private storyFor = '';
  private toldStory = false;

  private pending: { idea: Idea; text: string | null; at: number } | null = null;
  private quietUntil = 0;
  private lastChatAt = 0;
  private lastTick = 0;
  private budget: number;
  private defended = 0;
  private voteAt = 0;
  private delays = 0;
  private open = true;
  private counted = false;

  constructor(
    private readonly w: BotWorld,
    private readonly mem: SmartMemory,
    private readonly me: Persona,
    private readonly ctx: Context,
    private readonly rng: Rng,
    now: number,
    private readonly book: Casebook,
  ) {
    const m = w.pub!.meeting!;
    this.startedAt = now;
    this.caller = m.callerId;
    this.reporter = m.callerId === w.selfId;
    this.report = m.kind === 'report';
    this.victim = m.bodyColor === null ? null : w.pub!.players.find((p) => p.color === m.bodyColor)?.id ?? null;
    this.budget = 2 + Math.round(me.talk * 2.6);
    book.count();
    if (!w.impostor) {
      book.gather();
      // Everyone who has died since the last meeting, wherever that was.
      const spots = new Map([...mem.bodies.values()].map((b) => [b.victim, b]));
      for (const p of w.pub!.players) {
        if (!p.dead || p.disconnected || p.id === w.selfId || book.out.has(p.id) || book.cases.some((c) => c.victim === p.id)) continue;
        const b = spots.get(p.id);
        book.death(p.id, b ? w.placeId(b.x, b.y) : null, b ? { x: b.x, y: b.y } : null, b?.id !== undefined ? mem.foundAt.get(b.id) ?? now : now);
      }
    }
    // They were by the body because they found it.
    if (this.victim && this.report) book.judge.forget(`at:${this.victim}:${this.caller}`);
    if (this.reporter && this.report) this.setBody(ctx.bodyRoom);
    this.roster = this.present();
  }

  private present(): string {
    return this.w.pub!.players.map((p) => p.dead).join();
  }
  private roster = '';

  /** Stop talking (the meeting is over). */
  close(): void {
    this.open = false;
  }

  // ---- working it out ----

  private dead(id: string): boolean {
    return this.w.player(id)?.dead ?? true;
  }
  /** Everyone else still in the game, also when their connection just dropped: that's no way out of a vote. */
  private get others(): PubPlayer[] {
    return this.w.pub!.players.filter((p) => p.id !== this.w.selfId && !p.dead);
  }
  /** What we call someone. Two people can have the same name: then it's their colour. */
  private name(id: string): string {
    const p = this.w.player(id);
    const same = p && this.w.pub!.players.filter((o) => o.name.trim().toLowerCase() === p.name.trim().toLowerCase()).length > 1;
    return same ? colorOf(p.color).name : this.w.name(id);
  }
  private place(id: string | null): string {
    return this.w.roomName(id) ?? 'the hallway';
  }

  private setBody(room: string | null): void {
    if (!room || this.bodyRoom) return;
    this.bodyRoom = room;
    if (this.w.impostor) return;
    if (!this.victim) return;
    // "Decon" on Polus: whichever one the victim was closer to, or no telling.
    const which = this.meant(room);
    const last = this.mem.last.get(this.victim);
    const gap = (id: string) => this.w.roomGap(this.w.map.rooms.get(id)!, last!.x, last!.y);
    const where = which.length < 2 || this.reporter ? room : last ? which.reduce((a, b) => (gap(b) < gap(a) ? b : a)) : null;
    this.book.death(this.victim, where, null, this.startedAt);
  }

  /** What we say we were doing. Once it's out, the answer never changes. Until then, a lie may still take in what others say. */
  private get account(): Account {
    const { w, mem, ctx } = this;
    const known = `${this.bodyRoom}:${this.placed.length}:${this.claims.size}`;
    if (w.impostor && !this.toldStory && known !== this.storyFor) this.story = null;
    this.storyFor = known;
    this.story ??= w.impostor ? cover(w, mem, ctx.task, this.startedAt, ctx.killRooms, this.reporter ? null : this.bodyRoom, this.placed, this.rng) : truth(w, mem, ctx.task, this.startedAt);
    return this.story;
  }

  /** Every room people could mean: Polus has more than one Decontamination. */
  private meant(room: string): string[] {
    const name = this.w.roomName(room);
    return [...this.w.map.rooms.keys()].filter((id) => id === room || this.w.roomName(id) === name);
  }
  /** How far a point is from the closest room they could mean. */
  private gap(room: string, x: number, y: number): number {
    return Math.min(...this.meant(room).map((id) => this.w.roomGap(this.w.map.rooms.get(id)!, x, y)));
  }
  private stop(id: string, room: string): void {
    this.stops.set(id, (this.stops.get(id) ?? new Set()).add(room));
  }

  /** Compare where someone says they were with what we saw of them. */
  private check(id: string, room: string): void {
    const { w, mem } = this;
    this.stop(id, room);
    if (this.claims.has(id)) return;
    this.claims.set(id, { room, at: this.lastTick });
    if (w.impostor || id === w.selfId) return;
    const r = w.map.rooms.get(room);
    if (!r || r.outdoor) return;
    const track = mem.track.get(id) ?? [];
    const last = track[track.length - 1];
    const meant = this.meant(room);
    const recent = (ms: number) => track.filter((f) => this.startedAt - f.at < ms);
    if (recent(45_000).some((f) => meant.includes(f.room))) {
      if (meant.includes(last.room) && this.startedAt - last.at < 10_000) this.book.judge.lean(`backed:${this.startedAt}:${id}`, id, 0.8);
      return;
    }
    if (last && this.startedAt - last.at < 15_000 && !w.map.rooms.get(last.room)?.outdoor && this.gap(room, last.x, last.y) > ((this.startedAt - last.at) / 1000) * w.speed + LEEWAY) {
      this.lies.set(id, { said: room, actual: last.room });
      this.book.against(`lied:${id}`, id, 4.5, { k: 'lied', said: this.place(room), actual: this.place(last.room) });
      return;
    }
    // We were in there ourselves at the end and never saw them.
    const mine = (mem.track.get(w.selfId) ?? []).filter((f) => this.startedAt - f.at < 9000);
    if (mine.length > 4 && mine.every((f) => f.room === room) && !recent(12_000).length && this.stops.get(id)!.size < 2) {
      this.absent.set(id, room);
      this.book.against(`absent:${id}`, id, 1.5, { k: 'noAlibi' });
    }
  }

  /** Someone's word about where another player was, held against what that player says. */
  private crossCheck(): void {
    if (this.w.impostor) return;
    for (const p of this.placed) {
      const claim = this.claims.get(p.who);
      if (!claim || p.by === p.who || this.clashes.some((c) => c.a === p.by && c.b === p.who)) continue;
      const a = this.w.map.rooms.get(p.room);
      // Everyone has been where the round began.
      const btn = this.w.map.def.button;
      if (!a || a.outdoor || (btn && this.w.placeId(btn.x, btn.y) === p.room)) continue;
      const mid = this.w.nav.middle(a);
      // They were somewhere else a bit later or earlier: that's just walking.
      if ([...this.stops.get(p.who)!].some((id) => this.w.map.rooms.get(id)?.outdoor || this.gap(id, mid.x, mid.y) < 700)) continue;
      this.clashes.push({ a: p.by, b: p.who });
      this.book.clash(p.by, p.who);
    }
    for (const d of this.denied) {
      if (this.claims.get(d.who)?.room !== d.room || this.clashes.some((c) => c.a === d.by && c.b === d.who)) continue;
      this.clashes.push({ a: d.by, b: d.who });
      this.book.clash(d.by, d.who);
    }
  }

  // ---- listening ----

  hear(from: string, name: string, text: string, now: number): void {
    const { w } = this;
    this.chat.push({ name, text });
    this.lastChatAt = now;
    this.spoke.set(from, (this.spoke.get(from) ?? 0) + 1);
    const own = from === w.selfId;
    const all = understand(text, from, { players: w.pub!.players, rooms: w.map.def.rooms, victim: this.victim, topic: this.topic, previous: this.previous });
    if (CHORE.test(text) || all.some((h) => h.k === 'askTask')) this.taskTalk = now;
    for (const h of all) {
      // "Elec", said by whoever found the body when everyone's asking where: that's the body.
      const heard: Heard = h.k === 'self' && h.room && from === this.caller && this.report && !this.bodyRoom ? { k: 'body', room: h.room } : h;
      if (heard.k === 'confess' && now - this.taskTalk < 20_000 && !/kill|imp|murder|\bme\b/i.test(text)) continue;
      if (!own) this.take(from, heard, now);
      if ('who' in heard && heard.who && !this.dead(heard.who)) this.topic = heard.who;
      if (heard.k === 'accuse' || heard.k === 'vote') for (const [k, said] of REASONS) if (said.test(text)) this.told.set(heard.who, (this.told.get(heard.who) ?? new Set()).add(k));
    }
    if (!own) this.crossCheck();
    this.previous = from;
  }

  private take(from: string, h: Heard, now: number): void {
    const { w, book } = this;
    const self = w.selfId;
    const ask = (k: Question['k'], about: string | null) => {
      if (!this.questions.some((q) => q.k === k && q.from === from && q.about === about)) this.questions.push({ k, from, about, at: now });
    };
    switch (h.k) {
      case 'accuse':
      case 'vote': {
        const witness = h.k === 'accuse' ? h.witness : null;
        let m = this.pointed.get(h.who);
        if (!m) this.pointed.set(h.who, (m = new Map()));
        if (m.get(from) && !witness) break;
        if (h.who === self && !(m.has(from) && !witness) && this.defended < 2) this.done.delete('defend');
        m.set(from, witness);
        this.lastAccuser = from;
        book.testify({ by: from, heard: { k: 'accuse', who: h.who, witness } }, (id) => this.dead(id));
        break;
      }
      case 'clear': {
        const s = this.cleared.get(h.who) ?? new Set();
        this.cleared.set(h.who, s.add(from));
        book.testify({ by: from, heard: h }, (id) => this.dead(id));
        break;
      }
      case 'with':
        if (h.room) this.check(from, h.room);
        if (h.who === self) {
          // Getting the room wrong is no lie about the company.
          if (!w.impostor && !this.wereWith(from, h.room ?? null) && !this.wereWith(from, null)) {
            this.notWithMe.add(from);
            book.against(`notwithme:${from}`, from, 7, { k: 'madeUp' });
          }
        } else {
          if (h.room) this.placed.push({ by: from, who: h.who, room: h.room });
          book.testify({ by: from, heard: h }, (id) => this.dead(id));
        }
        break;
      case 'notWith':
        if (h.who !== self && !w.impostor) book.clash(from, h.who);
        break;
      case 'notIn':
        if (h.who !== self) this.denied.push({ by: from, who: h.who, room: h.room });
        break;
      case 'either':
        if (h.of.includes(self) && this.defended < 1) this.pointed.set(self, (this.pointed.get(self) ?? new Map()).set(from, null));
        else book.testify({ by: from, heard: h }, (id) => this.dead(id));
        break;
      case 'together':
        for (const who of [h.a, h.b]) if (h.room) this.sawThere(from, who, h.room);
        break;
      case 'saw':
        this.sawThere(from, h.who, h.room);
        break;
      case 'body':
        this.setBody(h.room);
        break;
      case 'self':
        if (h.room && h.before) this.stop(from, h.room);
        else if (h.room) this.check(from, h.room);
        break;
      case 'askBody':
        if (this.reporter && this.report) ask('body', null);
        else this.bodyAsked = true;
        break;
      case 'askWhere':
        if (h.who === self) ask('where', null);
        // A question to everyone: most people answer, one after the other.
        else if (h.who === null && this.report && !this.bodyRoom) this.bodyAsked = true;
        else if (h.who === null && this.roll(`all:${this.chat.length}`, 0.6)) ask('where', null);
        if (h.who) this.done.add(`ask:${h.who}`);
        break;
      case 'askWhy':
        if (h.who === self) ask('where', null);
        else if (h.who && this.pointed.get(h.who)?.has(self)) ask('why', h.who);
        else if (!h.who && this.lastAccuser === self && this.topic) ask('why', this.topic);
        break;
      case 'askWho':
        if (this.roll(`who:${this.chat.length}`, 0.35 + this.me.talk * 0.25)) ask('who', null);
        break;
      case 'askSaw':
        if (h.who && h.who !== self) ask('saw', h.who);
        else if (h.who === self) ask('where', null);
        else if (h.room) {
          // "Who was near elec?" Whoever saw somebody there speaks up.
          const there = this.mem.seenIn(h.room, this.startedAt - 40_000, self).find((id) => !this.dead(id) && !w.isMate(id));
          if (there && !(w.impostor && this.ctx.killRooms.includes(h.room))) ask('saw', there);
        }
        else if (this.roll(`saw:${this.chat.length}`, 0.3)) ask('saw', null);
        break;
      case 'askTask':
        if (h.who === self) ask('task', null);
        break;
      case 'role':
        if (h.role === 'engineer' && w.engineersPossible) {
          this.engineers.add(from);
          // Fine, as long as no more people say so than there can be.
          const proof = `saw:vent:${from}`;
          if (book.judge.has(proof)) this.excused.add(from);
          // One claim too many makes all of them look worse.
          const likely = this.engineers.size <= w.settings.engineerCount ? 0.8 : 0.25;
          for (const id of this.excused) book.judge.note(`saw:vent:${id}`, (imp) => (imp(id) ? 1 : likely));
        }
        break;
      case 'confess':
        book.confess(from);
        this.pointed.set(from, (this.pointed.get(from) ?? new Map()).set(from, null));
        this.topic = from;
        break;
      case 'takeBack':
        book.takeBack(from);
        for (const by of this.pointed.values()) by.delete(from);
        break;
      case 'agree':
        if (this.topic && this.pointed.get(this.topic)?.size && this.topic !== from) this.take(from, { k: 'accuse', who: this.topic, witness: null }, now);
        break;
      default:
    }
  }

  /** Someone says they saw a player in a room. */
  private sawThere(from: string, who: string, room: string): void {
    if (who === this.w.selfId) return;
    this.placed.push({ by: from, who, room });
    // Puts them at the scene: true if the speaker's honest, a frame-up if not.
    if (room === this.bodyRoom && !this.w.impostor && !this.dead(who)) this.book.judge.note(`put:${this.startedAt}:${from}:${who}`, (imp) => (imp(from) ? 0.9 : imp(who) ? 1 : 0.65));
  }

  /** Were they really near us at some point lately (in the room they say, if they say)? */
  private wereWith(id: string, room: string | null): boolean {
    const mine = this.mem.track.get(this.w.selfId) ?? [];
    // Everyone is with everyone at the start of a round. That's no alibi.
    const since = Math.max(this.startedAt - (room ? 60_000 : 30_000), this.mem.roundAt + 6000);
    return (this.mem.track.get(id) ?? []).some((f) => {
      if (f.at < since) return false;
      const at = mine.find((m) => Math.abs(m.at - f.at) < 1500 && (!room || m.room === room || f.room === room));
      return !!at && Math.hypot(at.x - f.x, at.y - f.y) < 330;
    });
  }

  private roll(key: string, chance: number): boolean {
    let r = this.rolls.get(key);
    if (r === undefined) this.rolls.set(key, (r = this.rng() < chance));
    return r;
  }
  private pickOnce(key: string, from: string[]): string | null {
    if (!this.picks.has(key)) this.picks.set(key, from.length ? pick(this.rng, from) : null);
    return this.picks.get(key)!;
  }

  // ---- making up our mind ----

  /** Living others, most suspicious first. */
  private ranked(): { id: string; p: number }[] {
    return this.others.map((p) => ({ id: p.id, p: this.book.p(p.id) })).sort((a, b) => b.p - a.p);
  }

  /** Crewmates left beyond the number that loses the game, if the worst is true. */
  private get slack(): number {
    const alive = this.others.length + 1;
    return alive - 2 * this.ctx.impostorsLeft;
  }

  /** Player id, or 'skip'. */
  choose(): string {
    if (this.w.impostor) return this.blendIn();
    const [top, next] = this.ranked();
    if (!top) return 'skip';
    // One more death and it's over: a guess beats waiting.
    if (this.slack <= 1) return top.p > 0 ? top.id : 'skip';
    const need = (this.slack <= 2 ? 0.42 : this.slack <= 4 ? 0.52 : 0.58) - this.me.trigger * 0.08;
    if (top.p < need) return 'skip';
    // It's one of two and there's time: rather hear more than flip a coin.
    if (next && top.p - next.p < 0.04 && top.p < 0.8 && this.slack > 2) return 'skip';
    return top.id;
  }

  /** What an honest player who only heard the talk would vote. */
  private blendIn(): string {
    const { w } = this;
    const heat = this.ranked().map((o) => ({ ...o, on: this.pointed.get(o.id)?.size ?? 0, seen: [...(this.pointed.get(o.id)?.values() ?? [])].some((x) => x && x !== 'fake') }));
    const mates = heat.filter((o) => w.isMate(o.id));
    const crew = heat.filter((o) => !w.isMate(o.id)).sort((a, b) => Number(b.seen) - Number(a.seen) || b.on - a.on || b.p - a.p);
    // A partner who's been caught red-handed is lost: being the only one not to vote for them is worse.
    const lost = mates.find((o) => o.seen || o.on >= Math.max(3, this.others.length * 0.5));
    const last = this.slack <= 2;
    if (lost && !last && !(crew[0]?.seen) && this.roll(`bus:${lost.id}`, 0.45 + (1 - this.me.bold) * 0.35)) return lost.id;
    const top = crew[0];
    const mine = crew.find((o) => this.pointed.get(o.id)?.has(w.selfId));
    if (top && (top.seen || top.on >= 2)) return top.id;
    if (mine) return mine.id;
    if (top?.on && (last || this.roll('pile', 0.55))) return top.id;
    // With the numbers this close, one wrong vote wins it.
    if (last && top && this.roll('finish', 0.75)) return top.id;
    return 'skip';
  }

  // ---- talking ----

  private ideas(now: number): Idea[] {
    const { w, mem, book } = this;
    const out: Idea[] = [];
    const n = (id: string) => this.name(id);
    const add = (key: string, prio: number, say: Say, chance = 1) => {
      if (!this.done.has(key) && this.roll(`say:${key}`, chance)) out.push({ key, prio, say, chance });
    };
    const imp = w.impostor;
    const living = (id: string) => !this.dead(id);
    const elapsed = (now - this.startedAt) / 1000;
    const voting = w.pub!.meeting?.stage === 'voting';
    const said = (id: string) => this.pointed.get(id);

    // What we saw happen.
    if (!imp) {
      for (const p of mem.proofs) {
        if (!living(p.who)) continue;
        const again = this.ctx.oldProofs.has(p);
        const [who, room] = [n(p.who), this.place(p.room)];
        if (p.kind === 'kill') add(`kill:${p.who}`, 100, { k: 'sawKill', who, victim: n(p.other ?? ''), room, again });
        else if (p.kind === 'vent') add(`vent:${p.who}`, 92, { k: 'sawVent', who, room, again });
        else add(`shift:${p.who}`, 90, { k: 'sawShift', who, as: n(p.other ?? ''), room, again });
      }
    }
    const proof = !imp && mem.proofs.some((p) => living(p.who));

    // Whoever called it explains.
    if (this.report && this.reporter && !(proof && mem.proofs.some((p) => p.kind === 'kill' && p.other === this.victim))) {
      const near = imp ? this.frames() : [...new Set(mem.atBody.filter((a) => a.victim === this.victim && living(a.who)).map((a) => a.who))];
      const track = this.victim ? mem.track.get(this.victim) : undefined;
      const last = !imp && track?.length ? track[track.length - 1] : null;
      const pal = last && this.lastWith();
      const room = this.place(this.ctx.bodyRoom ?? this.bodyRoom);
      add('found', 95, {
        k: 'found', victim: n(this.victim ?? ''), room, near: near.slice(0, 2).map(n),
        last: last && this.startedAt - last.at < 60_000 && last.room !== this.bodyRoom && !near.length ? { room: this.place(last.room), with: pal ? n(pal) : undefined } : undefined,
      });
    }
    if (!this.report && this.reporter && !proof) {
      const v = [...mem.vitals.keys()][0];
      const top = this.ranked()[0];
      if (v && !imp) add('vitals', 94, { k: 'vitals', victim: n(v) });
      else {
        const why = top && !imp && top.p > 0.35 ? this.reasonFor(top.id) ?? undefined : undefined;
        add('button', 88, { k: 'button', who: why ? n(top.id) : undefined, why });
      }
    }

    // Accused: answer that before anything else.
    const against = said(w.selfId);
    const acc = this.account;
    const mine = { room: this.place(acc.room), task: acc.task, with: acc.with && living(acc.with) && !against?.has(acc.with) ? n(acc.with) : undefined, before: acc.before ? this.place(acc.before) : undefined };
    if (against?.size) {
      const by = [...against].filter(([id]) => living(id));
      const hard = by.find(([, x]) => x && x !== 'fake');
      const who = (hard ?? by[by.length - 1])?.[0];
      if (who) {
        if (w.priv!.role === 'engineer' && hard?.[1] === 'vent') add('defend', 86, { k: 'engineer' });
        else if (hard && !this.done.has('counter')) add('counter', 87, { k: 'counter', accuser: n(who), why: this.counterWhy(who) });
        else if (!this.done.has('account') || this.defended < 1) add('defend', 85, { k: 'defend', accuser: n(who), ...mine });
        else add('defend', 70, { k: 'counter', accuser: n(who), why: this.counterWhy(who) }, 0.7);
      }
    }

    // Questions put to us.
    for (const q of this.questions) {
      if (now - q.at > 25_000) continue;
      const key = `q:${q.k}:${q.about ?? ''}`;
      if (q.k === 'body' && this.bodyRoom) add(key, 84, { k: 'tellBody', victim: n(this.victim ?? ''), room: this.place(this.bodyRoom) });
      else if (q.k === 'where') add(key, 84, { k: 'account', ...mine, saw: this.passed() });
      else if (q.k === 'task') add(key, 83, acc.task ? { k: 'myTask', task: acc.task, room: mine.room } : { k: 'account', ...mine });
      else if (q.k === 'why' && q.about) {
        const why = this.reasonFor(q.about);
        if (why) add(key, 82, { k: 'because', who: n(q.about), why });
      } else if (q.k === 'saw' && q.about) {
        const at = this.lastSeen(q.about);
        if (at) add(key, 78, { k: 'sawAt', who: n(q.about), room: this.place(at.room), with: at.with ? n(at.with) : undefined });
        else add(key, 40, { k: 'didntSee', who: n(q.about) }, 0.25);
      } else if (q.k === 'saw') {
        const p = this.passed();
        if (p) add(key, 60, { k: 'sawAt', ...p });
      } else if (q.k === 'who') {
        const v = this.suspect();
        if (v) add(key, 64, { k: 'accuse', who: n(v.id), why: v.why });
        else add(key, 45, { k: 'noIdea' }, 0.5);
      }
    }
    if (this.report && !this.reporter && !this.bodyRoom && elapsed > 4.5 && !this.bodyAsked) add('askBody', 62, { k: 'askBody' }, 0.7);

    // Stories that don't add up.
    if (!imp) {
      if (this.report && !this.reporter) for (const a of mem.atBody) if (living(a.who) && a.who !== this.caller) add(`at:${a.who}`, 76, { k: 'accuse', who: n(a.who), why: { k: 'atBody', victim: n(a.victim) } });
      for (const [v] of mem.vitals) if (!this.victim) add('vitals', 70, { k: 'vitals', victim: n(v) }, 0.6);
      for (const [id, l] of this.lies) if (living(id)) add(`liar:${id}`, 74, { k: 'liar', who: n(id), said: this.place(l.said), actual: this.place(l.actual) });
      for (const id of this.notWithMe) if (living(id)) add(`notme:${id}`, 75, { k: 'notWithMe', who: n(id) });
      for (const [id, room] of this.absent) if (living(id)) add(`absent:${id}`, 58, { k: 'notThere', who: n(id), room: this.place(room) }, 0.7);
      for (const c of this.clashes) if (living(c.a) && living(c.b)) add(`clash:${c.a}:${c.b}`, 38, { k: 'conflict', a: n(c.a), b: n(c.b) }, 0.3);
    }

    // The people being talked about.
    for (const [id, by] of this.pointed) {
      if (id === w.selfId || !living(id) || by.has(w.selfId)) continue;
      const hard = [...by.values()].some((x) => x && x !== 'fake');
      const p = book.p(id);
      if (imp) {
        if (w.isMate(id)) {
          if (hard || by.size >= 3) add(`agree:${id}`, 40, { k: 'agree', who: n(id) }, 0.35);
          else add(`doubt:${id}`, 42, { k: 'askWhy', who: n(id) }, 0.35);
        } else add(`agree:${id}`, 44, { k: 'agree', who: n(id), why: this.reasonFor(id) ?? undefined }, hard ? 0.3 : 0.45);
        continue;
      }
      if (mem.cleared.has(id)) add(`scan:${id}`, 73, { k: 'scanned', who: n(id) });
      else if (this.victim && book.couldnt(id, this.victim) && !mem.proofOn(id)) {
        const at = this.lastSeen(id);
        if (at && at.room !== this.bodyRoom) add(`couldnt:${id}`, 72, at.withMe ? { k: 'vouch', who: n(id), room: this.place(at.room) } : { k: 'couldnt', who: n(id), room: this.place(at.room) });
      } else if (by.size >= 3 && !this.fresh(id) && !this.roll(`chorus:${id}`, 0.35)) continue;
      else if (p >= 0.38) add(`agree:${id}`, 46, { k: 'agree', who: n(id), why: this.fresh(id) }, 0.35 + this.me.trigger * 0.35);
      else if (!hard && p < 0.25) add(`doubt:${id}`, 36, this.roll(`how:${id}`, 0.5) ? { k: 'askWhy', who: n(id) } : { k: 'doubt', who: n(id) }, 0.3);
    }

    // What we think ourselves.
    const top = this.suspect();
    // Somebody said it already and we've nothing to add: then we just agree (or don't).
    if (top && !said(top.id)?.has(w.selfId) && (top.why || !said(top.id)?.size)) add(`accuse:${top.id}`, top.strong ? 61 : 34, { k: 'accuse', who: n(top.id), why: top.why }, top.strong ? 0.9 : 0.55);

    // Where everybody was.
    if (this.report || imp) {
      const answered = [...this.done].some((k) => k.startsWith('q:where') || k === 'defend');
      if (!this.reporter && !answered) add('account', this.bodyRoom ? 52 : 30, this.account.room || !this.roll('blank', 0.3) ? { k: 'account', ...mine, saw: this.passed() } : { k: 'nothing', room: mine.room }, 0.85);
    }
    if (!imp) for (const [id, c] of this.claims) {
      if (!living(id) || id === this.caller || this.lies.has(id)) continue;
      const at = this.lastSeen(id);
      if (at && at.room === c.room && this.startedAt - at.at < 12_000 && (this.pointed.get(id)?.size ?? 0) > 0) add(`confirm:${id}`, 57, { k: 'confirm', who: n(id), room: this.place(c.room) }, 0.8);
      else if (at && at.room === c.room && this.startedAt - at.at < 12_000) add(`confirm:${id}`, 28, { k: 'confirm', who: n(id), room: this.place(c.room) }, 0.25);
    }
    // Draw out someone we can't place.
    if (elapsed > 9 && !voting) {
      const quiet = this.ranked().find((o) => !this.spoke.has(o.id) && !this.claims.has(o.id) && !(imp && w.isMate(o.id)) && !this.lastSeen(o.id));
      if (quiet) add(`ask:${quiet.id}`, 24, this.roll('askhow', 0.7) ? { k: 'askWhere', who: n(quiet.id) } : { k: 'askSaw', who: n(quiet.id) }, 0.35);
    }
    if (elapsed > 11 || voting) {
      const v = this.choose();
      if (v === 'skip') {
        if (![...this.pointed.values()].some((m) => m.has(w.selfId))) add('vote', 12, { k: 'skip' }, 0.4);
      } else if (this.slack <= 1 && !imp && book.p(v) < 0.6) add('vote', 18, { k: 'mustVote', who: n(v) }, 0.6);
      else add('vote', 18, { k: 'voting', who: n(v), why: this.fresh(v) }, 0.55);
    }
    return out.sort((a, b) => b.prio - a.prio);
  }

  /** Who we'd name, and why. Impostors: someone it could easily have been. */
  private suspect(): { id: string; why?: Reason; strong: boolean } | null {
    const { w, book } = this;
    if (!w.impostor) {
      const top = this.ranked()[0];
      if (!top || top.p < 0.34) return null;
      const all = book.reasons(top.id);
      const why = all.find((r) => !this.told.get(top.id)?.has(r.why.k)) ?? (this.pointed.get(top.id)?.size ? undefined : all[0]);
      // No point naming someone without being able to say why.
      if (!why && top.p < 0.6) return null;
      return { id: top.id, why: why?.why, strong: top.p > 0.5 && !!why && why.weight > 0.5 };
    }
    const crew = this.others.filter((p) => !w.isMate(p.id));
    const near = this.frames().find((id) => crew.some((p) => p.id === id));
    if (near && this.bodyRoom && this.roll('frame', 0.4 + this.me.bold * 0.35)) return { id: near, why: { k: 'headed', room: this.place(this.bodyRoom) }, strong: false };
    const hot = crew.map((p) => ({ id: p.id, on: this.pointed.get(p.id)?.size ?? 0 })).sort((a, b) => b.on - a.on)[0];
    if (hot?.on) return { id: hot.id, strong: false };
    if ((this.lastTick - this.startedAt) / 1000 < 10) return null;
    const quiet = crew.filter((p) => !this.cleared.has(p.id) && !this.claims.has(p.id)).map((p) => p.id);
    const goat = this.roll('goat', 0.15 + this.me.bold * 0.3) ? this.pickOnce('goat', quiet) : null;
    return goat ? { id: goat, why: { k: 'noAlibi' }, strong: false } : null;
  }

  /** Crewmates an impostor really did see near the body, so the claim holds up. */
  private frames(): string[] {
    const { w, mem } = this;
    const room = this.bodyRoom ?? this.ctx.bodyRoom;
    if (!room || w.map.rooms.get(room)?.outdoor) return [];
    return mem.seenIn(room, Math.max(this.startedAt - 30_000, mem.roundAt + 9000), w.selfId).filter((id) => id !== this.victim && !this.dead(id) && !w.isMate(id));
  }

  /** The best thing we can say against someone. */
  private reasonFor(id: string): Reason | null {
    if (this.w.impostor) return this.frames().includes(id) && this.bodyRoom ? { k: 'headed', room: this.place(this.bodyRoom) } : null;
    const all = this.book.reasons(id);
    // Our own eyes beat hearsay.
    return (all.find((r) => r.why.k !== 'accused') ?? all[0])?.why ?? null;
  }
  /** A reason that isn't just what somebody else has said already. */
  private fresh(id: string): Reason | undefined {
    const r = this.reasonFor(id);
    return r && r.k !== 'accused' && !this.told.get(id)?.has(r.k) ? r : undefined;
  }

  private counterWhy(accuser: string): Reason | undefined {
    if (this.w.impostor) return undefined;
    const r = this.book.reasons(accuser)[0]?.why;
    return r && r.k !== 'madeUp' ? r : undefined;
  }

  private lastWith(): string | null {
    const c = this.victim ? this.book.cases.find((x) => x.victim === this.victim) : undefined;
    if (!c) return null;
    const e = [...c.reasons].filter(([id, r]) => r.k === 'lastWith' && !this.dead(id));
    return e.length === 1 ? e[0][0] : null;
  }

  /** Where we last saw someone, if it was recent enough to matter. */
  private lastSeen(id: string): { room: string; at: number; with: string | null; withMe: boolean } | null {
    const { w, mem } = this;
    const l = mem.last.get(id);
    if (!l || this.startedAt - l.at > 40_000 || (w.impostor && this.ctx.killRooms.includes(l.room))) return null;
    const near = [...(mem.pairs.get(id) ?? [])].filter(([o, at]) => Math.abs(at - l.at) < 1500 && !this.dead(o) && !(w.impostor && w.isMate(o)));
    return { room: l.room, at: l.at, with: near.length === 1 ? near[0][0] : null, withMe: mem.hadEyesOn(id, this.startedAt, 8000) };
  }

  /** Someone we passed on the way, for colour (and because it helps others). */
  private passed(): { who: string; room: string } | undefined {
    const s = this.account.saw;
    return s && !this.dead(s.who) ? { who: this.name(s.who), room: this.place(s.room) } : undefined;
  }

  // ---- keeping up appearances ----

  tick(now: number, send: Send): void {
    const m = this.w.pub!.meeting;
    if (m?.stage === 'results' && m.results && !this.counted) {
      this.counted = true;
      this.book.votes(m.results);
    }
    if (!m || !this.w.alive || (m.stage !== 'discussion' && m.stage !== 'voting')) return;
    if (now - this.lastTick < 200) return;
    if (!this.lastTick) this.quietUntil = now + 500 + this.rng() * 900;
    this.lastTick = now;
    // Somebody left in the middle of it.
    const present = this.present();
    if (present !== this.roster) this.book.count();
    this.roster = present;
    this.talk(now, send);
    if (m.stage === 'voting' && this.w.priv!.vote === null) this.vote(now, send);
  }

  private talk(now: number, send: Send): void {
    const p = this.pending;
    if (p) {
      if (now < p.at || p.text === null) return;
      // Hit enter just after somebody else: wait a beat unless it matters.
      if (p.idea.prio < 80 && now - this.lastChatAt < 600) {
        p.at = now + 500 + this.rng() * 1200;
        return;
      }
      this.pending = null;
      // The conversation moved on while we were typing.
      if (!p.idea.key.startsWith('vote') && !this.ideas(now).some((i) => i.key === p.idea.key)) return;
      send({ t: 'chat', text: p.text });
      this.did(p.idea);
      this.quietUntil = now + 1500 + this.rng() * 3000;
      return;
    }
    if (now < this.quietUntil) return;
    const idea = this.ideas(now)[0];
    if (!idea) return;
    if (idea.prio < 60) {
      // Small talk: only when there's room for it.
      if (this.budget <= 0 || now - this.lastChatAt < 1000 + this.rng() * 2300) return;
      if (this.chat.length > 12 && this.rng() < 0.6) {
        this.budget--;
        this.quietUntil = now + 3000;
        return;
      }
    }
    // Don't say the same thing in the same words twice.
    let text = '';
    for (let i = 0; i < 5; i++) {
      text = typed(render(idea.say, this.rng), this.me.style, this.rng);
      if (!this.said.has(text.toLowerCase())) break;
    }
    this.said.add(text.toLowerCase());
    if (['account', 'defend', 'myTask', 'nothing'].includes(idea.say.k)) this.toldStory = true;
    const think = idea.prio >= 80 ? this.me.reaction + this.rng() * 900 : this.me.reaction + 400 + this.rng() * 3800;
    const pending = { idea, text: text as string | null, at: now + think + (text.length / TYPING_CPS) * 1000 * this.me.pace };
    this.pending = pending;
    if (llmConfig()) {
      pending.text = null;
      void botLine(this.brief(text, now)).then((line) => {
        if (this.open) pending.text = line;
      });
    }
  }

  private did(idea: Idea): void {
    this.done.add(idea.key);
    if (idea.key === 'defend') this.defended++;
    if (idea.prio < 60) this.budget--;
    const s = idea.say;
    // Naming someone is a stand: remember it.
    if (s.k === 'accuse' || s.k === 'agree' || s.k === 'voting' || s.k === 'mustVote' || s.k === 'sawKill' || s.k === 'sawVent') {
      const id = this.others.find((p) => this.name(p.id) === s.who)?.id;
      if (id) this.pointed.set(id, (this.pointed.get(id) ?? new Map()).set(this.w.selfId, null));
      if (id) this.lastAccuser = this.w.selfId;
      if (id) for (const k of [`accuse:${id}`, `agree:${id}`]) this.done.add(k);
    }
    if (s.k === 'account' || s.k === 'defend') this.done.add('account');
    if (idea.key.startsWith('q:')) this.questions = this.questions.filter((q) => `q:${q.k}:${q.about ?? ''}` !== idea.key);
  }

  /** Everything the optional language model gets to see. */
  private brief(draft: string, now: number) {
    const { w } = this;
    const facts = this.ideas(now).filter((i) => i.prio >= 50 || i.key === 'account').slice(0, 8).map((i) => render(i.say, this.rng));
    return {
      name: this.name(w.selfId), impostor: w.impostor, teammates: this.others.filter((p) => w.isMate(p.id)).map((p) => p.name),
      draft, facts, alive: [...this.others.map((p) => p.name), this.name(w.selfId)], chat: this.chat,
    };
  }

  // ---- voting ----

  private vote(now: number, send: Send): void {
    const target = this.choose();
    const sure = target !== 'skip' && !this.w.impostor && this.book.p(target) > 0.85;
    if (!this.voteAt) {
      const span = Math.min(19_000, this.w.settings.votingTime * 450);
      this.voteAt = now + (sure ? 1500 + this.rng() * span * 0.35 : span * 0.25 + this.rng() * span * 0.75) * Math.min(1, this.me.pace);
    }
    if (now < this.voteAt) return;
    // Hear people out if they're still talking.
    if (!sure && this.delays < 3 && now - this.lastChatAt < 1800) {
      this.delays++;
      this.voteAt = now + 1500 + this.rng() * 2000;
      return;
    }
    send({ t: 'vote', target });
  }

  /** An ejected player's role was shown: everything they said, and was said about them, looks different now. */
  learn(ejected: string, wasImpostor: boolean): void {
    this.book.ejected(ejected, wasImpostor);
  }
}
