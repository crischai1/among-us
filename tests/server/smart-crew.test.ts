import { describe, expect, it } from 'vitest';
import type { Casebook } from '../../server/bots/smart/casebook';
import { SmartMover } from '../../server/bots/smart/crew-mover';
import { nextTask } from '../../server/bots/smart/crew-route';
import { pointGoal } from '../../server/bots/nav';
import { DIAGNOSTICS_MS } from '../../shared/rules/tasks';
import { REVEAL_MS, TICK_MS } from '../../shared/constants';
import { dist } from '../../shared/geom';
import { getMap } from '../../shared/map';
import type { GameSettings } from '../../shared/settings';
import { doorSegs, stepPlayer } from '../../shared/sim/movement';
import type { TaskView } from '../../shared/types';
import { makeRng } from '../../shared/rng';
import { smartGame, spot } from './botHarness';

const quiet: Partial<GameSettings> = { emergencyCooldown: 0 };

/** Walk one mover on its own. */
function stroll(mapId: GameSettings['map'], from: { x: number; y: number }, to: { x: number; y: number }, seed: number, closed: string[] = [], ms = 40_000) {
  const map = getMap(mapId);
  const g = { map, closedDoors: closed, doorSegs: doorSegs(map, closed) };
  const m = new SmartMover(makeRng(seed));
  const p = { x: from.x, y: from.y };
  const track = [{ ...p }];
  const goal = pointGoal('there', to.x, to.y, 30);
  let still = 0;
  let pushing = 0;
  for (let now = 0; now < ms; now += TICK_MS) {
    const inp = m.step(g, { ...p, ghost: false }, goal, now);
    if (!inp) return { p, track, still, pushing, there: true };
    const was = { ...p };
    stepPlayer(p, inp[0], inp[1], { map, doors: g.doorSegs, speed: 1, noclip: false });
    if (!inp[0] && !inp[1]) still++;
    else if (dist(was.x, was.y, p.x, p.y) < 0.5) pushing++;
    track.push({ ...p });
  }
  return { p, track, still, pushing, there: false };
}

describe('getting around', () => {
  it('everyone gets there, and not all along the same line', () => {
    const [a, b] = [spot('upperEngine'), spot('navigation')];
    const walks = [1, 2, 3, 4].map((seed) => stroll('skeld', a, b, seed));
    for (const w of walks) expect(w.there).toBe(true);
    // Along the way they're often spread over the hallway.
    const n = Math.min(...walks.map((w) => w.track.length));
    let apart = 0;
    for (let i = 0; i < n; i++) if (Math.max(...walks.map((w) => dist(w.track[i].x, w.track[i].y, walks[0].track[i].x, walks[0].track[i].y))) > 12) apart++;
    expect(apart).toBeGreaterThan(n * 0.4);
    // But nobody wanders about.
    const lengths = walks.map((w) => w.track.length);
    expect(Math.max(...lengths)).toBeLessThan(Math.min(...lengths) * 1.1);
  });

  it("wait at a shut door instead of shoving against it", () => {
    const map = getMap('mira');
    const doors = map.def.decon![0].doors;
    const inside = spot('decon', 0, 0, 'mira');
    const w = stroll('mira', inside, spot('lab', 0, 0, 'mira'), 3, doors, 4000);
    expect(w.there).toBe(false);
    expect(w.still).toBeGreaterThan(60);
    expect(w.pushing).toBeLessThan(5);
  });
});

const task = (over: Partial<TaskView> & Pick<TaskView, 'id' | 'type' | 'stationId'>): TaskView =>
  ({ category: 'short', name: over.type, step: 0, steps: 1, room: '', done: false, params: {}, ...over });

describe('planning tasks', () => {
  it('start the one with a wait first, and fill the wait with the others', () => {
    const h = smartGame({ p5: 'impostor' }, ['p0'], quiet);
    h.run(REVEAL_MS + 100);
    const w = h.brain('p0').w!;
    const st = [...w.map.stations.values()];
    const at = w.map.stations.get('swipe:admin') ?? st.find((s) => s.kind === 'swipe')!;
    h.put('p0', at.x, at.y + 30);
    h.run(100);
    const swipe = task({ id: 'a', type: 'swipe', stationId: at.id });
    const near = nextTask(w, [task({ id: 'b', type: 'steering', stationId: st.find((s) => s.kind === 'steering')!.id }), swipe], h.g.now, () => 0)!;
    expect(near.task.id).toBe('a');
    // Something else first when there's a reason not to be here.
    const away = nextTask(w, [task({ id: 'b', type: 'steering', stationId: st.find((s) => s.kind === 'steering')!.id }), swipe], h.g.now, (t) => (t.id === 'a' ? 60_000 : 0))!;
    expect(away.task.id).toBe('b');
    // Only something to wait for: says when.
    const wait = nextTask(w, [{ ...swipe, params: { readyAt: h.g.now + DIAGNOSTICS_MS } }], h.g.now, () => 0)!;
    expect(wait.startAt).toBeGreaterThan(h.g.now + DIAGNOSTICS_MS - 100);
  });

  it('do everything on the list, dead or alive', () => {
    for (const map of ['skeld', 'mira', 'polus'] as const) {
      const h = smartGame({ p5: 'impostor' }, ['p0', 'p1'], { map, shortTasks: 3, longTasks: 2 });
      h.run(REVEAL_MS + 3000);
      const p1 = h.p('p1');
      p1.alive = false;
      h.g.markPub();
      h.run(6 * 60_000, () => ['p0', 'p1'].every((id) => h.p(id).tasks.every((t) => t.done)));
      expect(h.p('p0').tasks.filter((t) => !t.done).map((t) => t.type), `${map} alive`).toEqual([]);
      expect(p1.tasks.filter((t) => !t.done).map((t) => t.type), `${map} ghost`).toEqual([]);
    }
  }, 30_000);

  it("don't open a panel while comms are down, but head for the next one", () => {
    const h = smartGame({ p5: 'impostor' }, ['p0'], { ...quiet, map: 'skeld' });
    h.run(REVEAL_MS + 4000);
    // Somebody is already standing right by it, so it isn't up to us.
    for (const id of ['p1', 'p2', 'p3', 'p4']) h.pins.set(id, spot('comms'));
    h.g.sabotageReadyAt = 0;
    h.g.handle('p5', { t: 'sabotage', kind: 'comms' }, h.g.now);
    const from = h.g.now;
    h.run(7000);
    const mine = h.sent.filter((s) => s.id === 'p0' && s.now > from + 400);
    expect(mine.some((s) => s.msg.t === 'input')).toBe(true);
    const comms = new Set(h.g.sabotage!.stations);
    expect(mine.filter((s) => s.msg.t === 'taskOpen' && !comms.has(s.msg.stationId))).toEqual([]);
  });
});

describe('sabotage', () => {
  it('both reactor panels get covered in time, on every map, without everybody going', () => {
    for (const map of ['skeld', 'mira', 'polus'] as const) {
      const bots = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
      const h = smartGame({ p9: 'impostor' }, bots, { map }, 10);
      h.run(REVEAL_MS + 15_000);
      h.g.sabotageReadyAt = 0;
      h.g.handle('p9', { t: 'sabotage', kind: 'reactor' }, h.g.now);
      const panels = new Set(h.g.sabotage!.stations);
      const helped = new Set<string>();
      h.run(60_000, () => {
        for (const p of h.g.players) if (p.openStation && panels.has(p.openStation.id)) helped.add(p.id);
        return !h.g.sabotage || h.g.phase !== 'playing';
      });
      expect(h.g.phase, map).toBe('playing');
      expect(h.g.sabotage, map).toBeNull();
      expect(helped.size, map).toBeLessThan(7);
    }
  });
});

describe('sabotage, side by side', () => {
  it('always gets fixed in the end, even when everyone thinks someone else will go', () => {
    for (const map of ['skeld', 'mira', 'polus'] as const) {
      for (const { kind } of getMap(map).def.sabotages) {
        const h = smartGame({ p9: 'impostor' }, ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], { map }, 10);
        h.run(REVEAL_MS + 8000);
        h.g.sabotageReadyAt = 0;
        h.g.handle('p9', { t: 'sabotage', kind }, h.g.now);
        expect(h.g.sabotage?.kind).toBe(kind);
        h.run(60_000, () => !h.g.sabotage || h.g.phase !== 'playing');
        expect(h.g.phase, `${map} ${kind}`).toBe('playing');
        expect(h.g.sabotage, `${map} ${kind}`).toBeNull();
      }
    }
  }, 30_000);


  it("someone far away goes in the end when the people who are closer don't", () => {
    const h = smartGame({ p9: 'impostor' }, ['p0'], {}, 10);
    h.run(REVEAL_MS + 100);
    for (let i = 1; i < 10; i++) h.pins.set(`p${i}`, spot('cafeteria'));
    const st = h.g.map.stations.get('align:upperEngine')!;
    h.p('p0').tasks = [{ ...h.p('p0').tasks[0], type: 'align', stations: [st.id], step: 0, done: false, params: {} }];
    h.g.markPriv('p0');
    h.put('p0', st.x + 170, st.y);
    h.brain('p0').mem.susOf = () => -60;
    h.run(300);
    h.g.sabotageReadyAt = 0;
    h.g.handle('p9', { t: 'sabotage', kind: 'comms' }, h.g.now);
    h.run(100_000, () => !h.g.sabotage);
    expect(h.g.sabotage).toBeNull();
  });

  it('two at the same reactor scanner: one goes over to the other', () => {
    const h = smartGame({ p5: 'impostor' }, ['p0', 'p1'], { map: 'mira' });
    h.run(REVEAL_MS + 3000);
    const right = h.g.map.stations.get('reactor:right')!;
    for (const id of ['p0', 'p1']) h.put(id, right.x, right.y);
    h.g.sabotageReadyAt = 0;
    h.g.handle('p5', { t: 'sabotage', kind: 'reactor' }, h.g.now);
    h.run(20_000, () => !h.g.sabotage);
    expect(h.g.sabotage).toBeNull();
  });
});

describe('the button', () => {
  it('gets pressed over something new they saw themselves, not over old news or gossip', () => {
    for (const [what, pressed] of [['seen', true], ['heard', false], ['old', false]] as const) {
      const h = smartGame({ p5: 'impostor' }, ['p0'], quiet);
      const learn = () => (h.brain('p0') as unknown as { file: Casebook }).file.against(what === 'heard' ? 'gossip:p5' : 'absent:p5', 'p5', 1e4, { k: 'noAlibi' });
      h.run(REVEAL_MS - 200);
      if (what === 'old') learn();
      h.run(4200);
      for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) h.pins.set(id, spot('navigation'));
      h.put('p0', spot('storage').x, spot('storage').y);
      h.run(1000);
      if (what !== 'old') learn();
      h.run(25_000, () => h.g.phase === 'meeting');
      expect(h.g.phase, what).toBe(pressed ? 'meeting' : 'playing');
    }
  });
});

describe('staying alive', () => {
  it('walk away from someone they know is dangerous', () => {
    const h = smartGame({ p5: 'impostor' }, ['p0'], quiet);
    h.run(REVEAL_MS + 3000);
    for (const id of ['p1', 'p2', 'p3', 'p4']) h.pins.set(id, spot('cafeteria'));
    h.put('p0', spot('shields').x, spot('shields').y);
    h.pins.set('p5', { x: spot('shields').x + 120, y: spot('shields').y });
    h.brain('p0').mem.susOf = (id) => (id === 'p5' ? 70 : 0);
    h.run(100);
    const start = dist(h.p('p0').x, h.p('p0').y, h.p('p5').x, h.p('p5').y);
    h.run(3500);
    expect(dist(h.p('p0').x, h.p('p0').y, h.p('p5').x, h.p('p5').y)).toBeGreaterThan(start + 100);
    expect(h.sent.some((s) => s.id === 'p0' && s.now > h.g.now - 3000 && s.msg.t === 'taskOpen')).toBe(false);
  });
});
