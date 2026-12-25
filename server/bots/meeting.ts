import type { ClientMessage } from '../../shared/protocol';
import { pick, type Rng } from '../../shared/rng';
import { TASK_DEFS } from '../../shared/rules/tasks';
import type { TaskType } from '../../shared/types';
import { botLine, llmConfig } from './chat';
import { render, typed, type Say } from './lines';
import { listen } from './listen';
import type { Memory, Proof } from './memory';
import type { Persona } from './persona';
import type { BotWorld } from './world';

type Send = (msg: ClientMessage) => void;

/** What the bot was up to when the meeting was called. */
export interface Context {
  /** Task they were on (impostors: the one they were pretending to do). */
  task: { name: string; room: string } | null;
  /** Room we called the meeting from, if we found the body. */
  bodyRoom: string | null;
  /** Rooms this impostor killed in this round: never admit to being there. */
  killRooms: string[];
  /** As far as confirmed ejections tell. */
  impostorsLeft: number;
  /** Proof already brought up in an earlier meeting. */
  oldProofs: ReadonlySet<Proof>;
}

interface Accusation {
  by: string;
  who: string;
  witness: 'kill' | 'vent' | 'shift' | null;
}

interface Idea {
  key: string;
  say: Say;
  /** Higher goes first; 60 and up is worth interrupting for. */
  prio: number;
  /** Chance of bothering to say it at all. */
  chance: number;
}

/** Characters per second a bot appears to type. */
const TYPING_CPS = 17;

/**
 * One bot's side of one meeting: listens to the chat, decides what's worth
 * saying from what it saw itself, and votes. Impostors do the same with lies
 * that stay close to things others might have seen.
 */
export class MeetingMind {
  readonly accusations: Accusation[] = [];
  private readonly clears: { by: string; who: string }[] = [];
  private readonly claimed = new Map<string, string>();
  private readonly chat: { name: string; text: string }[] = [];
  private readonly lies = new Map<string, string>();
  private readonly notWithMe = new Set<string>();
  private readonly noise = new Map<string, number>();
  private readonly spoke = new Map<string, number>();
  private readonly rolls = new Map<string, boolean>();
  private readonly done = new Set<string>();
  private readonly engineers = new Set<string>();
  private readonly victim: string | null;
  private readonly caller: string;
  private readonly report: boolean;
  private readonly startedAt: number;
  private readonly reporter: boolean;
  private bodyRoom: string | null = null;
  private bodyAsked = 0;
  private defended = 0;
  private asked = false;
  /** Someone missed where the body was. */
  private repeat = false;
  private pending: { idea: Idea; text: string | null; at: number } | null = null;
  private quietUntil = 0;
  private lastChatAt = 0;
  private optional: number;
  private voteAt = 0;
  private delays = 0;
  private open = true;
  private cover: { room: string; with: string | null };

  constructor(
    private readonly w: BotWorld,
    private readonly mem: Memory,
    private readonly me: Persona,
    private readonly ctx: Context,
    private readonly rng: Rng,
    now: number,
  ) {
    const m = w.pub!.meeting!;
    this.startedAt = now;
    this.caller = m.callerId;
    this.reporter = m.callerId === w.selfId;
    this.report = m.kind === 'report';
    this.victim = m.bodyColor === null ? null : w.pub!.players.find((p) => p.color === m.bodyColor)?.id ?? null;
    this.optional = 1 + Math.round(me.talk * 2.4);
    for (const p of w.others()) this.noise.set(p.id, (rng() + rng() - 1) * 7);
    this.cover = this.pickCover(now);
    if (!w.impostor) this.weighUp(now);
    if (this.reporter && this.report) this.setBodyRoom(ctx.bodyRoom, now);
  }

  /** Stop talking (the meeting is over). */
  close(): void {
    this.open = false;
  }

  // ---- working it out ----

  /** First thoughts: who was with the victim, and who can't have done it. */
  private weighUp(now: number): void {
    if (!this.victim) return;
    const met = [...(this.mem.pairs.get(this.victim) ?? [])].filter(([id, at]) => id !== this.victim && now - at < 25_000 && at > this.mem.roundAt + 6000 && !this.dead(id));
    const latest = Math.max(0, ...met.map(([, at]) => at));
    // Whoever we saw with them at the end, not everyone they passed.
    const last = met.filter(([, at]) => latest - at < 1500);
    for (const [id, at] of last) this.mem.add(id, (24 * (1 - (now - at) / 32_000)) / last.length);
    for (const p of this.w.others()) if (this.vouchFor(p.id)) this.mem.add(p.id, -12);
    this.lastWith = last.length === 1 ? last[0][0] : null;
  }
  private lastWith: string | null = null;

  private setBodyRoom(room: string | null, now: number): void {
    if (!room || this.bodyRoom) return;
    this.bodyRoom = room;
    if (!this.w.map.rooms.get(room)?.outdoor) this.around = this.mem.seenIn(room, Math.max(this.startedAt - 30_000, this.mem.roundAt + 9000), this.w.selfId).filter((id) => id !== this.victim && id !== this.caller && !this.dead(id) && !this.w.isMate(id));
    if (!this.w.impostor && this.around.length <= 2) for (const id of this.around) this.mem.add(id, 15);
    if (this.w.impostor) this.cover = this.pickCover(now);
  }
  private around: string[] = [];

  private dead(id: string): boolean {
    const p = this.w.player(id);
    return !p || p.dead || p.disconnected;
  }

  /** Kept in sight right up to the meeting. */
  private vouchFor(id: string): boolean {
    return this.mem.hadEyesOn(id, this.startedAt);
  }

  /** Where an impostor says they were: somewhere they really were seen, but not where they killed. */
  private pickCover(now: number): { room: string; with: string | null } {
    const w = this.w;
    const here = w.placeId(w.x, w.y);
    if (!w.impostor) return { room: here, with: null };
    const bad = new Set([...this.ctx.killRooms, ...(this.bodyRoom && !this.reporter ? [this.bodyRoom] : [])]);
    // Somebody may have just seen us, so don't claim to have been elsewhere since.
    const eyes = [...this.mem.last].filter(([id, l]) => !w.isMate(id) && !this.dead(id) && now - l.at < 14_000).sort((a, b) => b[1].at - a[1].at);
    if (eyes.length && now - eyes[0][1].at < 5000) return { room: here, with: eyes.length === 1 && this.rng() < 0.4 ? eyes[0][0] : null };
    const mine = this.mem.roomsOf(w.selfId, now - (eyes.length ? 14_000 : 60_000)).filter((r) => !bad.has(r));
    for (const r of mine) {
      const by = this.mem.seenIn(r, now - 50_000, w.selfId).filter((id) => !w.isMate(id) && !this.dead(id));
      // Only name someone who'd agree.
      const near = by.find((id) => now - (this.mem.last.get(id)?.at ?? 0) < 9000);
      if (by.length) return { room: r, with: near && this.rng() < 0.6 ? near : null };
    }
    if (mine.length) return { room: mine[0], with: null };
    if (eyes.length) {
      // Seen right by the scene: the room next door is as far as we dare to stretch it.
      const next = w.map.def.rooms.filter((r) => !r.outdoor && !bad.has(r.id)).sort((a, b) => w.roomGap(a, w.x, w.y) - w.roomGap(b, w.x, w.y))[0];
      return { room: next?.id ?? here, with: null };
    }
    const indoor = w.map.def.rooms.filter((r) => !r.outdoor && !bad.has(r.id));
    return { room: pick(this.rng, indoor).id, with: null };
  }

  /** How sure we are that someone is an impostor, from what we saw plus what we've been told. */
  belief(id: string): number {
    const { mem, w } = this;
    let b = mem.susOf(id) + (this.noise.get(id) ?? 0) + (this.lies.has(id) || this.notWithMe.has(id) ? 30 : 0);
    if (this.vouchFor(id)) b -= 35;
    if (mem.proofOn(id)?.kind === 'vent' && this.engineerClaim(id)) b -= 26;
    const trust = (by: string) => Math.max(0.1, Math.min(1, 1 - Math.max(0, mem.susOf(by) - 5) / 55));
    let soft = 0;
    let hard = 0;
    for (const a of this.accusations) {
      if (a.who === id && a.by !== w.selfId) {
        // Hitting back at your accuser doesn't count for much.
        const back = this.accusations.some((o) => o.who === a.by && o.by === id && o.witness);
        const fits = a.witness !== 'vent' || !w.engineersPossible ? 1 : this.engineerClaim(id) ? 0.15 : 0.45;
        if (a.witness) hard = Math.max(hard, 50 * trust(a.by) * fits) + (hard ? 12 * trust(a.by) : 0);
        else soft += (back ? 2 : 5 + this.me.trigger * 6) * trust(a.by);
      }
      // They swear they saw someone do it, but we were watching that someone.
      if (a.by === id && a.witness && (mem.cleared.has(a.who) || this.vouchFor(a.who))) b += 45;
    }
    b += hard + Math.min(20, soft);
    let clear = 0;
    for (const c of this.clears) if (c.who === id && c.by !== w.selfId && c.by !== id) clear += 9 * trust(c.by);
    return b - Math.min(20, clear);
  }

  /** Says they're an engineer, and no more people say so than the lobby allows. */
  private engineerClaim(id: string): boolean {
    return this.w.engineersPossible && this.engineers.has(id) && this.engineers.size <= this.w.settings.engineerCount;
  }

  /** The next kill loses it, so skipping is no longer an option. */
  private get lastChance(): boolean {
    return this.w.others().length + 1 <= this.ctx.impostorsLeft * 2 + 1;
  }

  /** Player id, or 'skip'. */
  choose(): string {
    const w = this.w;
    const others = w.others();
    if (w.impostor) return this.chooseAsImpostor();
    const ranked = others.map((p) => ({ id: p.id, b: this.belief(p.id) })).sort((a, b) => b.b - a.b);
    const top = ranked[0];
    if (!top) return 'skip';
    if (this.lastChance) return top.id;
    // How many people we can still afford to lose: early on there's time to wait for better evidence.
    const margin = others.length - this.ctx.impostorsLeft * 2;
    const tight = margin <= 1;
    const need = (tight ? 14 : Math.min(35, 12 + margin * 4.5)) - this.me.trigger * 8;
    // Two equally likely suspects and no proof is a coin flip: better to skip.
    const clearCut = top.b >= 45 || !ranked[1] || top.b - ranked[1].b > (tight ? 1 : 3);
    return top.b >= need && clearCut ? top.id : 'skip';
  }

  private chooseAsImpostor(): string {
    const crew = this.w.others().filter((p) => !this.w.isMate(p.id));
    const heat = (id: string) => new Set(this.accusations.filter((a) => a.who === id && a.by !== this.w.selfId).map((a) => a.by)).size + (this.accusations.some((a) => a.who === id && a.witness) ? 1 : 0);
    const top = crew.map((p) => ({ id: p.id, h: heat(p.id) })).sort((a, b) => b.h - a.h)[0];
    if (top && top.h >= 1 && (top.h >= 2 || this.roll('pile', 0.45))) return top.id;
    const mine = this.accusations.find((a) => a.by === this.w.selfId && !this.dead(a.who));
    if (mine) return mine.who;
    const accuser = this.accusations.find((a) => a.who === this.w.selfId && !this.w.isMate(a.by));
    return accuser && !this.dead(accuser.by) && this.roll('revenge', 0.6) ? accuser.by : 'skip';
  }

  private roll(key: string, chance: number): boolean {
    let r = this.rolls.get(key);
    if (r === undefined) this.rolls.set(key, (r = this.rng() < chance));
    return r;
  }

  // ---- listening ----

  hear(from: string, name: string, text: string, now: number): void {
    const { w, mem } = this;
    this.chat.push({ name, text });
    this.lastChatAt = now;
    this.spoke.set(from, (this.spoke.get(from) ?? 0) + 1);
    for (const h of listen(text, from, { players: w.pub!.players, rooms: w.map.def.rooms, victim: this.victim })) {
      switch (h.k) {
        case 'accuse':
          if (this.accusations.some((a) => a.by === from && a.who === h.who && (a.witness || !h.witness))) break;
          this.accusations.push({ by: from, who: h.who, witness: h.witness });
          if (h.who === w.selfId && from !== w.selfId) {
            // We know we didn't do it, so whoever "saw" us is lying (or saw a shapeshifter).
            if (!w.impostor && h.witness && !(h.witness === 'vent' && w.priv!.role === 'engineer')) mem.add(from, w.settings.shapeshifterCount > 0 && w.settings.shapeshifterChance > 0 ? 25 : 70);
            if (this.defended < 2) this.done.delete('defend');
          }
          break;
        case 'clear':
        case 'with':
          if (h.k === 'with' && h.who === w.selfId && !w.impostor && from !== w.selfId) {
            // Using us as an alibi when we weren't there.
            const s = mem.streak.get(from);
            if (!s || this.startedAt - s.to > 12_000) this.notWithMe.add(from);
          } else if (!this.clears.some((c) => c.by === from && c.who === h.who)) this.clears.push({ by: from, who: h.who });
          break;
        case 'body':
          this.setBodyRoom(h.room, now);
          break;
        case 'self':
          if (from === this.caller && this.report && !this.bodyRoom) this.setBodyRoom(h.room, now);
          else if (from !== w.selfId) this.checkClaim(from, h.room);
          break;
        case 'askWhere':
          if (!h.who && this.report && !this.bodyRoom) this.bodyAsked++;
          else if (!h.who && this.reporter && this.report && from !== w.selfId) this.repeat = true;
          else if (from !== w.selfId && (h.who === w.selfId || (!h.who && this.roll(`ask${this.chat.length}`, 0.3)))) this.asked = true;
          if (h.who) this.done.add(`ask:${h.who}`);
          break;
        case 'askWhy':
          if (h.who === w.selfId && from !== w.selfId) this.asked = true;
          break;
        case 'engineer':
          this.engineers.add(from);
          break;
      }
    }
  }

  /** Compare where someone says they were with where we saw them. */
  private checkClaim(id: string, room: string): void {
    if (this.claimed.has(id)) return;
    this.claimed.set(id, room);
    if (this.w.impostor) return;
    const { w, mem } = this;
    const last = mem.last.get(id);
    const r = w.map.rooms.get(room);
    if (!last || !r || last.room === room || this.startedAt - last.at > 15_000) return;
    // The open ground outside is everywhere, so it says nothing.
    if (r.outdoor || w.map.rooms.get(last.room)?.outdoor) return;
    // Could they have got there after we last saw them? Then it's no lie.
    if (w.roomGap(r, last.x, last.y) > ((this.startedAt - last.at) / 1000) * w.speed + 330) this.lies.set(id, last.room);
  }

  // ---- talking ----

  private ideas(): Idea[] {
    const { w, mem } = this;
    const out: Idea[] = [];
    const n = (id: string) => w.name(id);
    const room = (id: string) => w.roomName(id) ?? 'the hallway';
    const add = (key: string, prio: number, say: Say, chance = 1) => {
      if (!this.done.has(key) && this.roll(`say:${key}`, chance)) out.push({ key, prio, say, chance });
    };
    const imp = w.impostor;
    const living = (id: string) => !this.dead(id);
    const accusers = (id: string) => this.accusations.filter((a) => a.who === id && a.by !== w.selfId && living(a.by));
    const elapsed = (this.lastTick - this.startedAt) / 1000;
    const voting = w.pub!.meeting?.stage === 'voting';

    if (this.report && this.reporter && !mem.proofs.some((p) => p.kind === 'kill' && p.other === this.victim && living(p.who))) {
      const near = [...new Set(mem.atBody.filter((a) => a.victim === this.victim && living(a.who)).map((a) => a.who))];
      const frame = imp && this.around.length === 1 && this.roll('frame', 0.3 + this.me.bold * 0.3) ? this.around[0] : null;
      add('found', 95, { k: 'found', victim: n(this.victim ?? ''), room: room(this.ctx.bodyRoom ?? this.bodyRoom!), near: near.length === 1 ? n(near[0]) : frame ? n(frame) : undefined });
      if (this.repeat && this.done.has('found') && this.bodyRoom) add('tellBody', 80, { k: 'tellBody', victim: n(this.victim ?? ''), room: room(this.bodyRoom) });
    }

    if (!imp) {
      for (const p of mem.proofs) {
        if (!living(p.who)) continue;
        const again = this.ctx.oldProofs.has(p);
        const [who, where] = [n(p.who), room(p.room)];
        if (p.kind === 'kill') add(`kill:${p.who}`, 100, { k: 'sawKill', who, victim: n(p.other ?? ''), room: where, again });
        else if (p.kind === 'vent') add(`vent:${p.who}`, 92, { k: 'sawVent', who, room: where, again });
        else add(`shift:${p.who}`, 90, { k: 'sawShift', who, as: n(p.other ?? ''), room: where, again });
      }
    }
    const top = imp ? null : w.others().map((p) => p.id).sort((a, b) => this.belief(b) - this.belief(a))[0] ?? null;
    if (!this.report && this.reporter) {
      const v = [...mem.vitals.keys()][0];
      if (v && !imp) add('vitals', 94, { k: 'vitals', victim: n(v) });
      else if (!mem.proofs.some((p) => living(p.who))) add('button', 88, { k: 'button', who: top && this.belief(top) > 25 ? n(top) : undefined });
    }

    const against = accusers(w.selfId);
    const alibi = this.alibi();
    if (against.length) {
      const hard = against.find((a) => a.witness);
      const by = (hard ?? against[against.length - 1]).by;
      if (w.priv!.role === 'engineer' && hard?.witness === 'vent') add('defend', 86, { k: 'engineer' });
      else if (hard && !this.done.has('counter') && this.roll('counterFirst', 0.6)) add('counter', 86, { k: 'counter', accuser: n(by) });
      else add('defend', 85, { k: 'defend', accuser: n(by), room: alibi.room, task: alibi.task, with: alibi.with });
      if (against.length > 1) add('counter', 50, { k: 'counter', accuser: n(by) }, 0.5);
    }
    if (this.asked) add('answer', 84, { k: 'alibi', room: alibi.room, task: alibi.task, with: alibi.with });

    if (this.report && !this.reporter && !this.bodyRoom && elapsed > 5 && !this.bodyAsked) add('askBody', 62, { k: 'askBody' }, 0.7);

    if (!imp) {
      if (this.report && !this.reporter) for (const a of mem.atBody) if (living(a.who) && a.who !== this.caller) add(`at:${a.who}`, 75, { k: 'atBody', who: n(a.who), victim: n(a.victim) });
      for (const [v] of mem.vitals) if (!this.victim) add('vitals', 70, { k: 'vitals', victim: n(v) }, 0.6);
      for (const [id, actual] of this.lies) if (living(id)) add(`liar:${id}`, 66, { k: 'liar', who: n(id), said: room(this.claimed.get(id)!), actual: room(actual) });
      for (const [id, at] of mem.faked) if (living(id)) add(`faked:${id}`, 63, { k: 'faked', who: n(id), room: room(at) }, 0.75);
      for (const id of this.notWithMe) if (living(id)) add(`notme:${id}`, 67, { k: 'notWithMe', who: n(id) });
      if (this.lastWith && this.victim && living(this.lastWith) && !this.vouchFor(this.lastWith)) {
        const at = mem.last.get(this.victim)?.room;
        if (at) add('lastWith', 61, { k: 'lastWith', who: n(this.lastWith), victim: n(this.victim), room: room(at) }, 0.8);
      }
      if (this.around.length === 1 && this.bodyRoom && !this.vouchFor(this.around[0])) add('around', 56, { k: 'aroundBody', who: n(this.around[0]), room: room(this.bodyRoom) }, 0.7);
      for (const a of new Set(this.accusations.map((x) => x.who))) {
        if (a === w.selfId || !living(a) || this.accusations.some((x) => x.who === a && x.by === w.selfId)) continue;
        if (mem.cleared.has(a)) add(`scan:${a}`, 72, { k: 'scanned', who: n(a) });
        else if (this.vouchFor(a) && !mem.proofOn(a)) add(`vouch:${a}`, 71, { k: 'vouch', who: n(a), room: alibi.room });
        else if (top === a && this.belief(a) >= 20) add(`agree:${a}`, 36, { k: 'agree', who: n(a) }, 0.25 + this.me.trigger * 0.4);
        else if (this.belief(a) < 12 && !this.accusations.some((x) => x.who === a && x.witness)) add(`doubt:${a}`, 34, { k: 'doubt', who: n(a) }, 0.25);
      }
    } else {
      const crew = (id: string) => living(id) && !w.isMate(id) && id !== w.selfId;
      const hot = [...new Set(this.accusations.filter((a) => crew(a.who)).map((a) => a.who))];
      if (hot.length) add(`agree:${hot[0]}`, 44, { k: 'agree', who: n(hot[0]) }, 0.3);
      const mate = this.accusations.find((a) => w.isMate(a.who) && !a.witness);
      if (mate) add(`doubt:${mate.who}`, 42, { k: 'doubt', who: n(mate.who) }, 0.35);
      // Point at someone who really was around there, if anyone was.
      const scapegoat = this.around.find(crew);
      if (!hot.length && elapsed > 5) {
        if (scapegoat && this.bodyRoom && !this.reporter) add('frame', 55, { k: 'aroundBody', who: n(scapegoat), room: room(this.bodyRoom) }, 0.45 + this.me.bold * 0.3);
        else if (elapsed > 9) {
          const quiet = w.others().filter((p) => crew(p.id) && !this.clears.some((c) => c.who === p.id));
          if (quiet.length) {
            const id = this.pickOnce('goat', quiet.map((p) => p.id));
            if (id) add('goat', 24, { k: 'accuse', who: n(id) }, 0.12 + this.me.bold * 0.25);
          }
        }
      }
    }

    if (this.report || imp) {
      const saw = this.recentlySeen();
      if (!this.reporter && !this.done.has('answer') && !this.done.has('defend')) {
        if (alibi.with || saw || imp || this.rng() < 0.7) add('alibi', 30, { k: 'alibi', room: alibi.room, task: alibi.task, with: alibi.with, saw }, 0.75);
        else add('alibi', 30, { k: 'nothing', room: alibi.room }, 0.75);
      }
    }
    if (elapsed > 9 && top && !voting && !this.spoke.has(top) && this.belief(top) > 4) add(`ask:${top}`, 22, { k: 'askWhere', who: n(top) }, 0.4);
    if (!imp && elapsed > 10 && top && this.belief(top) > 16 && !this.accusations.some((a) => a.who === top)) add(`accuse:${top}`, 26, { k: 'accuse', who: n(top) }, 0.5);
    if (elapsed > 11 || voting) {
      const v = this.choose();
      if (v === 'skip') {
        if (!this.accusations.some((a) => a.by === w.selfId && a.who !== w.selfId)) add('vote', 12, { k: 'skip' }, 0.4);
      } else if (this.lastChance && !imp && this.belief(v) < 40) add('vote', 18, { k: 'mustVote', who: n(v) }, 0.6);
      else add('vote', 18, { k: 'voting', who: n(v) }, 0.55);
    }
    return out.sort((a, b) => b.prio - a.prio);
  }

  private readonly said = new Set<string>();
  private readonly picks = new Map<string, string | null>();
  private pickOnce(key: string, from: string[]): string | null {
    if (!this.picks.has(key)) this.picks.set(key, from.length ? pick(this.rng, from) : null);
    return this.picks.get(key)!;
  }

  private alibi(): { room: string; task: string | null; with?: string } {
    const { w, mem } = this;
    let task = this.ctx.task?.room === this.cover.room ? this.ctx.task.name : null;
    if (w.impostor) {
      const kind = this.pickOnce('task', w.taskSpots.filter((s) => s.st.room === this.cover.room).map((s) => s.st.kind));
      task ??= kind ? TASK_DEFS[kind as TaskType].name : null;
    }
    const room = w.roomName(this.cover.room) ?? 'the hallway';
    if (w.impostor) return { room, task, with: this.cover.with && !this.dead(this.cover.with) ? w.name(this.cover.with) : undefined };
    const pal = w.others().find((p) => mem.hadEyesOn(p.id, this.startedAt, 6000));
    return { room, task, with: pal?.name };
  }

  private recentlySeen(): { who: string; room: string } | undefined {
    const { w, mem } = this;
    const id = this.pickOnce('saw', w.others().map((p) => p.id).filter((id) => {
      const l = mem.last.get(id);
      return l && !w.isMate(id) && this.startedAt - l.at < 25_000 && l.room !== this.cover.room;
    }));
    const l = id ? mem.last.get(id) : undefined;
    return id && l && !this.dead(id) ? { who: w.name(id), room: w.roomName(l.room) ?? 'the hallway' } : undefined;
  }

  private lastTick = 0;

  tick(now: number, send: Send): void {
    const m = this.w.pub!.meeting;
    if (!m || !this.w.alive || (m.stage !== 'discussion' && m.stage !== 'voting')) return;
    if (now - this.lastTick < 200) return;
    if (!this.lastTick) this.quietUntil = now + 500 + this.rng() * 900;
    this.lastTick = now;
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
      if (!p.idea.key.startsWith('vote') && !this.ideas().some((i) => i.key === p.idea.key)) return;
      send({ t: 'chat', text: p.text });
      this.done.add(p.idea.key);
      if (p.idea.key === 'defend') this.defended++;
      if (p.idea.key === 'answer') this.asked = false;
      if (p.idea.prio < 60) this.optional--;
      this.quietUntil = now + 1500 + this.rng() * 3000;
      return;
    }
    if (now < this.quietUntil) return;
    const idea = this.ideas()[0];
    if (!idea) return;
    if (idea.prio < 60) {
      // Small talk: only when there's room for it.
      if (this.optional <= 0 || now - this.lastChatAt < 1200 + this.rng() * 2500) return;
      if (this.chat.length > 10 && this.rng() < 0.6) {
        this.optional--;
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
    const think = idea.prio >= 80 ? this.me.reaction + this.rng() * 900 : this.me.reaction + 500 + this.rng() * 4500;
    const pending = { idea, text: text as string | null, at: now + think + (text.length / TYPING_CPS) * 1000 * this.me.pace };
    this.pending = pending;
    if (llmConfig()) {
      pending.text = null;
      void botLine(this.brief(text)).then((line) => {
        if (this.open) pending.text = line;
      });
    }
  }

  /** Everything the optional language model gets to see. */
  private brief(draft: string) {
    const { w } = this;
    const facts = this.ideas().filter((i) => i.prio >= 55 || i.key === 'alibi').map((i) => render(i.say, this.rng));
    return {
      name: w.name(w.selfId),
      impostor: w.impostor,
      teammates: w.others().filter((p) => w.isMate(p.id)).map((p) => p.name),
      draft,
      facts,
      alive: [...w.others().map((p) => p.name), w.name(w.selfId)],
      chat: this.chat,
    };
  }

  // ---- voting ----

  private vote(now: number, send: Send): void {
    const target = this.choose();
    const sure = target !== 'skip' && this.belief(target) >= 60;
    if (!this.voteAt) {
      const span = Math.min(19_000, this.w.settings.votingTime * 450);
      this.voteAt = now + (sure ? 1500 + this.rng() * span * 0.35 : span * 0.2 + this.rng() * span * 0.8) * Math.min(1, this.me.pace);
    }
    if (now < this.voteAt) return;
    // Hear people out if they're still talking.
    if (!sure && this.delays < 2 && now - this.lastChatAt < 1800) {
      this.delays++;
      this.voteAt = now + 1500 + this.rng() * 2000;
      return;
    }
    send({ t: 'vote', target });
  }

  /** An ejected player's role was shown: the people who pushed for it (or against it) look different now. */
  learn(ejected: string, wasImpostor: boolean): void {
    if (this.w.impostor) return;
    for (const a of this.accusations) {
      if (a.who !== ejected || a.by === this.w.selfId) continue;
      if (wasImpostor) this.mem.add(a.by, a.witness ? -30 : -8);
      // "I saw him do it", and he hadn't.
      else this.mem.add(a.by, a.witness ? 65 : 5);
    }
    if (!wasImpostor) return;
    for (const c of this.clears) if (c.who === ejected && c.by !== this.w.selfId && c.by !== ejected) this.mem.add(c.by, 18);
    // Everything the impostor said against others was probably a lie.
    for (const a of this.accusations) if (a.by === ejected && a.who !== this.w.selfId) this.mem.add(a.who, -10);
  }
}
