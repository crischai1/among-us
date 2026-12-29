import { BotBrain } from '../../server/bots/BotBrain';
import { BOT_NAMES } from '../../server/bots/persona';
import { atLevel } from '../../server/bots/smart/SmartBrain';
import { Game } from '../../server/game/Game';
import type { SPlayer } from '../../server/game/types';
import { TICK_MS } from '../../shared/constants';
import { dist } from '../../shared/geom';
import type { ClientMessage } from '../../shared/protocol';
import { DEFAULT_SETTINGS, type BotLevel, type GameSettings, type MapId } from '../../shared/settings';
import { hasLineOfSight } from '../../shared/sim/visibility';
import type { WinReason, Winner } from '../../shared/types';

/** Which bots play each side. */
export interface Matchup {
  crew: BotLevel;
  imp: BotLevel;
}

export interface SimOptions extends Matchup {
  map: MapId;
  seed: number;
  players: number;
  /** Seats taken by a person who never touches the keyboard (always crew). */
  idle: number;
  settings: Partial<GameSettings>;
  /** Keep the story of the game: chat, kills, votes. */
  story?: boolean;
  /** Called when a vote has been counted, with everything there is to know. */
  probe?: (g: Game, brains: ReadonlyMap<string, BotBrain>) => void;
}

export interface MeetingRecord {
  kind: 'report' | 'emergency';
  callerImp: boolean;
  alive: number;
  impsAlive: number;
  /** Living crew bots' votes. */
  onImp: number;
  onCrew: number;
  skipped: number;
  /** Share of right votes if every vote had been a blind guess. */
  chance: number;
  ejected: 'imp' | 'crew' | null;
  lines: number;
  /** Impostors' votes: on a living crewmate, a partner, or skip. */
  impOnCrew: number;
  impOnMate: number;
  impSkip: number;
}

export interface GameRecord extends Matchup {
  map: MapId;
  seed: number;
  winner: Winner | 'none';
  reason: WinReason | 'timeout';
  minutes: number;
  tasksDone: number;
  tasksTotal: number;
  imps: number;
  /** Impostors voted out. */
  caught: number;
  /** Crewmates voted out. */
  wrong: number;
  kills: number;
  /** Kills with at least one living crewmate looking. */
  seenKills: number;
  /** Seconds from each kill to its meeting (or null if nobody ever found it). */
  found: (number | null)[];
  meetings: MeetingRecord[];
  sabotages: number;
  /** Seconds each sabotage lasted. */
  sabSecs: number[];
  /** Times a bot pushed the keys for 1.5 s and got nowhere. */
  stuck: number;
  /** Times a crewmate with tasks left stood around for 20 s doing nothing. */
  loafing: number;
  /** Share of walking steps that turned straight back. */
  jitter: number;
  walkMinutes: number;
  ventsSeen: number;
  vents: number;
  /** Messages the bots sent that the simulator considers malformed. */
  errors: string[];
  /** Fingerprint of everything the bots did. */
  trace: string;
  story?: string[];
}

const mix = (h: number, n: number) => Math.imul(h ^ (n | 0), 0x01000193) >>> 0;
function hashText(h: number, s: string): number {
  for (let i = 0; i < s.length; i++) h = mix(h, s.charCodeAt(i));
  return h;
}

/** Play one whole game between bots with a fake clock. The same options always give the same game. */
export function playGame(o: SimOptions): GameRecord {
  const base: GameSettings = { ...DEFAULT_SETTINGS, map: o.map, ...o.settings };
  const ids = Array.from({ length: o.players }, (_, i) => `p${i}`);
  // Idle people sit in the first seats and are never impostors.
  const isIdle = (id: string) => Number(id.slice(1)) < o.idle;
  const brains = new Map<string, BotBrain>();
  let now = 1_000_000;
  let trace = 0x811c9dc5;
  const story: string[] = [];
  const clock = () => `${String(Math.floor((g.now - 1_000_000) / 60_000)).padStart(2)}:${String(Math.floor(((g.now - 1_000_000) / 1000) % 60)).padStart(2, '0')}`;
  const tell = (s: string) => {
    if (o.story) story.push(`${clock()} ${s}`);
  };

  const g: Game = new Game(
    { players: ids.map((id, i) => ({ id, name: isIdle(id) ? `Human${i}` : BOT_NAMES[i % BOT_NAMES.length], color: i })), settings: base, seed: o.seed, now, forcedRoles: Object.fromEntries(ids.filter(isIdle).map((id) => [id, 'crewmate'])) },
    (id, msg) => brains.get(id)?.onMessage(msg, g?.now ?? now),
  );
  ids.forEach((id, i) => {
    if (isIdle(id)) return;
    const level = g.isImpostor(g.byId.get(id)!) ? o.imp : o.crew;
    const b = atLevel(new BotBrain((Math.imul(o.seed, 7919) + i * 104729) >>> 0), level);
    brains.set(id, b);
    b.begin(id, { ...base, botLevel: level }, o.players);
  });

  const imp = (p: SPlayer) => g.isImpostor(p);
  const who = (p: SPlayer) => `${p.name}${imp(p) ? '*' : ''}`;
  const rec: GameRecord = {
    crew: o.crew, imp: o.imp, map: o.map, seed: o.seed, winner: 'none', reason: 'timeout', minutes: 0, tasksDone: 0, tasksTotal: 0,
    imps: g.players.filter(imp).length, caught: 0, wrong: 0, kills: 0, seenKills: 0, found: [], meetings: [], sabotages: 0, sabSecs: [],
    stuck: 0, loafing: 0, jitter: 0, walkMinutes: 0, ventsSeen: 0, vents: 0, errors: [], trace: '',
  };

  // Movement quality, judged from outside: what the keys said and where the body went.
  const walk = new Map(ids.map((id) => [id, { x: 0, y: 0, at: 0, pushed: 0, ticks: 0, px: 0, py: 0, dx: 0, dy: 0, stillAt: 0 }]));
  let steps = 0;
  let turns = 0;
  const pushed = new Set<string>();
  const watchers = (p: SPlayer, x: number, y: number, not?: SPlayer) =>
    g.players.filter((q) => q !== p && q !== not && q.alive && !q.removed && !q.venting && !imp(q) && dist(q.x, q.y, x, y) <= g.visionRadius(q) && hasLineOfSight(q.x, q.y, x, y, g.map.visionGrid, g.closedDoorSegs()));

  g.beforeTick = () => {
    pushed.clear();
    for (const [id, b] of brains) {
      b.tick(g.now, (msg: ClientMessage) => {
        const p = g.byId.get(id)!;
        const s = JSON.stringify(msg);
        trace = hashText(trace, id + s);
        if (msg.t === 'input' && (msg.dx || msg.dy)) pushed.add(id);
        const bodies = g.bodies.length;
        const inVent = p.venting;
        g.handle(id, msg, g.now);
        if (msg.t === 'kill' && g.bodies.length > bodies) {
          const v = g.byId.get(g.bodies[g.bodies.length - 1].victimId)!;
          const eyes = watchers(p, v.x, v.y, v);
          rec.kills++;
          if (eyes.length) rec.seenKills++;
          deaths.set(v.id, g.now);
          tell(`KILL ${who(p)} -> ${v.name} in ${g.map.roomAt(v.x, v.y) ?? 'hall'}${eyes.length ? ` (seen by ${eyes.map(who).join(', ')})` : ''}`);
        }
        if (msg.t === 'vent' && imp(p) && (msg.action === 'enter' || msg.action === 'exit') && p.venting !== inVent) {
          rec.vents++;
          const eyes = watchers(p, p.x, p.y);
          if (eyes.length) rec.ventsSeen++;
          tell(`VENT ${who(p)} ${msg.action} ${g.map.roomAt(p.x, p.y) ?? 'hall'}${eyes.length ? ` (seen by ${eyes.map(who).join(', ')})` : ''}`);
        }
        if (msg.t === 'chat') {
          if (p.lastChatAt === g.now && g.meeting) {
            lines++;
            tell(`  <${who(p)}> ${msg.text}`);
          }
        }
        if (msg.t === 'report' || msg.t === 'emergency') if (g.meeting) tell(`MEETING ${msg.t} by ${who(p)}${g.meeting.bodyColor !== null ? ` over ${g.players[g.meeting.bodyColor].name}` : ''}`);
      });
    }
  };

  const deaths = new Map<string, number>();
  let lines = 0;
  let phase = g.phase;
  let sab: { kind: string; at: number } | null = null;
  let recorded = false;
  const end = now + 40 * 60_000;
  let second = 0;
  while (!g.gameOver && now < end) {
    now += TICK_MS;
    g.update(now);
    // Meetings
    if (g.phase !== phase) {
      if (g.phase === 'meeting') {
        lines = 0;
        recorded = false;
        for (const at of deaths.values()) rec.found.push((g.now - at) / 1000);
        deaths.clear();
      }
      phase = g.phase;
      for (const w of walk.values()) w.at = w.stillAt = 0;
    }
    const m = g.meeting;
    if (m?.stage === 'results' && m.results && !recorded) {
      recorded = true;
      const alive = g.players.filter((p) => p.alive && !p.removed);
      const r: MeetingRecord = {
        kind: m.kind, callerImp: imp(g.byId.get(m.callerId)!), alive: alive.length, impsAlive: alive.filter(imp).length,
        onImp: 0, onCrew: 0, skipped: 0, chance: 0, ejected: null, lines, impOnCrew: 0, impOnMate: 0, impSkip: 0,
      };
      r.chance = r.impsAlive / (alive.length - 1);
      for (const [voter, target] of Object.entries(m.votes)) {
        const v = g.byId.get(voter)!;
        const t = g.byId.get(target);
        if (voter === target) rec.errors.push(`${voter} voted for themselves`);
        if (imp(v)) t ? (imp(t) ? r.impOnMate++ : r.impOnCrew++) : r.impSkip++;
        else t ? (imp(t) ? r.onImp++ : r.onCrew++) : r.skipped++;
      }
      const out = m.results.ejectedId ? g.byId.get(m.results.ejectedId)! : null;
      if (out) {
        r.ejected = imp(out) ? 'imp' : 'crew';
        if (imp(out)) rec.caught++;
        else rec.wrong++;
      }
      rec.meetings.push(r);
      o.probe?.(g, brains);
      tell(`VOTES ${Object.entries(m.votes).map(([v, t]) => `${who(g.byId.get(v)!)}>${t === 'skip' ? 'skip' : who(g.byId.get(t)!)}`).join('  ')} => ${out ? `${who(out)} out` : 'nobody'}`);
    }
    // Sabotage
    if (g.sabotage && (!sab || sab.at !== g.sabotage.startedAt)) {
      sab = { kind: g.sabotage.kind, at: g.sabotage.startedAt };
      rec.sabotages++;
      tell(`SABOTAGE ${sab.kind}`);
    } else if (!g.sabotage && sab) {
      rec.sabSecs.push((g.now - sab.at) / 1000);
      sab = null;
    }
    // Movement
    if (g.phase === 'playing') {
      for (const [id] of brains) {
        const p = g.byId.get(id)!;
        const w = walk.get(id)!;
        if (!p.alive || p.venting) {
          w.at = w.stillAt = 0;
          continue;
        }
        if (!w.at) Object.assign(w, { x: p.x, y: p.y, at: now, pushed: 0, ticks: 0, px: p.x, py: p.y, dx: 0, dy: 0 });
        w.ticks++;
        if (pushed.has(id)) w.pushed++;
        const [dx, dy] = [Math.sign(Math.round((p.x - w.px) * 2)), Math.sign(Math.round((p.y - w.py) * 2))];
        if ((dx || dy) && Math.hypot(p.x - w.px, p.y - w.py) < 20) {
          steps++;
          if ((dx && dx === -w.dx) || (dy && dy === -w.dy)) turns++;
          w.stillAt = 0;
        } else if (!p.openStation && !p.console && !p.battery?.open && !imp(p) && p.tasks.some((t) => !t.done) && !g.commsDown) {
          if (!w.stillAt) w.stillAt = now;
          else if (now - w.stillAt > 20_000) {
            rec.loafing++;
            w.stillAt = now;
          }
        } else w.stillAt = 0;
        Object.assign(w, { px: p.x, py: p.y, dx, dy });
        if (now - w.at >= 1500) {
          if (w.pushed > w.ticks * 0.8 && Math.hypot(p.x - w.x, p.y - w.y) < 15) {
            rec.stuck++;
            tell(`STUCK ${who(p)} at ${Math.round(p.x)},${Math.round(p.y)} (${g.map.roomAt(p.x, p.y) ?? 'hall'})`);
          }
          Object.assign(w, { x: p.x, y: p.y, at: now, pushed: 0, ticks: 0 });
        }
      }
    }
    if (now - second >= 1000) {
      second = now;
      for (const p of g.players) trace = mix(mix(trace, Math.round(p.x * 10)), Math.round(p.y * 10));
    }
  }
  for (const _ of deaths) rec.found.push(null);
  const prog = g.taskProgress();
  Object.assign(rec, {
    winner: g.gameOver?.winner ?? 'none', reason: g.gameOver?.reason ?? 'timeout', minutes: (g.now - 1_000_000) / 60_000,
    tasksDone: prog.done, tasksTotal: prog.total, jitter: steps ? turns / steps : 0, walkMinutes: (steps * TICK_MS) / 60_000,
    trace: trace.toString(16).padStart(8, '0'),
  });
  tell(`END ${rec.winner} by ${rec.reason}, tasks ${prog.done}/${prog.total}`);
  if (o.story) rec.story = story;
  return rec;
}
