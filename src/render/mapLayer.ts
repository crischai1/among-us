import type { CompiledMap } from '../../shared/map';
import { CELL } from '../../shared/map/compile';
import type { Rect } from '../../shared/geom';
import type { FloorKind, Poly } from '../../shared/map/types';

/**
 * Every floor's grid is anchored to world coordinates and uses GRID (or an even
 * fraction of it), so tile lines continue straight across doorways between
 * rooms and halls.
 */
const GRID = 40;
const FLOOR: Record<FloorKind, { fill: string; line: string; step: number; drifts?: boolean }> = {
  metal: { fill: '#7c8692', line: '#6d7682', step: GRID },
  tile: { fill: '#9aa6b3', line: '#8793a0', step: GRID },
  dark: { fill: '#4f5867', line: '#454d5b', step: GRID },
  white: { fill: '#c2ccd6', line: '#aeb9c4', step: GRID },
  grate: { fill: '#626b78', line: '#535b67', step: GRID / 2 },
  carpet: { fill: '#546583', line: '#4b5b77', step: GRID },
  // MIRA HQ
  mira: { fill: '#b7c1ce', line: '#a6b1bf', step: GRID },
  pad: { fill: '#5e6674', line: '#515866', step: GRID * 2 },
  decon: { fill: '#dce5ee', line: '#c1cfdc', step: GRID / 2 },
  greenhouse: { fill: '#86b08c', line: '#739d7a', step: GRID },
  balcony: { fill: '#98a3b1', line: '#87929f', step: GRID / 2 },
  // Polus
  snow: { fill: '#e3eaf3', line: '#dfe7f1', step: GRID * 2, drifts: true },
};
/** Hall floors are a touch lighter than the matching room floor. */
const HALL_TINT: Partial<Record<FloorKind, { fill: string; line: string }>> = {
  metal: { fill: '#838d99', line: '#747e8a' },
};

/** First grid line strictly inside (lo, ...) on the world-aligned grid. */
const firstLine = (lo: number, step: number) => Math.floor(lo / step) * step + step;
const WALL_FACE = '#5a6981';
const WALL_TOP = '#2a3342';
const INK = '#11151c';
/** Height of the front face drawn above walls that have floor below them. */
const FACE = 50;
/** Thickness of the wall seen from above, all the way around the floor. */
const SIDE = 12;
/** Dark line around the outside of the walls. */
const RIM = 3;
/** Gaps between rooms up to this many cells are solid wall, not a sliver of outside. */
const SOLID = 3;

interface Floor {
  fill: string;
  line: string;
  path: Path2D;
  lines: Path2D;
  /** Lit edge beside each grid line, and a scatter of slightly darker and lighter plates. */
  bevel: Path2D;
  dark: Path2D;
  light: Path2D;
}

interface MapCache {
  floors: Floor[];
  /** Wall tops, and the same grown by the rim. */
  walls: Path2D;
  rim: Path2D;
  faces: Path2D;
  /** Lit upper edge, seams and skirting of the wall faces. */
  faceTop: Path2D;
  seams: Path2D;
  skirting: Path2D;
  stripes: Path2D;
  /** Soft shade on the floor at the foot of the walls: along faces, and along every edge. */
  footShade: Path2D[];
  edges: Path2D;
  /** Everything outside the floor. */
  outside: Path2D;
  /** Per column of cells: rows where a full-height wall face stands on the floor below. */
  faceRows: Map<number, Set<number>>;
}

const caches = new WeakMap<CompiledMap, MapCache>();

function polyPath(path: Path2D, p: Poly): void {
  p.forEach((v, i) => (i ? path.lineTo(v.x, v.y) : path.moveTo(v.x, v.y)));
  path.closePath();
}

function gridLines(lines: Path2D, r: Rect, step: number): void {
  for (let x = firstLine(r.x, step); x < r.x + r.w; x += step) {
    lines.moveTo(x, r.y);
    lines.lineTo(x, r.y + r.h);
  }
  for (let y = firstLine(r.y, step); y < r.y + r.h; y += step) {
    lines.moveTo(r.x, y);
    lines.lineTo(r.x + r.w, y);
  }
}

/** Same plate, same shade every time. */
const hash = (x: number, y: number) => {
  const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return h - Math.floor(h);
};

/** Pick out a few plates so large floors don't look printed. */
function plates(dark: Path2D, light: Path2D, r: Rect, style: { step: number; drifts?: boolean }): void {
  if (style.drifts) {
    // Open snow: soft wind-blown drifts instead of tiles.
    for (let gx = Math.floor(r.x / 130); gx * 130 < r.x + r.w; gx++) {
      for (let gy = Math.floor(r.y / 90); gy * 90 < r.y + r.h; gy++) {
        const h = hash(gx, gy);
        if (h > 0.5) continue;
        const x = (gx + hash(gy, gx)) * 130;
        const y = (gy + hash(gx + 9, gy)) * 90;
        const rx = 26 + h * 70;
        for (const [path, dy] of [[dark, 4], [light, 0]] as const) {
          path.moveTo(x + rx, y + dy);
          path.ellipse(x, y + dy, rx, rx * 0.26, 0, 0, Math.PI * 2);
        }
      }
    }
    return;
  }
  const { step } = style;
  const size = Math.max(step, GRID);
  for (let gx = Math.floor(r.x / size); gx * size < r.x + r.w; gx++) {
    for (let gy = Math.floor(r.y / size); gy * size < r.y + r.h; gy++) {
      const h = hash(gx, gy);
      if (h > 0.24) continue;
      const x0 = Math.max(r.x, gx * size);
      const y0 = Math.max(r.y, gy * size);
      const x1 = Math.min(r.x + r.w, (gx + 1) * size);
      const y1 = Math.min(r.y + r.h, (gy + 1) * size);
      if (x1 > x0 && y1 > y0) (h < 0.13 ? dark : light).rect(x0, y0, x1 - x0, y1 - y0);
    }
  }
}

function bounds(p: Poly): Rect {
  const xs = p.map((v) => v.x);
  const ys = p.map((v) => v.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function build(map: CompiledMap): MapCache {
  const { def } = map;
  const floors: Floor[] = [];
  const addFloor = (rects: Rect[], polys: Poly[], style: { fill: string; line: string; step: number; drifts?: boolean }) => {
    if (rects.length) {
      const path = new Path2D();
      const lines = new Path2D();
      const [bevel, dark, light] = [new Path2D(), new Path2D(), new Path2D()];
      for (const r of rects) {
        path.rect(r.x, r.y, r.w, r.h);
        gridLines(lines, r, style.step);
        plates(dark, light, r, style);
      }
      bevel.addPath(lines, new DOMMatrix([1, 0, 0, 1, 1.4, 1.4]));
      floors.push({ fill: style.fill, line: style.line, path, lines, bevel, dark, light });
    }
    if (polys.length) {
      const path = new Path2D();
      const lines = new Path2D();
      const [bevel, dark, light] = [new Path2D(), new Path2D(), new Path2D()];
      for (const p of polys) {
        polyPath(path, p);
        gridLines(lines, bounds(p), style.step);
        plates(dark, light, bounds(p), style);
      }
      bevel.addPath(lines, new DOMMatrix([1, 0, 0, 1, 1.4, 1.4]));
      floors.push({ fill: style.fill, line: style.line, path, lines, bevel, dark, light });
    }
  };
  const hall = def.theme.hall;
  addFloor(def.halls, def.hallPolys ?? [], { ...FLOOR[hall], ...HALL_TINT[hall] });
  for (const room of def.rooms) addFloor(room.rects, room.polys ?? [], FLOOR[room.floor]);

  const { cols, rows, walkable, polyCells } = map;
  const walk = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && walkable[r * cols + c] === 1;
  const walls = new Path2D();
  const rim = new Path2D();
  const faces = new Path2D();
  const faceTop = new Path2D();
  const seams = new Path2D();
  const skirting = new Path2D();
  const stripes = new Path2D();
  const footShade = [new Path2D(), new Path2D(), new Path2D()];
  const faceRows = new Map<number, Set<number>>();

  // The wall top is every solid shape (floors and faces) grown outwards, then
  // cut to the outside of the floor: corners and joints always close.
  const grow = (x: number, y: number, w: number, h: number) => {
    walls.rect(x - SIDE, y - SIDE, w + SIDE * 2, h + SIDE * 2);
    rim.rect(x - SIDE - RIM, y - SIDE - RIM, w + (SIDE + RIM) * 2, h + (SIDE + RIM) * 2);
  };
  /** A quad wound the same way as Path2D.rect, so overlaps never cancel out. */
  const quad = (path: Path2D, pts: number[]) => {
    let area = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const j = (i + 2) % pts.length;
      area += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
    }
    const idx = Array.from({ length: pts.length / 2 }, (_, i) => i * 2);
    if (area < 0) idx.reverse();
    idx.forEach((i, k) => (k ? path.lineTo(pts[i], pts[i + 1]) : path.moveTo(pts[i], pts[i + 1])));
    path.closePath();
  };
  const disc = (path: Path2D, x: number, y: number, r: number) => {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
  };

  const rects = [...def.halls, ...def.rooms.flatMap((r) => r.rects)];
  for (const r of rects) grow(r.x, r.y, r.w, r.h);

  // Faces stand on top walls, in runs of equal height so no seams show between cells.
  const depthAbove = (c: number, r: number): number => {
    let n = 0;
    while (n < 7 && !walk(c, r - 1 - n)) n++;
    // A diagonal piece above: run up to it and let the clip find the exact edge.
    if (n < 7 && polyCells[(r - 1 - n) * cols + c]) return 7;
    return n;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; ) {
      const stands = (cc: number) => cc < cols && walk(cc, r) && !polyCells[r * cols + cc] && !walk(cc, r - 1);
      if (!stands(c)) {
        c++;
        continue;
      }
      const depth = depthAbove(c, r);
      let end = c + 1;
      while (stands(end) && depthAbove(end, r) === depth) end++;
      const x = c * CELL;
      const y = r * CELL;
      const w = (end - c) * CELL;
      const room = depth * CELL;
      // Between two rooms the wall's top takes its share of a thin gap.
      const h = depth >= 7 ? FACE : Math.min(FACE, room - Math.min(SIDE, room * 0.4));
      faces.rect(x, y - h, w, h);
      if (h >= 24) {
        faceTop.rect(x, y - h, w, 4);
        skirting.rect(x, y - 7, w, 7);
        stripes.rect(x, y - h * 0.55, w, 5);
        for (let sx = firstLine(x, GRID * 2); sx < x + w; sx += GRID * 2) seams.rect(sx - 0.75, y - h + 4, 1.5, h - 11);
      }
      if (h >= 40) {
        for (let cc = c; cc < end; cc++) {
          let set = faceRows.get(cc);
          if (!set) faceRows.set(cc, (set = new Set()));
          set.add(r);
        }
      }
      grow(x, y - h, w, h);
      footShade[0].rect(x, y, w, 7);
      footShade[1].rect(x, y, w, 16);
      c = end;
    }
  }
  // Slivers between neighbouring rooms are solid.
  for (let r = 0; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      if (walk(c, r) || !walk(c - 1, r)) continue;
      let n = 1;
      while (n <= SOLID && !walk(c + n, r)) n++;
      if (n <= SOLID) {
        for (const path of [walls, rim]) path.rect(c * CELL - 1, r * CELL - SIDE, n * CELL + 2, CELL + SIDE * 2);
      }
    }
  }
  // Polygon walls: a face above walls with floor below them, a band elsewhere.
  const vertex = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
  const diagonal = new Set<string>();
  for (const w of map.walls) {
    if (Math.abs(w.nx) > 1e-6 && Math.abs(w.ny) > 1e-6) diagonal.add(vertex(w.x1, w.y1)).add(vertex(w.x2, w.y2));
  }
  for (const w of map.walls) {
    const { x1, y1, x2, y2, nx, ny } = w;
    quad(footShade[2], [x1, y1, x2, y2, x2 + nx * 5, y2 + ny * 5, x1 + nx * 5, y1 + ny * 5]);
    if (!w.poly) continue;
    const up = ny > 0.2 ? FACE : 0;
    for (const [path, d] of [[walls, SIDE], [rim, SIDE + RIM]] as const) {
      quad(path, [x1, y1 - up, x2, y2 - up, x2 - nx * d, y2 - up - ny * d, x1 - nx * d, y1 - up - ny * d]);
      // Close the ends: square where two straight walls meet, round where a diagonal does.
      for (const [ex, ey] of [[x1, y1], [x2, y2]]) {
        if (!diagonal.has(vertex(ex, ey))) path.rect(ex - d, ey - up - d, d * 2, up + d * 2);
        else {
          disc(path, ex, ey - up, d);
          if (up) path.rect(ex - d, ey - up, d * 2, up);
        }
      }
      if (up) quad(path, [x1, y1, x2, y2, x2, y2 - up, x1, y1 - up]);
    }
    if (!up) continue;
    const strip = (path: Path2D, from: number, h: number) => quad(path, [x1, y1 - from, x2, y2 - from, x2, y2 - from + h, x1, y1 - from + h]);
    strip(faces, FACE, FACE);
    strip(faceTop, FACE, 4);
    strip(skirting, 7, 7);
    strip(stripes, FACE * 0.55, 5);
    strip(footShade[0], 0, 7);
    strip(footShade[1], 0, 16);
  }
  const edges = new Path2D();
  for (const w of map.walls) {
    if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) < 0.5) continue;
    edges.moveTo(w.x1, w.y1);
    edges.lineTo(w.x2, w.y2);
  }

  // Walls are drawn into the space between floors, so clip them to the outside.
  const outside = new Path2D();
  outside.rect(-1000, -1000, def.size.w + 2000, def.size.h + 2000);
  for (const r of rects) outside.rect(r.x, r.y, r.w, r.h);
  for (const p of def.hallPolys ?? []) polyPath(outside, p);
  for (const room of def.rooms) for (const p of room.polys ?? []) polyPath(outside, p);
  return { floors, walls, rim, faces, faceTop, seams, skirting, stripes, footShade, edges, outside, faceRows };
}

function cache(map: CompiledMap): MapCache {
  let c = caches.get(map);
  if (!c) {
    c = build(map);
    caches.set(map, c);
  }
  return c;
}

/** Floors, drawn under everything. Caller sets the world transform. */
export function drawFloors(ctx: CanvasRenderingContext2D, map: CompiledMap): void {
  const c = cache(map);
  for (const f of c.floors) {
    ctx.save();
    ctx.fillStyle = f.fill;
    ctx.fill(f.path);
    ctx.clip(f.path);
    ctx.fillStyle = 'rgba(18,26,44,0.045)';
    ctx.fill(f.dark);
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    ctx.fill(f.light);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.stroke(f.bevel);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = f.line;
    ctx.stroke(f.lines);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(14,20,36,0.10)';
  for (const p of c.footShade) ctx.fill(p);
}

/** Walls with a front face on top walls, drawn above the fog so the ship stays readable. */
export function drawWalls(ctx: CanvasRenderingContext2D, map: CompiledMap): void {
  const c = cache(map);
  const th = map.def.theme;
  const top = th.wallTop ?? WALL_TOP;
  ctx.save();
  ctx.clip(c.outside, 'evenodd');
  ctx.fillStyle = INK;
  ctx.fill(c.rim);
  ctx.fillStyle = top;
  ctx.fill(c.walls);
  // An ink line where the top of the wall meets its face.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.stroke(c.faces);
  ctx.fillStyle = th.wallFace ?? WALL_FACE;
  ctx.fill(c.faces);
  ctx.fillStyle = 'rgba(12,18,34,0.16)';
  ctx.fill(c.seams);
  ctx.fillStyle = 'rgba(12,18,34,0.28)';
  ctx.fill(c.skirting);
  if (th.stripe) {
    ctx.fillStyle = th.stripe;
    ctx.fill(c.stripes);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fill(c.faceTop);
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke(c.edges);
  ctx.lineCap = 'butt';
}

/** Limit drawing to the walls: their tops and faces, never the floor. */
export function clipToWalls(ctx: CanvasRenderingContext2D, map: CompiledMap): void {
  const c = cache(map);
  ctx.clip(c.outside, 'evenodd');
  ctx.clip(c.rim);
}

/** The y of the wall face a console at (x, y) can hang on, if a full-height one spans its width just above. */
export function wallFaceAbove(map: CompiledMap, x: number, y: number, halfWidth: number): number | null {
  const { faceRows } = cache(map);
  const c0 = Math.floor((x - halfWidth) / CELL);
  const c1 = Math.floor((x + halfWidth - 0.01) / CELL);
  for (let r = Math.floor(y / CELL); r >= 0 && y - r * CELL <= 45; r--) {
    let all = true;
    for (let c = c0; c <= c1 && all; c++) all = faceRows.get(c)?.has(r) ?? false;
    if (all) return r * CELL;
  }
  return null;
}
