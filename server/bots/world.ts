import { BASE_SPEED, KILL_RANGES, LIGHTS_FADE_MS, LIGHTS_VISION_FACTOR, USE_RANGE, VISION_BASE } from '../../shared/constants';
import { clamp, dist, lerp, pointInRect, type Seg } from '../../shared/geom';
import { getMap, type CompiledMap } from '../../shared/map';
import { stationDistance } from '../../shared/map/build';
import type { RoomDef, StationDef } from '../../shared/map/types';
import type { ServerMessage, SnapMessage } from '../../shared/protocol';
import type { GameSettings } from '../../shared/settings';
import { doorSegs } from '../../shared/sim/movement';
import { hasLineOfSight } from '../../shared/sim/visibility';
import { F_DISCONNECTED, F_GHOST, F_SCANNING, F_TEAMMATE, isImpostorRole, type PrivState, type PubPlayer, type PubState } from '../../shared/types';
import type { Terrain, Walker } from './mover';
import { navFor, type Goal, type Nav } from './nav';

/** Another player as this bot sees them right now. */
export interface Seen {
  /** Entity handle: only good for following someone we haven't lost sight of, and for the kill message. */
  eid: number;
  /** Who they look like. A shapeshifter looks like somebody else, and the bot can't tell. */
  id: string;
  x: number;
  y: number;
  /** Fellow impostor (impostors are told). */
  mate: boolean;
  scanning: boolean;
}

export interface SeenBody {
  id: number;
  x: number;
  y: number;
  victim: string;
  at: number;
}

/**
 * What one bot knows about the match. It is fed the same filtered messages a
 * browser gets and nothing else: bots have no reference to the Game, so they
 * can't look at roles or positions a person in their seat couldn't see. On top
 * of that the browser hides anyone outside the vision circle or behind a wall,
 * and so does `visible()`.
 */
export class BotWorld implements Terrain {
  readonly map: CompiledMap;
  readonly nav: Nav;
  pub: PubState | null = null;
  priv: PrivState | null = null;
  snap: SnapMessage | null = null;
  closedDoors: string[] = [];
  doorSegs: Seg[] = [];
  /** Where people do tasks. `whole`: finishing here always finishes a task, so the task bar should move. */
  readonly taskSpots: { st: StationDef; whole: boolean }[] = [];

  constructor(
    readonly selfId: string,
    readonly settings: GameSettings,
  ) {
    this.map = getMap(settings.map);
    this.nav = navFor(this.map);
    const steps = new Map<string, boolean>();
    for (const r of this.map.def.tasks) for (const pool of r.steps) for (const id of pool) steps.set(id, (steps.get(id) ?? true) && r.steps.length === 1);
    for (const [id, whole] of steps) {
      const st = this.map.stations.get(id);
      if (st) this.taskSpots.push({ st, whole });
    }
  }

  onMessage(msg: ServerMessage): void {
    if (msg.t === 'pub') {
      this.pub = msg.state;
      const ids = Object.keys(msg.state.doors).sort();
      if (ids.join() !== this.closedDoors.join()) {
        this.closedDoors = ids;
        this.doorSegs = doorSegs(this.map, ids);
      }
    } else if (msg.t === 'priv') this.priv = msg.state;
    else if (msg.t === 'snap') this.snap = msg;
  }

  get ready(): boolean {
    return !!(this.pub && this.priv && this.snap?.you);
  }
  get x(): number {
    return this.snap!.you![0];
  }
  get y(): number {
    return this.snap!.you![1];
  }
  get alive(): boolean {
    return !(this.snap!.you![2] & F_GHOST);
  }
  get walker(): Walker {
    return { x: this.x, y: this.y, ghost: !this.alive };
  }
  get impostor(): boolean {
    return isImpostorRole(this.priv!.role);
  }
  get speed(): number {
    return BASE_SPEED * this.settings.playerSpeed;
  }
  get killRange(): number {
    return KILL_RANGES[this.settings.killDistance];
  }
  /** Venting isn't proof of anything when the lobby settings allow engineers. */
  get engineersPossible(): boolean {
    return this.settings.engineerCount > 0 && this.settings.engineerChance > 0;
  }

  player(id: string | null): PubPlayer | undefined {
    return id === null ? undefined : this.pub!.players.find((p) => p.id === id);
  }
  name(id: string | null): string {
    return this.player(id)?.name ?? 'someone';
  }
  isMate(id: string): boolean {
    return id !== this.selfId && this.priv!.team.includes(id);
  }
  /** Everyone else who is alive as far as the public knows. */
  others(): PubPlayer[] {
    return this.pub!.players.filter((p) => p.id !== this.selfId && !p.dead && !p.disconnected);
  }

  crewVision(now: number): number {
    const s = this.pub!.sabotage;
    const r = this.settings.crewVision * VISION_BASE;
    return s?.kind === 'lights' ? r * lerp(1, LIGHTS_VISION_FACTOR, clamp((now - s.startedAt) / LIGHTS_FADE_MS, 0, 1)) : r;
  }
  vision(now: number): number {
    return this.impostor ? this.settings.impostorVision * VISION_BASE : this.crewVision(now);
  }
  clearSight(ax: number, ay: number, bx: number, by: number): boolean {
    return hasLineOfSight(ax, ay, bx, by, this.map.visionGrid, this.doorSegs);
  }
  canSee(x: number, y: number, now: number): boolean {
    if (!this.alive) return true;
    if (dist(this.x, this.y, x, y) <= this.vision(now) && this.clearSight(this.x, this.y, x, y)) return true;
    return this.priv!.console === 'cams' && !this.priv!.commsDown && this.map.cameras.some((c) => pointInRect(x, y, c.view));
  }

  /** Living players on this bot's screen. */
  visible(now: number): Seen[] {
    const out: Seen[] = [];
    for (const [eid, x, y, flags, look] of this.snap!.ents) {
      if (flags & (F_GHOST | F_DISCONNECTED) || !this.canSee(x, y, now)) continue;
      const p = this.pub!.players[look];
      if (p) out.push({ eid, id: p.id, x, y, mate: !!(flags & F_TEAMMATE), scanning: !!(flags & F_SCANNING) });
    }
    return out;
  }
  bodies(now: number): SeenBody[] {
    const out: SeenBody[] = [];
    for (const [id, x, y, color, at] of this.snap!.bodies) {
      if (!this.canSee(x, y, now)) continue;
      const v = this.pub!.players.find((p) => p.color === color);
      if (v) out.push({ id, x, y, victim: v.id, at });
    }
    return out;
  }

  walk(x: number, y: number, key: string, tx: number, ty: number): number {
    return this.nav.walkDist(x, y, key, tx, ty);
  }
  /** The task station someone at (x, y) seems to be using. */
  spotAt(x: number, y: number): { st: StationDef; whole: boolean } | null {
    let best = null;
    let bestD = USE_RANGE + 8;
    for (const s of this.taskSpots) {
      const d = stationDistance(s.st, x, y);
      if (d < bestD) [best, bestD] = [s, d];
    }
    return best;
  }
  toStation(x: number, y: number, id: string): number {
    const st = this.map.stations.get(id);
    if (!st) return Infinity;
    const at = this.nav.stand(st, USE_RANGE);
    return this.walk(x, y, `st:${id}`, at.x, at.y);
  }
  /** Distance to a station for using it (Infinity from the wrong side of a wall). */
  reach(st: StationDef, x = this.x, y = this.y): number {
    return this.nav.reach(st, x, y, USE_RANGE);
  }
  stationGoal(st: StationDef, range = USE_RANGE): Goal {
    const at = this.nav.stand(st, USE_RANGE);
    return {
      key: `st:${st.id}:${Math.round(range)}`, x: at.x, y: at.y, range, fixed: `st:${st.id}`, slack: USE_RANGE + Math.max(st.area?.w ?? 0, st.area?.h ?? 0),
      dist: (x, y) => this.reach(st, x, y),
    };
  }

  roomName(id: string | null): string | null {
    return id ? this.map.rooms.get(id)?.name ?? id : null;
  }
  /** Straight-line distance from a point to the closest part of a room. */
  roomGap(r: RoomDef, x: number, y: number): number {
    const boxes = [...r.rects, ...(r.polys ?? []).map((p) => {
      const [xs, ys] = [p.map((v) => v.x), p.map((v) => v.y)];
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    })];
    return Math.min(...boxes.map((q) => Math.hypot(Math.max(q.x - x, 0, x - q.x - q.w), Math.max(q.y - y, 0, y - q.y - q.h))));
  }
  /** The room at a point, or the closest one when it's out in a hallway. */
  placeId(x: number, y: number): string {
    const at = this.map.roomAt(x, y);
    if (at) return at;
    let best = this.map.def.rooms[0];
    let bestD = Infinity;
    for (const r of this.map.def.rooms) {
      if (r.outdoor) continue;
      const d = this.roomGap(r, x, y);
      if (d < bestD) [best, bestD] = [r, d];
    }
    return best.id;
  }
}
