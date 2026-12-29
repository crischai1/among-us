import { PLAYER_RADIUS } from '../../../shared/constants';
import { segsIntersect, type Vec } from '../../../shared/geom';
import { Mover, type Terrain, type Walker } from '../mover';
import { LINE_CLEAR, navFor, type Goal } from '../nav';

/** How far off the middle of a hallway someone may like to walk. */
const LANE = 20;

/**
 * Walks like the plain mover, but not on rails: everyone keeps to their own
 * side of a hallway, nobody shoves against a door that's shut, and tight
 * corners don't make them wobble on the spot.
 */
export class SmartMover extends Mover {
  private readonly side: number;
  private lane = 0;

  constructor(rng: () => number) {
    super(rng);
    this.side = rng() * 2 - 1;
  }

  override step(g: Terrain, p: Walker, goal: Goal, now: number): [number, number] | null {
    // Mostly the same side every time, but not the exact same line.
    if (this.goal?.key !== goal.key) this.lane = LANE * Math.max(-1, Math.min(1, this.side + (this.rng() - 0.5) * 0.8));
    return super.step(g, p, goal, now);
  }

  protected override pursuit(g: Terrain, p: Walker): Vec {
    const tgt = super.pursuit(g, p);
    const path = this.path!;
    const last = path.length - 1;
    if (tgt === path[Math.min(last, this.seg + 1)] && tgt !== path[last]) {
      // Going cell by cell round something tight: a corner we're standing on is behind us.
      while (this.seg + 2 <= last && Math.hypot(path[this.seg + 1].x - p.x, path[this.seg + 1].y - p.y) < 8) this.seg++;
      return path[this.seg + 1];
    }
    const d = Math.hypot(tgt.x - p.x, tgt.y - p.y);
    if (d < 60) return tgt;
    // Shift the whole line over to our side, if there's room.
    const on = this.nearest(p);
    const len = Math.hypot(tgt.x - on.x, tgt.y - on.y) || 1;
    const [ux, uy] = [(tgt.x - on.x) / len, (tgt.y - on.y) / len];
    const nav = navFor(g.map);
    const beside = (ahead: number): Vec | null => {
      const to = { x: on.x + ux * ahead - uy * this.lane, y: on.y + uy * ahead + ux * this.lane };
      return nav.clearLine(p.x, p.y, to.x, to.y, this.blocked, LINE_CLEAR) ? to : null;
    };
    const off = ux * (p.y - on.y) - uy * (p.x - on.x);
    return (len > 90 && Math.abs(this.lane - off) > 14 ? beside(26) : null) ?? beside(len) ?? tgt;
  }

  /** The closest point of the path segment we're on. */
  private nearest(p: Walker): Vec {
    const [a, b] = [this.path![this.seg], this.path![this.seg + 1]];
    const [vx, vy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
    return { x: a.x + vx * t, y: a.y + vy * t };
  }

  protected override atShutDoor(g: Terrain, p: Walker, inp: [number, number]): boolean {
    if (super.atShutDoor(g, p, inp)) return true;
    const [dx, dy] = inp;
    const len = Math.hypot(dx, dy);
    if (!len) return false;
    // It shut right in front of us.
    const reach = PLAYER_RADIUS + 8;
    const ahead = { x: p.x + (dx / len) * reach, y: p.y + (dy / len) * reach };
    return g.doorSegs.some((seg) => segsIntersect(p.x, p.y, ahead.x, ahead.y, seg));
  }
}
