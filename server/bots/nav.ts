import { PLAYER_RADIUS } from '../../shared/constants';
import { pointInRect, segDist, type Seg, type Vec } from '../../shared/geom';
import { stationDistance } from '../../shared/map/build';
import type { RoomDef, StationDef } from '../../shared/map/types';
import { CELL, roomLabel, type CompiledMap } from '../../shared/map/compile';

/** Clearance is measured up to this far from a cell centre. */
const MAX_CLEAR = 48;
/** A player standing at a free cell's centre has this much room to spare. */
const MIN_CLEAR = PLAYER_RADIUS + 2;
/** Paths prefer cells at least this far from walls and furniture. */
const COMFORT = 30;
/** Straight-line shortcuts need this much room at every sampled cell (covers being off-centre in a cell). */
export const LINE_CLEAR = PLAYER_RADIUS + CELL * 0.75;

/** Somewhere a bot wants to be: within `range` of whatever `dist` measures. */
export interface Goal {
  /** Same key = same goal, so the current path is kept. */
  key: string;
  x: number;
  y: number;
  range: number;
  dist: (x: number, y: number) => number;
  /** Set when (x, y) never moves: names the point, so its walking distances can guide the search. */
  fixed?: string;
  /** How far past `range` of (x, y) it can still count as there (stations that are wider than a point). */
  slack?: number;
}

export const pointGoal = (key: string, x: number, y: number, range: number, fixed?: string): Goal => ({
  key, x, y, range, fixed, dist: (px, py) => Math.hypot(px - x, py - y),
});

const DIRS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

/** Distance for cells a walker can't get to. */
const FAR = 65535;

/** The floor with some doors shut. */
export interface Shut {
  cells: Set<number>;
  /** Free cells with the ones by shut doors taken out. */
  open: Uint8Array;
  part: Uint16Array;
}

interface Stand extends Vec {
  /** Room to be in, or null if anywhere in range will do. */
  room: string | null;
}

/** Min-heap of cell indices keyed by f-score. */
class Heap {
  private items: number[] = [];
  constructor(private f: Float64Array) {}
  get size() {
    return this.items.length;
  }
  push(i: number): void {
    const a = this.items;
    a.push(i);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (this.f[a[p]] <= this.f[a[k]]) break;
      [a[p], a[k]] = [a[k], a[p]];
      k = p;
    }
  }
  pop(): number {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < a.length && this.f[a[l]] < this.f[a[m]]) m = l;
        if (r < a.length && this.f[a[r]] < this.f[a[m]]) m = r;
        if (m === k) break;
        [a[m], a[k]] = [a[k], a[m]];
        k = m;
      }
    }
    return top;
  }
}

/**
 * Walkability grid for bots. Each cell knows how far its centre is from the
 * nearest wall or piece of furniture; a cell is free when a player fits there.
 * A* over it prefers roomy cells, so bots walk down the middle of halls and
 * give tables a wide berth instead of grinding along their edges.
 */
export class Nav {
  readonly cols: number;
  readonly rows: number;
  readonly free: Uint8Array;
  readonly clear: Float32Array;
  private cost: Float32Array;
  private g: Float64Array;
  private f: Float64Array;
  private from: Int32Array;
  private seen: Uint32Array;
  private closed: Uint32Array;
  private stamp = 0;

  constructor(readonly map: CompiledMap) {
    this.cols = map.cols;
    this.rows = map.rows;
    const n = this.cols * this.rows;
    this.free = new Uint8Array(n);
    this.clear = new Float32Array(n);
    this.cost = new Float32Array(n);
    const segs: Seg[] = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        if (!map.walkable[i]) continue;
        const x = c * CELL + CELL / 2;
        const y = r * CELL + CELL / 2;
        // The middle of a table is far from the table's edges, but you can't stand there.
        if (map.def.obstacles.some((o) => (o.rect ? pointInRect(x, y, o.rect) : o.circle ? Math.hypot(x - o.circle.x, y - o.circle.y) < o.circle.r : false))) continue;
        segs.length = 0;
        map.moveGrid.query(x - MAX_CLEAR, y - MAX_CLEAR, x + MAX_CLEAR, y + MAX_CLEAR, segs);
        let d = MAX_CLEAR;
        for (const s of segs) d = Math.min(d, segDist(x, y, s));
        this.clear[i] = d;
        if (d >= MIN_CLEAR) this.free[i] = 1;
        this.cost[i] = 1 + Math.max(0, COMFORT - d) / 5;
      }
    }
    this.g = new Float64Array(n);
    this.f = new Float64Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
  }

  cellOf(x: number, y: number): number {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(x / CELL)));
    const r = Math.min(this.rows - 1, Math.max(0, Math.floor(y / CELL)));
    return r * this.cols + c;
  }

  center(i: number): Vec {
    return { x: (i % this.cols) * CELL + CELL / 2, y: Math.floor(i / this.cols) * CELL + CELL / 2 };
  }

  /** Cells next to closed doors, which paths must avoid, and which parts of the map they cut off. */
  shut(ids: readonly string[], doors: readonly Seg[]): Shut {
    const key = ids.join();
    const known = this.shutCache.get(key);
    if (known) return known;
    if (this.shutCache.size > 5) this.shutCache.clear();
    const cells = this.doorCells(doors);
    const open = this.free.slice();
    for (const i of cells) open[i] = 0;
    const s = { cells, open, part: this.parts(open) };
    this.shutCache.set(key, s);
    return s;
  }
  private shutCache = new Map<string, Shut>();

  /** Number every connected stretch of floor. */
  private parts(open: Uint8Array): Uint16Array {
    const part = new Uint16Array(this.cols * this.rows);
    const around = [1, -1, this.cols, -this.cols];
    let n = 0;
    for (let s = 0; s < part.length; s++) {
      if (part[s] || !open[s]) continue;
      part[s] = ++n;
      const stack = [s];
      while (stack.length) {
        const i = stack.pop()!;
        for (const o of around) {
          const j = i + o;
          if (part[j] || !open[j]) continue;
          part[j] = n;
          stack.push(j);
        }
      }
    }
    return part;
  }

  private doorCells(doors: readonly Seg[]): Set<number> {
    const out = new Set<number>();
    const pad = PLAYER_RADIUS + CELL;
    for (const s of doors) {
      const c0 = Math.max(0, Math.floor((Math.min(s.x1, s.x2) - pad) / CELL));
      const c1 = Math.min(this.cols - 1, Math.floor((Math.max(s.x1, s.x2) + pad) / CELL));
      const r0 = Math.max(0, Math.floor((Math.min(s.y1, s.y2) - pad) / CELL));
      const r1 = Math.min(this.rows - 1, Math.floor((Math.max(s.y1, s.y2) + pad) / CELL));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          if (segDist(c * CELL + CELL / 2, r * CELL + CELL / 2, s) < PLAYER_RADIUS + 4) out.add(r * this.cols + c);
        }
      }
    }
    return out;
  }

  private ok(i: number, blocked?: Set<number>): boolean {
    return this.free[i] === 1 && !blocked?.has(i);
  }

  /** Nearest free cell to a point (spiral search), or -1. */
  nearestFree(x: number, y: number, blocked?: Set<number>, maxR = 8): number {
    const c0 = Math.floor(x / CELL);
    const r0 = Math.floor(y / CELL);
    let best = -1;
    let bestD = Infinity;
    for (let rad = 0; rad <= maxR && best < 0; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
          const c = c0 + dc;
          const r = r0 + dr;
          if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
          const i = r * this.cols + c;
          if (!this.ok(i, blocked)) continue;
          const p = this.center(i);
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    return best;
  }

  /** True if a player can walk the straight line a-b: every cell it crosses has at least `need` clearance. */
  clearLine(ax: number, ay: number, bx: number, by: number, blocked?: Set<number>, need = LINE_CLEAR): boolean {
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(len / (CELL / 2)));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const i = this.cellOf(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (!this.ok(i, blocked) || this.clear[i] < need) return false;
    }
    return true;
  }

  /** The roomiest free cell within `radius` cells of a point, to back away from whatever we're wedged against. */
  roomiest(x: number, y: number, radius = 4): Vec | null {
    const c0 = Math.floor(x / CELL);
    const r0 = Math.floor(y / CELL);
    let best = -1;
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const i = r * this.cols + c;
        if (this.free[i] && (best < 0 || this.clear[i] > this.clear[best])) best = i;
      }
    }
    return best < 0 ? null : this.center(best);
  }

  /**
   * A* from (sx, sy) to any cell whose centre is within the goal's range (less
   * a margin, so arriving at the centre is safely in range). Returns the cell
   * centres to walk through, or null if unreachable.
   */
  findPath(sx: number, sy: number, goal: Goal, shut?: Shut): Vec[] | null {
    const blocked = shut?.cells;
    const open = shut?.open ?? this.free;
    const start = this.nearestFree(sx, sy, blocked);
    if (start < 0) return null;
    const margin = Math.min(goal.range * 0.5, CELL);
    const isGoal = (i: number) => {
      const p = this.center(i);
      return goal.dist(p.x, p.y) <= goal.range - margin;
    };
    const field = goal.fixed ? this.field(goal.fixed, goal.x, goal.y) : null;
    if (field) {
      const way = this.descend(start, field, isGoal, blocked);
      if (way !== undefined) return way;
      const to = this.nearestFree(goal.x, goal.y);
      if (shut && to >= 0 && shut.part[to] && shut.part[to] !== shut.part[start]) return null;
    }
    const h = (i: number) => {
      // Knowing what each cell really costs keeps the search on course around walls.
      if (field && field[i] < FAR) return Math.max(0, (field[i] * 0.98) / CELL - (goal.range * 1.5) / CELL);
      const p = this.center(i);
      return Math.max(0, Math.hypot(p.x - goal.x, p.y - goal.y) - goal.range - (goal.slack ?? 0)) / CELL;
    };
    const id = ++this.stamp;
    if (id >= 0xfffffff0) {
      this.seen.fill(0);
      this.closed.fill(0);
      this.stamp = 1;
    }
    const heap = new Heap(this.f);
    this.g[start] = 0;
    this.f[start] = h(start);
    this.from[start] = -1;
    this.seen[start] = this.stamp;
    heap.push(start);
    let end = -1;
    while (heap.size) {
      const cur = heap.pop();
      if (this.closed[cur] === this.stamp) continue;
      this.closed[cur] = this.stamp;
      if (isGoal(cur)) {
        end = cur;
        break;
      }
      const cc = cur % this.cols;
      const cr = Math.floor(cur / this.cols);
      for (const [dc, dr, cost] of DIRS) {
        const c = cc + dc;
        const r = cr + dr;
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const nb = r * this.cols + c;
        if (!open[nb] || this.closed[nb] === this.stamp) continue;
        // No cutting corners.
        if (dc && dr && (!open[cr * this.cols + c] || !open[r * this.cols + cc])) continue;
        const g = this.g[cur] + cost * this.cost[nb];
        if (this.seen[nb] === this.stamp && g >= this.g[nb]) continue;
        this.seen[nb] = this.stamp;
        this.g[nb] = g;
        this.f[nb] = g + h(nb);
        this.from[nb] = cur;
        heap.push(nb);
      }
    }
    if (end < 0) return null;
    const cells: number[] = [];
    for (let i = end; i >= 0; i = this.from[i]) cells.push(i);
    cells.reverse();
    return cells.map((i) => this.center(i));
  }

  private fields = new Map<string, Uint16Array>();

  /**
   * What the walk to a fixed point costs from every cell (doors ignored): its
   * length, plus a bit for squeezing along walls. Worked out once per map.
   */
  private field(key: string, x: number, y: number): Uint16Array {
    const known = this.fields.get(key);
    if (known) return known;
    const n = this.cols * this.rows;
    const cost = new Uint16Array(n).fill(FAR);
    this.fields.set(key, cost);
    const start = this.nearestFree(x, y);
    if (start < 0) return cost;
    // Dial's algorithm: a bucket per cost, in a ring as long as the priciest step.
    const steps = DIRS.map(([dc, dr, c]) => ({ dc, dr, o: dr * this.cols + dc, w: c * CELL }));
    const ring = Math.ceil(CELL * Math.SQRT2 * (1 + (COMFORT - MIN_CLEAR) / 5)) + 2;
    const buckets: number[][] = Array.from({ length: ring }, () => []);
    cost[start] = 0;
    buckets[0].push(start);
    let left = 1;
    for (let d = 0; left > 0 && d < FAR - ring; d++) {
      const b = buckets[d % ring];
      left -= b.length;
      for (const i of b) {
        if (cost[i] !== d) continue;
        for (const { dc, dr, o, w } of steps) {
          const j = i + o;
          if (!this.free[j]) continue;
          const c = d + Math.round(w * this.cost[i]);
          if (cost[j] <= c) continue;
          if (dc && dr && (!this.free[i + dc] || !this.free[i + dr * this.cols])) continue;
          cost[j] = c;
          buckets[c % ring].push(j);
          left++;
        }
      }
      b.length = 0;
    }
    return cost;
  }

  /** Walk downhill through a field. Null if there's no way, undefined if a shut door is in it or it ends too early. */
  private descend(start: number, field: Uint16Array, done: (i: number) => boolean, blocked?: Set<number>): Vec[] | null | undefined {
    if (field[start] === FAR) return null;
    const out: Vec[] = [];
    for (let i = start; ; ) {
      if (blocked?.has(i)) return undefined;
      out.push(this.center(i));
      if (done(i)) return out;
      let next = i;
      let best = Infinity;
      const c = i % this.cols;
      for (const [dc, dr, w] of DIRS) {
        const j = i + dr * this.cols + dc;
        if (c + dc < 0 || c + dc >= this.cols || !this.free[j] || field[j] >= field[i]) continue;
        if (dc && dr && (!this.free[i + dc] || !this.free[i + dr * this.cols])) continue;
        const v = field[j] + w * CELL * this.cost[j];
        if (v < best) [best, next] = [v, j];
      }
      if (next === i) return undefined;
      i = next;
    }
  }

  /**
   * Where to stand to use a station: on its own side of the wall. (The server
   * only checks the distance, so the next room can be in range as well.)
   */
  stand(st: StationDef, range: number): Stand {
    let s = this.stands.get(st.id);
    if (s) return s;
    let best = -1;
    let bestD = range - CELL / 2;
    const R = Math.ceil((range + Math.max(st.area?.w ?? 0, st.area?.h ?? 0)) / CELL);
    const c0 = Math.floor(st.x / CELL);
    const r0 = Math.floor(st.y / CELL);
    for (let r = Math.max(0, r0 - R); r <= Math.min(this.rows - 1, r0 + R); r++) {
      for (let c = Math.max(0, c0 - R); c <= Math.min(this.cols - 1, c0 + R); c++) {
        const i = r * this.cols + c;
        if (!this.free[i]) continue;
        const p = this.center(i);
        const d = stationDistance(st, p.x, p.y);
        if (d < bestD && this.map.roomAt(p.x, p.y) === st.room) [best, bestD] = [i, d];
      }
    }
    s = best >= 0 ? { ...this.center(best), room: st.room } : { x: st.x, y: st.y, room: null };
    this.stands.set(st.id, s);
    return s;
  }
  private stands = new Map<string, Stand>();

  /** Distance to a station, or Infinity from behind a wall. */
  reach(st: StationDef, x: number, y: number, range: number): number {
    const { room } = this.stand(st, range);
    const at = room && this.map.roomAt(x, y);
    return at && at !== room ? Infinity : stationDistance(st, x, y);
  }

  /** The middle of a room, where patrols head. */
  middle(room: RoomDef): Vec {
    const c = roomLabel(room);
    return this.center(this.nearestFree(c.x, c.y, undefined, 40));
  }

  /**
   * Work out the distances to one more place bots walk to, at most one per
   * tick, so they're ready before anyone sets off instead of all being needed
   * at once.
   */
  warmUp(tick: number, range: number): void {
    if (tick === this.warmedAt) return;
    this.warmedAt = tick;
    this.cold ??= [
      ...this.map.def.stations.map((st) => () => this.warm(`st:${st.id}`, this.stand(st, range))),
      ...(this.map.def.button ? [() => this.warm('button', this.map.def.button!)] : []),
      ...this.map.def.vents.map((v) => () => this.warm(`vent:${v.id}`, v)),
      ...this.map.def.rooms.filter((r) => !r.outdoor).map((r) => () => this.warm(`mid:${r.id}`, this.middle(r))),
    ];
    this.cold.shift()?.();
  }
  private warm(key: string, at: Vec): void {
    this.field(key, at.x, at.y);
  }
  private cold: (() => void)[] | null = null;
  private warmedAt = -1;

  /** About how far someone at (x, y) has to walk to a fixed point. `key` names the point. */
  walkDist(x: number, y: number, key: string, px: number, py: number): number {
    const f = this.field(key, px, py);
    const d = f[this.cellOf(x, y)];
    if (d < FAR) return d;
    const i = this.nearestFree(x, y);
    return i >= 0 ? f[i] : FAR;
  }
}

const navs = new WeakMap<CompiledMap, Nav>();

export function navFor(map: CompiledMap): Nav {
  let n = navs.get(map);
  if (!n) navs.set(map, (n = new Nav(map)));
  return n;
}
