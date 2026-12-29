import { BotBrain } from '../../server/bots/BotBrain';
import { navFor } from '../../server/bots/nav';
import { atLevel, type SmartBrain } from '../../server/bots/smart/SmartBrain';
import type { SmartMind } from '../../server/bots/smart/mind';
import { Game } from '../../server/game/Game';
import type { SPlayer } from '../../server/game/types';
import { TICK_MS } from '../../shared/constants';
import { getMap } from '../../shared/map';
import type { ClientMessage } from '../../shared/protocol';
import { DEFAULT_SETTINGS, type GameSettings } from '../../shared/settings';
import type { Role } from '../../shared/types';

export const NAMES = ['Pip', 'Nova', 'Rex', 'Juno', 'Echo', 'Luna', 'Taco', 'Bolt', 'Mochi', 'Ziggy'];

/** A game where the listed players are smart bots and the rest are dummies the test moves (and speaks for) by hand. */
export function smartGame(roles: Record<string, Role>, bots: string[], settings: Partial<GameSettings> = {}, n = 6, seed = 5) {
  const full: GameSettings = { ...DEFAULT_SETTINGS, impostors: 1, botLevel: 'smart', ...settings };
  const sent: { id: string; msg: ClientMessage; now: number }[] = [];
  const brains = new Map(bots.map((id, i) => [id, atLevel(new BotBrain(seed + i), 'smart') as SmartBrain]));
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: NAMES[i], color: i }));
  const g: Game = new Game({ players, settings: full, seed: 7, now: 1_000_000, forcedRoles: roles }, (id, msg) => brains.get(id)?.onMessage(msg, g?.now ?? 0));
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
  const brain = (id: string) => brains.get(id)!;
  const mind = (id: string) => (brain(id) as unknown as { mind: SmartMind }).mind;
  const say = (id: string, text: string) => {
    // People can type faster than the chat limit in a test.
    p(id).lastChatAt = 0;
    g.handle(id, { t: 'chat', text }, g.now);
  };
  const lines = (id: string) => sent.filter((s) => s.id === id && s.msg.t === 'chat').map((s) => (s.msg as { text: string }).text);
  return { g, run, sent, pins, brains, brain, p, put, mind, say, lines };
}

/** A free spot in a room, off from its middle by (dx, dy). */
export function spot(room: string, dx = 0, dy = 0, map: GameSettings['map'] = 'skeld') {
  const m = getMap(map);
  const r = m.rooms.get(room)!.rects[0];
  const nav = navFor(m);
  return nav.center(nav.nearestFree(r.x + r.w / 2 + dx, r.y + r.h / 2 + dy, undefined, 30));
}
