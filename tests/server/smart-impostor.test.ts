import { describe, expect, it } from 'vitest';
import { BotBrain } from '../../server/bots/BotBrain';
import type { Act } from '../../server/bots/impostor';
import { navFor } from '../../server/bots/nav';
import { SmartMemory } from '../../server/bots/smart/memory';
import { atLevel } from '../../server/bots/smart/SmartBrain';
import { cover, truth, type Placed } from '../../server/bots/smart/story';
import { BotWorld } from '../../server/bots/world';
import { Game } from '../../server/game/Game';
import type { SPlayer } from '../../server/game/types';
import { REVEAL_MS, TICK_MS } from '../../shared/constants';
import { dist } from '../../shared/geom';
import { getMap } from '../../shared/map';
import type { ClientMessage } from '../../shared/protocol';
import { makeRng } from '../../shared/rng';
import { TASK_DEFS } from '../../shared/rules/tasks';
import { DEFAULT_SETTINGS, type GameSettings } from '../../shared/settings';
import type { MeetingState, PrivState, PubState, Role, TaskType, TaskView } from '../../shared/types';

const skeld = getMap('skeld');
const nav = navFor(skeld);
const middle = (id: string) => nav.middle(skeld.rooms.get(id)!);

// ---- stories ----

const T = 2_000_000;

/** One player's memory of a round that ended at T, written by hand. */
function round(role: Role, ids = ['me', 'ann', 'bob', 'cat', 'mate']) {
  const w = new BotWorld('me', { ...DEFAULT_SETTINGS });
  const mem = new SmartMemory();
  const pub = { phase: 'meeting', players: ids.map((id, i) => ({ id, name: id, color: i, hat: 'none', dead: false, disconnected: false })), taskBar: 0.3, sabotage: null, doors: {}, meeting: null } as unknown as PubState;
  const priv = { role, team: role === 'impostor' ? ['me', 'mate'] : [], tasks: [] as TaskView[] } as unknown as PrivState;
  w.onMessage({ t: 'pub', state: pub });
  w.onMessage({ t: 'priv', state: priv });
  const at = (x: number, y: number) => w.onMessage({ t: 'snap', time: T, ack: 0, gen: 0, you: [x, y, 0], ents: [], bodies: [] } as never);
  at(0, 0);
  /** Someone stands in a room for a while (seconds before the meeting). */
  const stay = (id: string, room: string, from: number, to: number, off = 0) => {
    const c = middle(room);
    let t = mem.track.get(id);
    if (!t) mem.track.set(id, (t = []));
    for (let s = from; s >= to; s--) t.push({ at: T - s * 1000, x: c.x + off, y: c.y, room });
    if (id === 'me') at(c.x, c.y);
  };
  const seen = (id: string, room: string, ...secs: number[]) => {
    const c = middle(room);
    for (const s of secs) mem.seenBy.push({ id, at: T - s * 1000, x: c.x, y: c.y, room });
    mem.seenBy.sort((a, b) => a.at - b.at);
  };
  const meeting = (callerId: string, kind: MeetingState['kind'] = 'report') => (pub.meeting = { callerId, kind, bodyColor: 1 } as MeetingState);
  const task = (type: TaskType, room: string) => priv.tasks.push({ type, name: TASK_DEFS[type].name, stationId: skeld.def.stations.find((s) => s.kind === type && s.room === room)!.id, room } as TaskView);
  const lie = (killRooms: string[], bodyRoom: string | null, said: Placed[] = [], seed = 1, last: { name: string; room: string } | null = null) => cover(w, mem, last, T + 4000, killRooms, bodyRoom, said, makeRng(seed));
  return { w, mem, pub, priv, stay, seen, meeting, task, lie };
}
const SEEDS = Array.from({ length: 25 }, (_, i) => i + 1);

describe('what a crewmate says', () => {
  it('is where they were, what they did, who with and what they passed', () => {
    const r = round('crewmate');
    r.stay('me', 'medbay', 40, 25);
    r.stay('me', 'admin', 14, 0);
    r.stay('ann', 'admin', 12, 0, 40);
    r.stay('bob', 'cafeteria', 20, 18);
    expect(truth(r.w, r.mem, { name: 'Swipe Card', room: 'admin' }, T + 3000)).toEqual({
      room: 'admin', task: 'Swipe Card', with: 'ann', before: 'medbay', saw: { who: 'bob', room: 'cafeteria' },
    });
  });
  it("doesn't call a passer-by company, or name a task from another room", () => {
    const r = round('crewmate');
    r.stay('me', 'admin', 14, 0);
    r.stay('ann', 'admin', 10, 9, 40);
    const a = truth(r.w, r.mem, { name: 'Submit Scan', room: 'medbay' }, T);
    expect(a).toMatchObject({ room: 'admin', task: null, with: null, before: null, saw: { who: 'ann', room: 'admin' } });
  });
  it('leaves out the dead', () => {
    const r = round('crewmate');
    r.stay('me', 'admin', 14, 0);
    r.stay('ann', 'admin', 12, 0, 40);
    r.mem.dead.add('ann');
    expect(truth(r.w, r.mem, null, T)).toMatchObject({ with: null, saw: null });
  });
});

describe('what an impostor says', () => {
  it('is the plain truth when they ended up somewhere harmless', () => {
    const r = round('impostor');
    r.stay('me', 'electrical', 40, 34);
    r.stay('me', 'admin', 14, 0);
    r.stay('ann', 'admin', 12, 0, 40);
    r.seen('ann', 'admin', 12, 10, 8, 6, 4, 2, 0);
    for (const s of SEEDS) {
      const a = r.lie(['electrical'], 'electrical', [], s);
      expect(a).toMatchObject({ room: 'admin', with: 'ann' });
      expect(a.before).not.toBe('electrical');
    }
  });
  it('never puts them where they killed or where the body was', () => {
    const r = round('impostor');
    r.stay('me', 'admin', 40, 20);
    r.stay('me', 'electrical', 8, 0);
    for (const s of SEEDS) {
      const a = r.lie(['electrical', 'storage'], 'lowerEngine', [], s);
      for (const bad of ['electrical', 'storage', 'lowerEngine']) expect([a.room, a.before, a.saw?.room]).not.toContain(bad);
    }
  });
  it('fits what someone saw who watched them leave the kill room', () => {
    const r = round('impostor');
    r.stay('me', 'navigation', 70, 60);
    r.stay('me', 'electrical', 20, 7);
    r.stay('me', 'storage', 3, 0);
    r.stay('bob', 'electrical', 8, 7, 60);
    r.seen('bob', 'electrical', 8, 7);
    for (const s of SEEDS) {
      const a = r.lie(['electrical'], 'electrical', [], s);
      // Right next door, not at the other end of the ship.
      expect(a.room).toBe('storage');
      expect(a.with).toBeNull();
    }
  });
  it('stays close by when they were seen in the kill room itself at the very end', () => {
    const r = round('impostor');
    r.stay('me', 'electrical', 20, 0);
    r.stay('bob', 'electrical', 2, 0, 60);
    r.seen('bob', 'electrical', 2, 1, 0);
    const c = middle('electrical');
    const far = (id: string) => r.w.walk(c.x, c.y, `mid:${id}`, middle(id).x, middle(id).y);
    const near = skeld.def.rooms.map((x) => x.id).filter((id) => id !== 'electrical').sort((a, b) => far(a) - far(b)).slice(0, 4);
    for (const s of SEEDS) expect(near).toContain(r.lie(['electrical'], 'electrical', [], s).room);
  });
  it("don't count on people who can't talk any more, or on a partner's word", () => {
    const r = round('impostor');
    r.stay('me', 'admin', 14, 0);
    for (const id of ['ann', 'mate']) {
      r.stay(id, 'admin', 12, 0, 40);
      r.seen(id, 'admin', 12, 10, 8, 6, 4, 2, 0);
    }
    r.mem.dead.add('ann');
    for (const s of SEEDS) expect(r.lie(['electrical'], 'electrical', [], s)).toMatchObject({ room: 'admin', with: null });
  });
  it("don't claim a room somebody says they had to themselves", () => {
    const r = round('impostor');
    r.stay('me', 'admin', 40, 25);
    r.stay('me', 'medbay', 20, 12);
    r.stay('me', 'electrical', 5, 0);
    const before = new Set(SEEDS.map((s) => r.lie(['electrical'], 'electrical', [], s).room));
    expect(before).toEqual(new Set(['medbay']));
    for (const s of SEEDS) expect(r.lie(['electrical'], 'electrical', [{ by: 'cat', who: 'cat', room: 'medbay' }], s).room).not.toBe('medbay');
  });
  it('go along with where someone says they saw them', () => {
    const r = round('impostor');
    r.stay('me', 'admin', 40, 25);
    r.stay('me', 'medbay', 20, 12);
    r.stay('me', 'electrical', 5, 0);
    for (const s of SEEDS) expect(r.lie(['electrical'], 'electrical', [{ by: 'cat', who: 'me', room: 'admin' }], s).room).toBe('admin');
  });
  it('own up to the room when they called it in themselves', () => {
    const r = round('impostor');
    r.stay('me', 'medbay', 40, 25);
    r.stay('me', 'electrical', 12, 0);
    r.meeting('me');
    // Whether or not we're told again where that was.
    for (const body of ['electrical', null]) expect(r.lie(['electrical'], body)).toMatchObject({ room: 'electrical', task: null, before: 'medbay' });
  });
  it('name a task that exists there, their own if they have one, and never one people could check', () => {
    const r = round('impostor');
    r.task('divert', 'electrical');
    r.stay('me', 'electrical', 30, 0);
    for (const s of SEEDS) expect(r.lie(['admin'], 'admin', [], s).task).toBe('Divert Power');
    const m = round('impostor');
    m.stay('me', 'medbay', 30, 0);
    for (const s of SEEDS) {
      const { room, task } = m.lie(['admin'], 'admin', [], s);
      expect(room).toBe('medbay');
      expect(task).not.toBe('Submit Scan');
      const there = m.w.taskSpots.filter((x) => x.st.room === 'medbay').map((x) => TASK_DEFS[x.st.kind as TaskType].name);
      if (task) expect(there).toContain(task);
    }
  });
  it('is the same every time for the same dice', () => {
    const r = round('impostor');
    r.stay('me', 'admin', 40, 25);
    r.stay('me', 'electrical', 5, 0);
    for (const s of SEEDS) expect(r.lie(['electrical'], 'electrical', [], s)).toEqual(r.lie(['electrical'], 'electrical', [], s));
  });
});

// ---- play ----

/** A game where the listed players are smart bots and the test holds the rest in place. */
function setup(roles: Record<string, Role>, bots: string[], settings: Partial<GameSettings> = {}, n = 8, seed = 5) {
  const full: GameSettings = { ...DEFAULT_SETTINGS, impostors: 1, botLevel: 'smart', ...settings };
  const sent: { id: string; msg: ClientMessage; now: number }[] = [];
  const brains = new Map(bots.map((id, i) => [id, atLevel(new BotBrain(seed + i), 'smart')]));
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, color: i }));
  const g: Game = new Game({ players, settings: full, seed: 7, now: 1_000_000, forcedRoles: roles }, (id, msg) => brains.get(id)?.onMessage(msg, g?.now ?? 0));
  for (const [id, b] of brains) b.begin(id, full, n);
  let now = 1_000_000;
  const pins = new Map<string, { x: number; y: number }>();
  g.beforeTick = () => {
    for (const [id, at] of pins) Object.assign(g.byId.get(id)!, at);
    for (const [id, b] of brains) {
      b.tick(g.now, (msg) => {
        sent.push({ id, msg, now: g.now });
        g.handle(id, msg, g.now);
      });
    }
  };
  const run = (ms: number, until: () => boolean = () => false) => {
    const end = now + ms;
    while (now < end && !until()) {
      now += TICK_MS;
      g.update(now);
    }
  };
  const p = (id: string): SPlayer => g.byId.get(id)!;
  return { g, run, sent, pins, p, brains };
}
const near = (id: string, dx: number, dy = 0) => {
  const c = middle(id);
  return nav.center(nav.nearestFree(c.x + dx, c.y + dy, undefined, 30));
};

describe('smart impostors', () => {
  it('kill someone they catch alone', () => {
    const h = setup({ p0: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p1', near('storage', 0));
    h.pins.set('p0', near('storage', -60));
    h.run(60_000, () => !h.p('p1').alive);
    expect(h.p('p1').alive).toBe(false);
  });

  it('hold back in front of a crowd', () => {
    let killed = 0;
    for (let i = 0; i < 6; i++) {
      const h = setup({ p0: 'impostor' }, ['p0'], {}, 8, 20 + i);
      h.run(REVEAL_MS + 200);
      h.g.sabotageReadyAt = Infinity; // in the dark, nobody would be watching
      for (const id of ['p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
      h.pins.set('p0', near('cafeteria', -60, 60));
      h.pins.set('p1', near('cafeteria', 0, 60));
      h.pins.set('p2', near('cafeteria', 60, 100));
      h.pins.set('p3', near('cafeteria', 20, 120));
      h.run(45_000, () => !h.p('p1').alive);
      if (!h.p('p1').alive) killed++;
    }
    expect(killed).toBe(0);
  });

  it('strike together when it is two against two', () => {
    let both = 0;
    for (let i = 0; i < 6; i++) {
      const h = setup({ p0: 'impostor', p1: 'impostor' }, ['p0', 'p1'], { impostors: 2 }, 8, 40 + i * 10);
      h.run(REVEAL_MS + 200);
      h.g.sabotageReadyAt = Infinity;
      for (const id of ['p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
      h.pins.set('p0', near('storage', -100));
      h.pins.set('p2', near('storage', -50));
      h.pins.set('p3', near('storage', 50));
      h.pins.set('p1', near('storage', 100));
      let first = 0;
      h.run(60_000, () => {
        const dead = ['p2', 'p3'].filter((id) => !h.p(id).alive).length;
        if (dead && !first) first = h.g.now;
        return dead === 2 || h.g.phase !== 'playing';
      });
      if (!h.p('p2').alive && !h.p('p3').alive && h.g.now - first < 6000) both++;
    }
    expect(both).toBeGreaterThanOrEqual(4);
  });

  it("don't twitch when a chance comes and goes with every step", () => {
    const h = setup({ p0: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p1', near('storage', 0));
    h.pins.set('p0', near('storage', -60));
    h.p('p0').killReadyAt = 0;
    h.g.markPriv('p0');
    h.g.sabotageReadyAt = Infinity;
    const imp = (h.brains.get('p0') as unknown as { impostor: { readyAt: number; strike: object | null; exposure: () => number; chance: () => boolean } }).impostor;
    imp.readyAt = 0;
    let flip = 0;
    imp.exposure = () => (flip ? 0 : 3);
    imp.chance = () => false;
    let starts = 0;
    let was: object | null = null;
    h.run(6000, () => {
      flip ^= 1;
      if (imp.strike && !was) starts++;
      was = imp.strike;
      return false;
    });
    expect(starts).toBeGreaterThan(0);
    expect(starts).toBeLessThanOrEqual(7);
  });

  it("don't hang around the body", () => {
    for (let i = 0; i < 6; i++) {
      const h = setup({ p0: 'impostor' }, ['p0'], {}, 8, 60 + i);
      h.run(REVEAL_MS + 200);
      for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
      h.pins.set('p1', near('storage', 0));
      h.pins.set('p0', near('storage', -60));
      h.run(60_000, () => !h.p('p1').alive);
      h.pins.delete('p0');
      const body = h.g.bodies[0];
      h.run(8000, () => h.g.phase !== 'playing');
      if (h.g.phase === 'playing' && !h.p('p0').venting) expect(dist(h.p('p0').x, h.p('p0').y, body.x, body.y)).toBeGreaterThan(300);
    }
  });

  it("don't walk off from a one-step panel in plain sight until the task bar moves", () => {
    const h = setup({ p0: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    const b = h.brains.get('p0')!;
    const st = b.w!.taskSpots.find((s) => s.whole && s.st.room === 'admin')!.st;
    const at = nav.stand(st, 40);
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p1', near('admin', 0));
    h.p('p0').killReadyAt = Infinity;
    h.g.markPriv('p0');
    h.g.sabotageReadyAt = Infinity;
    Object.assign(h.p('p0'), { x: at.x, y: at.y });
    h.run(100);
    const imp = (b as unknown as { impostor: { act: Act | null } }).impostor;
    imp.act = { stationId: st.id, until: h.g.now + 1000, range: 60 };
    h.run(6000);
    expect(imp.act?.stationId).toBe(st.id);
    // Somebody finishes a task elsewhere.
    const t = h.p('p2').tasks.find((x) => !x.done)!;
    Object.assign(t, { done: true, step: t.stations.length - 1 });
    h.g.markPub();
    h.run(600);
    expect(imp.act?.stationId).not.toBe(st.id);
  });

  it('buy time with sabotage when the crew is nearly done', () => {
    const h = setup({ p0: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) h.pins.set(id, near('navigation', 0));
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) for (const t of h.p(id).tasks) t.done = true;
    h.g.markPub();
    h.run(25_000, () => !!h.g.sabotage);
    expect(h.g.sabotage).not.toBeNull();
  });
});
