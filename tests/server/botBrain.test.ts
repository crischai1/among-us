import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BotBrain } from '../../server/bots/BotBrain';
import { render, typed, type Say } from '../../server/bots/lines';
import { listen, type Heard } from '../../server/bots/listen';
import type { MeetingMind } from '../../server/bots/meeting';
import { navFor } from '../../server/bots/nav';
import { Game } from '../../server/game/Game';
import type { SPlayer } from '../../server/game/types';
import { REVEAL_MS, TICK_MS } from '../../shared/constants';
import { dist } from '../../shared/geom';
import { getMap } from '../../shared/map';
import type { ClientMessage } from '../../shared/protocol';
import { makeRng } from '../../shared/rng';
import { DEFAULT_SETTINGS, type GameSettings } from '../../shared/settings';
import { hasLineOfSight } from '../../shared/sim/visibility';
import type { Role } from '../../shared/types';

const NAMES = ['Pip', 'Nova', 'Rex', 'Juno', 'Echo', 'Luna', 'Taco', 'Bolt'];

/** A game where the listed players are bots and the rest are dummies the test moves by hand. */
function setup(roles: Record<string, Role>, bots: string[], settings: Partial<GameSettings> = {}, n = 6, seed = 5) {
  const full = { ...DEFAULT_SETTINGS, impostors: 1, ...settings };
  const sent: { id: string; msg: ClientMessage; now: number }[] = [];
  const brains = new Map(bots.map((id, i) => [id, new BotBrain(seed + i)]));
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: NAMES[i], color: i }));
  const g = new Game({ players, settings: full, seed: 7, now: 1_000_000, forcedRoles: roles }, (id, msg) => brains.get(id)?.onMessage(msg, g?.now ?? 0));
  for (const [id, b] of brains) b.begin(id, full, n);
  let now = 1_000_000;
  /** Keep these players exactly here. */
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
  const put = (id: string, x: number, y: number) => Object.assign(p(id), { x, y });
  const mind = (id: string) => (brains.get(id) as unknown as { mind: MeetingMind }).mind;
  return { g, run, sent, pins, brains, p, put, mind };
}
// Skeld spots.
const room = (id: string) => {
  const r = getMap('skeld').rooms.get(id)!.rects[0];
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
};
const near = (id: string, dx: number, dy = 0) => {
  const map = getMap('skeld');
  const c = room(id);
  const nav = navFor(map);
  return nav.center(nav.nearestFree(c.x + dx, c.y + dy, undefined, 30));
};
const say = (h: ReturnType<typeof setup>, id: string, text: string) => h.g.handle(id, { t: 'chat', text }, h.g.now);

describe('bots only know what a player would', () => {
  it('have no way to reach the game state', () => {
    const dir = new URL('../../server/bots/', import.meta.url);
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(12);
    for (const f of files) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      // Nothing outside this folder but shared code: no game, no room, no server.
      for (const [, from] of src.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) {
        const to = new URL(from, new URL(f, dir)).pathname;
        expect(to.includes('/server/bots/') || to.includes('/shared/'), `${f} imports ${from}`).toBe(true);
      }
    }
  });

  it("don't notice people behind walls, even though the server sends them", () => {
    const h = setup({ p5: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    h.brains.get('p0')!.mem.newRound(h.g.now);
    const me = near('electrical', 0);
    // Close by in a straight line, but in another room.
    const map = h.g.map;
    let there: { x: number; y: number } | null = null;
    for (let a = 0; a < 360 && !there; a += 5) {
      const x = me.x + Math.cos(a) * 240;
      const y = me.y + Math.sin(a) * 240;
      if (map.isWalkable(x, y) && !hasLineOfSight(me.x, me.y, x, y, map.visionGrid)) there = { x, y };
    }
    expect(there).not.toBeNull();
    for (const id of ['p2', 'p3', 'p4', 'p5']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p0', me);
    h.pins.set('p1', there!);
    h.run(200);
    h.brains.get('p0')!.mem.newRound(h.g.now);
    h.run(1500);
    const b = h.brains.get('p0')!;
    expect(b.w!.snap!.ents.length).toBeGreaterThan(0);
    expect(b.mem.last.has('p1')).toBe(false);
  });

  it('play the same no matter who the hidden impostor is or where they go', () => {
    const run = (imp: string, spot: { x: number; y: number }) => {
      const h = setup({ [imp]: 'impostor' }, ['p0'], { taskBarUpdates: 'never' });
      h.run(REVEAL_MS);
      for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) h.pins.set(id, spot);
      const t = h.p('p0').tasks;
      // Which list a player draws depends on the roles; the bot must not.
      h.p('p0').tasks = [{ ...t[0], type: 'wires', stations: [h.g.map.def.stations.find((s) => s.kind === 'wires')!.id], step: 0, done: false, params: {} }];
      h.g.markPriv('p0');
      const track: string[] = [];
      for (let i = 0; i < 40; i++) {
        h.run(250);
        track.push(`${Math.round(h.p('p0').x)},${Math.round(h.p('p0').y)}`);
      }
      return track.join(' ');
    };
    const far = near('navigation', 0);
    expect(run('p4', far)).toBe(run('p5', far));
    expect(run('p4', far)).toBe(run('p4', near('navigation', -60, 40)));
  });

  it("can't tell a shapeshifter from the player they look like", () => {
    const h = setup({ p5: 'shapeshifter' }, ['p0']);
    h.run(REVEAL_MS + 200);
    for (const id of ['p1', 'p2', 'p3', 'p4']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p0', near('electrical', 0));
    h.pins.set('p5', near('navigation', 0));
    h.run(500);
    h.p('p5').shift = { as: 'p1', endsAt: Infinity, readyAt: 0 };
    h.brains.get('p0')!.mem.newRound(h.g.now);
    h.pins.set('p5', near('electrical', 40));
    h.run(1000);
    const mem = h.brains.get('p0')!.mem;
    expect(mem.last.get('p1')?.room).toBe('electrical');
    expect(mem.last.has('p5')).toBe(false);
  });
});

describe('crew bots', () => {
  it('report a kill they saw, name the killer and vote for them', () => {
    const h = setup({ p5: 'impostor' }, ['p0', 'p1', 'p2'], { votingTime: 30 });
    h.run(REVEAL_MS + 500);
    for (const id of ['p1', 'p2', 'p4']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p0', near('cafeteria', 0, 60));
    h.pins.set('p3', near('cafeteria', 90, 60));
    h.pins.set('p5', near('cafeteria', 120, 60));
    h.run(11_000);
    h.pins.clear();
    h.g.handle('p5', { t: 'kill', target: h.p('p3').eid }, h.g.now);
    expect(h.p('p3').alive).toBe(false);
    h.run(8000, () => h.g.phase === 'meeting');
    expect(h.g.meeting?.callerId).toBe('p0');
    h.run(90_000, () => h.g.phase === 'ejection');
    const chat = h.sent.filter((s) => s.msg.t === 'chat').map((s) => (s.msg as { text: string }).text.toLowerCase());
    expect(chat.some((t) => t.includes('luna') && /kill/.test(t))).toBe(true);
    expect(h.g.ejection?.ejectedId).toBe('p5');
  });

  it('go for the button after seeing someone vent', () => {
    const h = setup({ p5: 'impostor' }, ['p0'], { emergencyCooldown: 0 });
    h.run(REVEAL_MS + 3000);
    const v = h.g.map.vents.get('v-admin')!;
    const spot = h.g.map.def.rooms.find((r) => r.id === v.room)!.rects[0];
    for (const id of ['p1', 'p2', 'p3', 'p4']) h.pins.set(id, near('navigation', 0));
    const nav = navFor(h.g.map);
    const watch = nav.center(nav.nearestFree(spot.x + spot.w / 2, spot.y + spot.h / 2, undefined, 40));
    h.put('p0', watch.x, watch.y);
    h.put('p5', v.x + 15, v.y);
    expect(hasLineOfSight(watch.x, watch.y, v.x, v.y, h.g.map.visionGrid)).toBe(true);
    h.pins.set('p0', watch);
    h.run(700);
    h.g.handle('p5', { t: 'vent', action: 'enter', ventId: v.id }, h.g.now);
    h.run(400);
    h.pins.delete('p0');
    h.run(40_000, () => h.g.phase === 'meeting');
    expect(h.g.meeting?.kind).toBe('emergency');
    expect(h.g.meeting?.callerId).toBe('p0');
  });

  it("don't all run to fix the lights", () => {
    const h = setup({ p7: 'impostor' }, ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'], {}, 8);
    h.run(REVEAL_MS + 6000);
    h.g.sabotageReadyAt = 0;
    h.g.handle('p7', { t: 'sabotage', kind: 'lights' }, h.g.now);
    const helped = new Set<string>();
    const st = h.g.sabotage!.stations[0];
    h.run(60_000, () => {
      for (const p of h.g.players) if (p.openStation?.id === st) helped.add(p.id);
      return !h.g.sabotage;
    });
    expect(h.g.sabotage).toBeNull();
    expect(helped.size).toBeGreaterThan(0);
    expect(helped.size).toBeLessThan(5);
  });

  it('two bots split up to stop a reactor meltdown', () => {
    const h = setup({ p5: 'impostor' }, ['p0', 'p1']);
    h.run(REVEAL_MS + 3000);
    h.g.sabotageReadyAt = 0;
    h.g.handle('p5', { t: 'sabotage', kind: 'reactor' }, h.g.now);
    h.run(44_000, () => !h.g.sabotage || h.g.phase !== 'playing');
    expect(h.g.phase).toBe('playing');
    expect(h.g.sabotage).toBeNull();
  });

  it('a scientist notices an unreported death on vitals and calls a meeting', () => {
    const h = setup({ p0: 'scientist', p5: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 1000);
    for (const id of ['p1', 'p2', 'p4']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p0', near('cafeteria', 0, 60));
    h.pins.set('p3', near('storage', 0));
    h.pins.set('p5', h.pins.get('p3')!);
    h.run(12_000);
    h.g.handle('p5', { t: 'kill', target: h.p('p3').eid }, h.g.now);
    expect(h.p('p3').alive).toBe(false);
    h.run(35_000, () => h.brains.get('p0')!.mem.vitals.has('p3'));
    h.pins.delete('p0');
    h.run(40_000, () => h.g.phase === 'meeting');
    expect(h.g.meeting).toMatchObject({ kind: 'emergency', callerId: 'p0' });
  });

  it('an engineer takes the vents, a crewmate never does', () => {
    for (const role of ['engineer', 'crewmate'] as Role[]) {
      const h = setup({ p0: role, p5: 'impostor' }, ['p0'], { shortTasks: 5, longTasks: 3 });
      h.run(180_000, () => h.sent.some((s) => s.msg.t === 'vent') || h.g.phase === 'gameover');
      expect(h.sent.some((s) => s.msg.t === 'vent')).toBe(role === 'engineer');
      if (role === 'engineer') {
        h.run(15_000, () => !h.p('p0').venting);
        expect(h.p('p0').venting).toBeNull();
      }
    }
  });
});

describe('impostor bots', () => {
  const arena = (witness: boolean) => {
    const h = setup({ p0: 'impostor' }, ['p0']);
    h.run(REVEAL_MS + 200);
    for (const id of ['p2', 'p3', 'p4', 'p5']) h.pins.set(id, near('navigation', 0));
    h.pins.set('p0', near('cafeteria', -60, 60));
    h.pins.set('p1', near('cafeteria', 0, 60));
    if (witness) h.pins.set('p2', near('cafeteria', 60, 100));
    return h;
  };
  it('kill someone they catch alone', () => {
    const h = arena(false);
    h.run(60_000, () => !h.p('p1').alive);
    expect(h.p('p1').alive).toBe(false);
  });
  it('hold back when someone is watching', () => {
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
  it('never point at or vote for a partner', () => {
    const h = setup({ p0: 'impostor', p1: 'impostor' }, ['p0', 'p1'], { impostors: 2, votingTime: 30 }, 7);
    h.run(REVEAL_MS + 6000);
    for (const id of ['p2', 'p3', 'p4']) h.pins.set(id, near('cafeteria', 0, 60));
    h.g.startMeeting('emergency', h.p('p2'), null);
    h.run(4000);
    say(h, 'p2', 'pip is sus, saw nova vent in admin');
    h.run(60_000, () => h.g.meeting?.stage === 'results' || h.g.phase !== 'meeting');
    expect(h.p('p0').vote).not.toBeNull();
    expect(h.p('p0').vote).not.toBe('p1');
    expect(h.p('p1').vote).not.toBe('p0');
    for (const s of h.sent) {
      if (s.msg.t !== 'chat') continue;
      const mate = s.id === 'p0' ? 'p1' : 'p0';
      const heard = listen(s.msg.text, s.id, { players: roster(h.g), rooms: h.g.map.def.rooms, victim: null });
      expect(heard.filter((x) => x.k === 'accuse' && x.who === mate), s.msg.text).toEqual([]);
    }
  });
  it('a shapeshifter turns into someone else out of sight', () => {
    const h = setup({ p0: 'shapeshifter' }, ['p0'], { killCooldown: 10 });
    h.run(REVEAL_MS + 200);
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) h.pins.set(id, near('navigation', 0));
    h.put('p0', near('reactor', 0).x, near('reactor', 0).y);
    h.run(60_000, () => !!h.p('p0').shift?.as);
    expect(h.p('p0').shift?.as).toBeTruthy();
    expect(h.p('p0').shift?.as).not.toBe('p0');
  });
});

const roster = (g: Game) => g.players.map((p) => ({ id: p.id, name: p.name, color: p.color, dead: !p.alive }));

describe('meetings', () => {
  function meeting(bots: string[], roles: Record<string, Role> = { p5: 'impostor' }) {
    const h = setup(roles, bots);
    h.run(REVEAL_MS + 8000);
    h.g.startMeeting('emergency', h.p('p4'), null);
    h.run(3500);
    return h;
  }

  it('listen to people: a claimed kill carries much more weight than a hunch', () => {
    const h = meeting(['p0']);
    const before = h.mind('p0').belief('p2');
    say(h, 'p1', 'rex sus');
    h.run(1100);
    const hunch = h.mind('p0').belief('p2');
    say(h, 'p1', 'i saw rex kill juno');
    h.run(100);
    const claim = h.mind('p0').belief('p2');
    expect(hunch).toBeGreaterThan(before);
    expect(claim - before).toBeGreaterThan(3 * (hunch - before));
  });

  it('defend themselves when a person accuses them', () => {
    const h = meeting(['p0']);
    say(h, 'p1', 'its pip');
    h.run(12_000);
    const mine = h.sent.filter((s) => s.id === 'p0' && s.msg.t === 'chat');
    expect(mine.length).toBeGreaterThan(0);
  });

  it('answer when asked where they were', () => {
    const h = meeting(['p0']);
    const place = h.g.map.rooms.get(h.brains.get('p0')!.w!.placeId(h.p('p0').x, h.p('p0').y))!.name.toLowerCase();
    say(h, 'p1', 'pip where were you?');
    h.run(12_000);
    const mine = h.sent.filter((s) => s.id === 'p0' && s.msg.t === 'chat').map((s) => (s.msg as { text: string }).text.toLowerCase());
    expect(mine.some((t) => t.includes(place))).toBe(true);
  });

  it("don't vote in unison or the moment voting opens", () => {
    const h = meeting(['p0', 'p1', 'p2', 'p3']);
    const at = new Map<string, number>();
    let open = 0;
    h.run(90_000, () => {
      if (h.g.meeting?.stage === 'voting') open ||= h.g.now;
      for (const s of h.sent) if (s.msg.t === 'vote') at.set(s.id, s.now);
      return at.size === 4;
    });
    const times = [...at.values()].sort((a, b) => a - b);
    expect(times).toHaveLength(4);
    expect(times[0] - open).toBeGreaterThan(1000);
    expect(times[3] - times[0]).toBeGreaterThan(1500);
  });

  it('turn on someone whose "I saw it" turned out to be false', () => {
    const h = meeting(['p0']);
    const m = h.mind('p0');
    m.hear('p3', 'Juno', 'rex vented in admin', h.g.now);
    m.learn('p2', false);
    expect(h.brains.get('p0')!.mem.susOf('p3')).toBeGreaterThan(50);
  });
});

describe('chat', () => {
  const players = NAMES.map((name, i) => ({ id: name.toLowerCase(), name, color: i, dead: name === 'Nova' }));
  const l = { players, rooms: getMap('skeld').def.rooms, victim: 'nova' };
  const hear = (text: string, by = 'pip') => listen(text, by, l);

  it('understands what people type', () => {
    const cases: [string, Heard[]][] = [
      ['red sus', []], // the speaker is Red
      ['its rex', [{ k: 'accuse', who: 'rex', witness: null }]],
      ['GREEN SUS', [{ k: 'accuse', who: 'rex', witness: null }]],
      ['i saw rex kill nova in elec', [{ k: 'accuse', who: 'rex', witness: 'kill' }]],
      ['rex killed nova', [{ k: 'accuse', who: 'rex', witness: 'kill' }]],
      ['rex vented', [{ k: 'accuse', who: 'rex', witness: 'vent' }]],
      ['vote rex', [{ k: 'accuse', who: 'rex', witness: null }]],
      ["it's not rex", [{ k: 'clear', who: 'rex' }]],
      ['rex is clear, saw him scan', [{ k: 'clear', who: 'rex' }]],
      ['where?', [{ k: 'askWhere', who: null }]],
      ['rex where were you', [{ k: 'askWhere', who: 'rex' }]],
      ['why rex?', [{ k: 'askWhy', who: 'rex' }]],
      ['body in nav', [{ k: 'body', room: 'navigation' }]],
      ['i was in medbay', [{ k: 'self', room: 'medbay' }]],
      ['saw rex in admin', [{ k: 'saw', who: 'rex', room: 'admin' }]],
      ['skip', [{ k: 'skip' }]],
      ['i was with juno in storage', [{ k: 'with', who: 'juno' }, { k: 'self', room: 'storage' }]],
      ['hello everyone', []],
    ];
    for (const [text, want] of cases) expect(hear(text), text).toEqual(want);
  });

  it("bots understand each other's lines, however they are typed", () => {
    const r = 'Admin';
    const accuse = (w: 'kill' | 'vent' | 'shift' | null) => (h: Heard[]) => h.some((x) => x.k === 'accuse' && x.who === 'rex' && x.witness === w);
    const says: [Say, (h: Heard[]) => boolean][] = [
      [{ k: 'sawKill', who: 'Rex', victim: 'Nova', room: r }, accuse('kill')],
      [{ k: 'sawKill', who: 'Rex', victim: 'Nova', room: r, again: true }, accuse('kill')],
      [{ k: 'sawVent', who: 'Rex', room: r }, accuse('vent')],
      [{ k: 'sawVent', who: 'Rex', room: r, again: true }, accuse('vent')],
      [{ k: 'sawShift', who: 'Rex', as: 'Juno', room: r }, accuse('shift')],
      [{ k: 'found', victim: 'Nova', room: r }, (h) => h.length === 1 && h[0].k === 'body'],
      [{ k: 'found', victim: 'Nova', room: r, near: 'Rex' }, (h) => h[0].k === 'body' && accuse(null)(h)],
      [{ k: 'tellBody', victim: 'Nova', room: r }, (h) => h.some((x) => (x.k === 'body' || x.k === 'self') && x.room === 'admin')],
      [{ k: 'askBody' }, (h) => h.some((x) => x.k === 'askWhere' && x.who === null)],
      [{ k: 'atBody', who: 'Rex', victim: 'Nova' }, accuse(null)],
      [{ k: 'lastWith', who: 'Rex', victim: 'Nova', room: r }, accuse(null)],
      [{ k: 'aroundBody', who: 'Rex', room: r }, accuse(null)],
      [{ k: 'faked', who: 'Rex', room: r }, accuse(null)],
      [{ k: 'liar', who: 'Rex', said: 'Storage', actual: r }, accuse(null)],
      [{ k: 'notWithMe', who: 'Rex' }, accuse(null)],
      [{ k: 'counter', accuser: 'Rex' }, accuse(null)],
      [{ k: 'accuse', who: 'Rex' }, accuse(null)],
      [{ k: 'agree', who: 'Rex' }, accuse(null)],
      [{ k: 'voting', who: 'Rex' }, accuse(null)],
      [{ k: 'mustVote', who: 'Rex' }, accuse(null)],
      [{ k: 'alibi', room: r, task: 'Fix Wiring' }, (h) => h.length === 1 && h[0].k === 'self' && h[0].room === 'admin'],
      [{ k: 'alibi', room: r, task: null, with: 'Rex' }, (h) => h.some((x) => x.k === 'with' && x.who === 'rex') && h.some((x) => x.k === 'self') && !h.some((x) => x.k === 'accuse')],
      [{ k: 'alibi', room: r, task: null, saw: { who: 'Rex', room: 'Storage' } }, (h) => h.some((x) => x.k === 'self' && x.room === 'admin') && !h.some((x) => x.k === 'accuse')],
      [{ k: 'nothing', room: r }, (h) => h.some((x) => x.k === 'self')],
      [{ k: 'defend', accuser: 'Rex', room: r, task: 'Fix Wiring' }, (h) => h.some((x) => x.k === 'self') && !h.some((x) => x.k === 'accuse')],
      [{ k: 'vouch', who: 'Rex', room: r }, (h) => h.some((x) => (x.k === 'clear' || x.k === 'with') && x.who === 'rex') && !h.some((x) => x.k === 'accuse')],
      [{ k: 'scanned', who: 'Rex' }, (h) => h.some((x) => x.k === 'clear') && !h.some((x) => x.k === 'accuse')],
      [{ k: 'doubt', who: 'Rex' }, (h) => !h.some((x) => x.k === 'accuse')],
      [{ k: 'askWhere', who: 'Rex' }, (h) => h.some((x) => x.k === 'askWhere' && x.who === 'rex')],
      [{ k: 'engineer' }, (h) => h.some((x) => x.k === 'engineer')],
      [{ k: 'skip' }, (h) => h.some((x) => x.k === 'skip')],
      [{ k: 'vitals', victim: 'Nova' }, (h) => !h.some((x) => x.k === 'accuse')],
    ];
    const rng = makeRng(3);
    for (const [s, ok] of says) {
      for (let i = 0; i < 60; i++) {
        const line = typed(render(s, rng), (['plain', 'lazy', 'neat', 'chatty'] as const)[i % 4], rng);
        expect(ok(hear(line)), `${s.k}: "${line}" -> ${JSON.stringify(hear(line))}`).toBe(true);
      }
    }
  });
});

describe('walking distances', () => {
  it('match the paths bots really walk', () => {
    const nav = navFor(getMap('skeld'));
    const a = near('cafeteria', 0, 60);
    const b = near('navigation', 0);
    const d = nav.walkDist(a.x, a.y, 'test', b.x, b.y);
    expect(d).toBeGreaterThan(dist(a.x, a.y, b.x, b.y));
    expect(d).toBeLessThan(3 * dist(a.x, a.y, b.x, b.y));
  });
});
