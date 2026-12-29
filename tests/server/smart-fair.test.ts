import { describe, expect, it } from 'vitest';
import { BotBrain, BOT_NAMES } from '../../server/bots/BotBrain';
import { atLevel, SmartBrain } from '../../server/bots/smart/SmartBrain';
import { Game } from '../../server/game/Game';
import { LIGHTS_FADE_MS, LIGHTS_VISION_FACTOR, TICK_MS, VISION_BASE } from '../../shared/constants';
import { dist, pointInRect } from '../../shared/geom';
import { getMap } from '../../shared/map';
import type { ClientMessage, ServerMessage, SnapMessage } from '../../shared/protocol';
import { DEFAULT_SETTINGS, type GameSettings, type MapId } from '../../shared/settings';
import { doorSegs } from '../../shared/sim/movement';
import { hasLineOfSight } from '../../shared/sim/visibility';
import { F_GHOST, isImpostorRole, type PrivState, type PubState } from '../../shared/types';

/**
 * What reached one bot, in order: a message from the server, or its turn to act.
 * `after`: the message is the answer to the nth thing it did in the turn before it, and came while it was still busy.
 */
type Step = { now: number; msg?: string; after?: number };

/** Play a whole game between smart bots, writing down everything some of them got and did. */
function record(map: MapId, seed: number, extra: Partial<GameSettings> = {}) {
  const settings: GameSettings = { ...DEFAULT_SETTINGS, botLevel: 'smart', map, ...extra };
  const ids = Array.from({ length: 9 }, (_, i) => `p${i}`);
  const brains = new Map(ids.map((id, i) => [id, atLevel(new BotBrain(seed * 100 + i), 'smart')]));
  const got = new Map<string, Step[]>(ids.map((id) => [id, []]));
  const did = new Map<string, string[]>(ids.map((id) => [id, []]));
  let now = 1_000_000;
  let turn: { id: string; sent: number } | null = null;
  const g: Game = new Game({ players: ids.map((id, i) => ({ id, name: BOT_NAMES[i], color: i })), settings, seed, now }, (id, msg) => {
    got.get(id)!.push({ now: g?.now ?? now, msg: JSON.stringify(msg), after: turn?.id === id ? turn.sent : undefined });
    brains.get(id)!.onMessage(msg, g?.now ?? now);
  });
  for (const [id, b] of brains) b.begin(id, settings, ids.length);
  g.beforeTick = () => {
    for (const [id, b] of brains) {
      got.get(id)!.push({ now: g.now });
      turn = { id, sent: 0 };
      b.tick(g.now, (msg) => {
        did.get(id)!.push(`${Math.round(g.now)} ${JSON.stringify(msg)}`);
        turn!.sent++;
        g.handle(id, msg, g.now);
      });
      turn = null;
    }
  };
  const end = now + 12 * 60_000;
  while (!g.gameOver && now < end) g.update((now += TICK_MS));
  const seedOf = (id: string) => seed * 100 + ids.indexOf(id);
  return { g, settings, got, did, ids, seedOf };
}

/** The same bot again with no game behind it: only the messages it was sent, each passed through `edit` first. */
function replay(r: ReturnType<typeof record>, id: string, edit: (msg: ServerMessage, now: number) => ServerMessage | null): string[] {
  const b = atLevel(new BotBrain(r.seedOf(id)), 'smart');
  b.begin(id, r.settings, r.ids.length);
  const out: string[] = [];
  const send = (now: number) => (msg: ClientMessage) => void out.push(`${Math.round(now)} ${JSON.stringify(msg)}`);
  const steps = r.got.get(id)!;
  const hear = (s: Step) => {
    const msg = edit(JSON.parse(s.msg!), s.now);
    if (msg) b.onMessage(msg, s.now);
  };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.msg) {
      hear(s);
      continue;
    }
    const answers: Step[] = [];
    while (steps[i + 1]?.after !== undefined) answers.push(steps[++i]);
    let sent = 0;
    b.tick(s.now, (msg) => {
      send(s.now)(msg);
      sent++;
      while (answers.length && answers[0].after! <= sent) hear(answers.shift()!);
    });
    answers.forEach(hear);
  }
  return out;
}

/**
 * Takes away everything that is in the messages but not on the screen: people
 * in the dark or behind walls, vents used there, and how long a body has been lying there.
 * Worked out here from the rules, not with the bots' own code.
 */
function screenOnly(settings: GameSettings) {
  const map = getMap(settings.map);
  let pub: PubState | null = null;
  let priv: PrivState | null = null;
  let hidden = 0;
  let onScreen: (x: number, y: number) => boolean = () => true;
  /** Nothing at all (null) when it's news of something out of sight. */
  const edit = (msg: ServerMessage, now: number): ServerMessage | null => {
    if (msg.t === 'pub') pub = msg.state;
    if (msg.t === 'priv') priv = msg.state;
    if (msg.t === 'ev' && (msg.ev.k === 'vent' || msg.ev.k === 'shift') && !onScreen(msg.ev.x, msg.ev.y)) {
      hidden++;
      return null;
    }
    if (msg.t !== 'snap' || !msg.you || !pub || !priv || msg.you[2] & F_GHOST) return msg;
    const [x, y] = msg.you;
    let sight = (isImpostorRole(priv.role) ? settings.impostorVision : settings.crewVision) * VISION_BASE;
    if (!isImpostorRole(priv.role) && pub.sabotage?.kind === 'lights') sight *= 1 - (1 - LIGHTS_VISION_FACTOR) * Math.min(1, Math.max(0, (now - pub.sabotage.startedAt) / LIGHTS_FADE_MS));
    const doors = doorSegs(map, Object.keys(pub.doors));
    const cams = priv.console === 'cams' && !priv.commsDown ? map.cameras : [];
    onScreen = (px, py) => (dist(x, y, px, py) <= sight && hasLineOfSight(x, y, px, py, map.visionGrid, doors)) || cams.some((c) => pointInRect(px, py, c.view));
    const out: SnapMessage = {
      ...msg,
      ents: msg.ents.filter((e) => onScreen(e[1], e[2])),
      bodies: msg.bodies.filter((b) => onScreen(b[1], b[2])).map((b) => (now - b[4] > 1000 ? [b[0], b[1], b[2], b[3], now - 1000 - ((b[4] * 7) % 90_000), b[5]] : b)),
    };
    hidden += msg.ents.length - out.ents.length + msg.bodies.length - out.bodies.length;
    return out;
  };
  return { edit, hidden: () => hidden };
}

describe('smart bots only know what a person in their seat would', () => {
  for (const map of ['skeld', 'mira', 'polus'] as MapId[]) {
    it(`${map}: play the same with everything a person couldn't see taken out`, () => {
      const r = record(map, 31, map === 'skeld' ? { engineerCount: 1, engineerChance: 100, scientistCount: 1, scientistChance: 100, shapeshifterCount: 1, shapeshifterChance: 100 } : {});
      let hidden = 0;
      for (const id of r.ids) {
        const want = r.did.get(id)!;
        expect(want.length).toBeGreaterThan(200);
        const s = screenOnly(r.settings);
        const have = replay(r, id, s.edit);
        const at = want.findIndex((m, i) => m !== have[i]);
        expect(at < 0 ? '' : `${id} step ${at}: ${want[at]} became ${have[at]}`).toBe('');
        expect(have.length).toBe(want.length);
        hidden += s.hidden();
      }
      // There really was something to hide.
      expect(hidden).toBeGreaterThan(100);
    }, 60_000);
  }

  it('are the class the lobby asked for, and keep their character', () => {
    const plain = new BotBrain(9);
    const smart = atLevel(plain, 'smart');
    expect(smart).toBeInstanceOf(SmartBrain);
    expect(smart.me).toBe(plain.me);
    expect(atLevel(plain, 'classic')).toBe(plain);
    expect(atLevel(plain, undefined)).toBe(plain);
    expect(atLevel(smart, 'classic')).not.toBeInstanceOf(SmartBrain);
  });
});
