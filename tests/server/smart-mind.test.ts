import { afterEach, describe, expect, it, vi } from 'vitest';
import { REVEAL_MS } from '../../shared/constants';
import type { Role } from '../../shared/types';
import { smartGame, spot } from './botHarness';

type H = ReturnType<typeof smartGame>;
const odds = (h: H, bot: string, about: string) => h.brain(bot).book!.p(about);

/** Everyone in place for a while, then a body turns up (or the button is pressed). */
function meeting(o: { bots: string[]; roles?: Record<string, Role>; at?: Record<string, string>; kill?: [killer: string, victim: string]; caller: string; n?: number; settings?: Parameters<typeof smartGame>[2]; seed?: number }) {
  const h = smartGame(o.roles ?? { p5: 'impostor' }, o.bots, o.settings, o.n, o.seed);
  h.run(REVEAL_MS + 200);
  h.g.sabotageReadyAt = Infinity;
  for (const p of h.g.players) h.pins.set(p.id, spot(o.at?.[p.id] ?? 'cafeteria', 40 * (p.idx % 3) - 40, 40 + 25 * Math.floor(p.idx / 3)));
  h.run(14_000);
  if (o.kill) {
    const [k, v] = o.kill;
    h.put(k, h.p(v).x, h.p(v).y);
    h.g.handle(k, { t: 'kill', target: h.p(v).eid }, h.g.now);
    h.run(3000);
  }
  if (h.g.phase !== 'meeting') h.g.startMeeting(o.kill ? 'report' : 'emergency', h.p(o.caller), o.kill ? h.p(o.kill[1]).color : null);
  h.pins.clear();
  h.run(3300);
  return h;
}

describe('smart crewmates in a meeting', () => {
  it('clear whoever they were watching when it happened, and look at the rest', () => {
    // Pip and Nova sit in Navigation together; Echo dies in Electrical, far away.
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation', p1: 'navigation', p4: 'electrical', p5: 'electrical' }, kill: ['p5', 'p4'], caller: 'p2' });
    h.say('p2', 'body in electrical');
    h.run(200);
    expect(h.brain('p0').book!.couldnt('p1', 'p4')).toBe(true);
    expect(odds(h, 'p0', 'p1')).toBeLessThan(0.05);
    expect(odds(h, 'p0', 'p5')).toBeGreaterThan(odds(h, 'p0', 'p1') * 3);
  });

  it('stand up for someone they were with when that person is accused', () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation', p1: 'navigation', p4: 'electrical', p5: 'electrical' }, kill: ['p5', 'p4'], caller: 'p2' });
    h.say('p2', 'body in electrical, its nova');
    h.run(14_000);
    expect(h.lines('p0').some((t) => /nova/i.test(t) && /navigation|nav/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
  });

  it('believe a witness over the one they saw, but remember who swore to something false', () => {
    const h = meeting({ bots: ['p0'], caller: 'p1' });
    h.say('p1', 'i saw rex vent in admin');
    h.run(100);
    expect(odds(h, 'p0', 'p2')).toBeGreaterThan(0.6);
    expect(odds(h, 'p0', 'p1')).toBeLessThan(0.4);
    h.mind('p0').learn('p2', false);
    expect(odds(h, 'p0', 'p1')).toBeGreaterThan(0.6);
  });

  it('are not swayed much by a bare hunch', () => {
    const h = meeting({ bots: ['p0'], caller: 'p1' });
    const before = odds(h, 'p0', 'p2');
    h.say('p1', 'rex sus');
    h.run(100);
    expect(odds(h, 'p0', 'p2') - before).toBeLessThan(0.12);
  });

  it('know it when someone claims to have been with them and was not', () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation', p1: 'reactor' }, caller: 'p2' });
    const before = odds(h, 'p0', 'p1');
    h.say('p1', 'i was with pip in navigation');
    h.run(100);
    expect(odds(h, 'p0', 'p1')).toBeGreaterThan(before * 2);
    h.run(14_000);
    expect(h.lines('p0').some((t) => /nova/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
  });

  it("don't call someone a liar for naming the wrong room, when they really were together", () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation', p1: 'navigation' }, caller: 'p2' });
    const before = odds(h, 'p0', 'p1');
    h.say('p1', 'i was with pip in shields');
    h.run(100);
    expect(odds(h, 'p0', 'p1')).toBeLessThan(before * 1.5);
    h.run(14_000);
    expect(h.lines('p0').filter((t) => /with (?:me|them)/i.test(t) && /nova/i.test(t) && /n[o']t/i.test(t))).toEqual([]);
  });

  it("don't take two honest stories for a lie, but notice when they really can't both be true", () => {
    const suspicion = (nova: string, juno: string) => {
      const h = meeting({ bots: ['p0'], at: { p0: 'navigation' }, caller: 'p2' });
      const before = odds(h, 'p0', 'p1');
      h.say('p1', nova);
      h.say('p3', juno);
      h.run(100);
      return odds(h, 'p0', 'p1') / before;
    };
    // Everyone was in the cafeteria when the round began, and people do walk.
    expect(suspicion('i was in reactor', 'saw nova in cafeteria')).toBeCloseTo(1, 1);
    expect(suspicion('i went from shields to reactor', 'i saw nova in shields')).toBeCloseTo(1, 1);
    expect(suspicion('i was in reactor the whole time', 'i saw nova in shields')).toBeGreaterThan(1.1);
  });

  it("don't clear someone for being in sight when they were standing over the body", () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'electrical', p4: 'electrical', p5: 'electrical' }, kill: ['p5', 'p4'], caller: 'p2' });
    // Had they missed the kill itself...
    h.brain('p0').mem.proofs.length = 0;
    h.say('p2', 'body in electrical');
    h.run(100);
    expect(h.brain('p0').book!.couldnt('p5', 'p4')).toBe(false);
  });

  it('keep judging a killer whose connection drops just as the meeting starts', () => {
    for (const drop of [false, true]) {
      const h = smartGame({ p5: 'impostor' }, ['p0', 'p1', 'p2'], { votingTime: 30 });
      h.run(REVEAL_MS + 6000);
      if (drop) h.g.setConnected('p5', false);
      h.run(100);
      h.g.startMeeting('emergency', h.p('p3'), null);
      h.run(3300);
      expect(odds(h, 'p0', 'p5'), `dropped ${drop}`).toBeGreaterThan(0.1);
      h.say('p3', 'i saw luna vent in electrical');
      h.run(2000);
      if (drop) h.g.setConnected('p5', true);
      h.run(50_000, () => h.g.meeting?.stage === 'results');
      expect(['p0', 'p1', 'p2'].map((id) => h.p(id).vote), `dropped ${drop}`).toEqual(['p5', 'p5', 'p5']);
    }
  });

  it('cope with someone leaving in the middle of a meeting', () => {
    const h = meeting({ bots: ['p0', 'p1'], roles: { p5: 'impostor', p6: 'impostor' }, n: 9, settings: { impostors: 2 }, caller: 'p2' });
    h.say('p2', 'luna sus');
    h.run(1000);
    h.g.removePlayer('p5');
    h.run(1000);
    expect(odds(h, 'p0', 'p6')).toBeGreaterThan(0.1);
    h.run(150_000, () => h.g.meeting?.stage === 'results');
    expect(['p0', 'p1'].map((id) => h.p(id).vote)).not.toContain('p5');
  });

  it('take a confession seriously, and let a joke be taken back', () => {
    const h = meeting({ bots: ['p0'], caller: 'p2' });
    const before = odds(h, 'p0', 'p1');
    h.say('p1', 'ok fine im the impostor');
    h.run(100);
    const owned = odds(h, 'p0', 'p1');
    expect(owned).toBeGreaterThan(before * 2);
    h.say('p1', 'jk');
    h.run(100);
    expect(odds(h, 'p0', 'p1')).toBeLessThan(owned);
    // Whereas this is only about a task.
    const other = odds(h, 'p0', 'p3');
    h.say('p2', 'who fixed the lights');
    h.say('p3', 'yeah i did it');
    h.run(100);
    expect(odds(h, 'p0', 'p3')).toBeLessThan(other * 1.3);
  });

  it('drop an accusation when whoever made it takes it back', () => {
    const h = meeting({ bots: ['p0'], caller: 'p2' });
    const before = odds(h, 'p0', 'p1');
    h.say('p3', 'i saw nova vent in admin');
    h.run(100);
    const accused = odds(h, 'p0', 'p1');
    expect(accused).toBeGreaterThan(before * 1.5);
    h.say('p3', 'wait nvm it wasnt nova');
    h.run(100);
    expect(odds(h, 'p0', 'p1')).toBeLessThan((accused + before) / 2);
  });

  it("believe one engineer who was seen in a vent, but not two when there's only one", () => {
    const h = meeting({ bots: ['p0'], n: 8, caller: 'p2', settings: { engineerCount: 1, engineerChance: 100 } });
    const mem = h.brain('p0').mem;
    mem.proofs.push({ who: 'p1', kind: 'vent', room: 'admin', at: h.g.now, other: null }, { who: 'p3', kind: 'vent', room: 'admin', at: h.g.now, other: null });
    h.brain('p0').book!.gather();
    const caught = odds(h, 'p0', 'p1');
    h.say('p1', 'im engineer');
    h.run(100);
    const excused = odds(h, 'p0', 'p1');
    expect(excused).toBeLessThan(caught);
    h.say('p3', 'im engineer');
    h.run(100);
    expect(odds(h, 'p0', 'p1')).toBeGreaterThan(excused);
  });

  it("don't quote the dead, or call someone alone with a victim when they weren't", () => {
    // Nova, Rex and Echo stood together in Electrical where Pip saw them; then Echo died.
    const h = meeting({ bots: ['p0'], at: { p0: 'electrical', p1: 'electrical', p2: 'electrical', p4: 'electrical', p5: 'electrical' }, caller: 'p3' });
    const book = h.brain('p0').book!;
    h.brain('p0').mem.track.set('p4', h.brain('p0').mem.track.get('p4')!.slice(0, -3));
    const c = book.death('p4', 'electrical', null, h.g.now);
    const why = c.reasons.get('p1');
    expect(why?.k === 'lastWith' && why.alone).not.toBe(true);
    h.say('p2', 'nova sus');
    h.run(100);
    expect(book.reasons('p1').some((r) => r.why.k === 'accused')).toBe(true);
    h.p('p2').alive = false;
    h.p('p2').knownDead = true;
    h.g.markPub();
    h.run(300);
    expect(book.reasons('p1').some((r) => r.why.k === 'accused')).toBe(false);
  });

  it('answer when asked where they were, with the place they really were', () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation' }, caller: 'p2' });
    h.say('p1', 'pip where were you');
    h.run(9000);
    expect(h.lines('p0').some((t) => /nav/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
  });

  it('answer who they saw and where', () => {
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation', p1: 'navigation' }, caller: 'p2' });
    h.say('p2', 'anyone see nova?');
    h.run(9000);
    expect(h.lines('p0').some((t) => /nova/i.test(t) && /nav/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
  });

  it('skip when nobody knows anything', () => {
    const h = meeting({ bots: ['p0', 'p1', 'p2', 'p3', 'p4', 'p6'], roles: { p7: 'impostor' }, n: 8, caller: 'p5', settings: { votingTime: 30 } });
    h.run(60_000, () => h.g.meeting?.stage === 'results');
    const votes = ['p0', 'p1', 'p2', 'p3', 'p4', 'p6'].map((id) => h.p(id).vote);
    expect(votes.filter((v) => v === 'skip').length).toBeGreaterThanOrEqual(5);
  });

  it('vote out a killer one of them saw', () => {
    const h = meeting({ bots: ['p0', 'p1', 'p2'], at: { p3: 'electrical', p5: 'cafeteria', p1: 'navigation', p2: 'navigation' }, kill: ['p5', 'p4'], caller: 'p0', settings: { votingTime: 30 } });
    h.run(60_000, () => h.g.phase === 'ejection');
    expect(h.lines('p0').some((t) => /luna/i.test(t) && /kill/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
    expect(h.g.ejection?.ejectedId).toBe('p5');
  });
});

describe('smart impostors in a meeting', () => {
  it('never say they were in the room where they killed, and tell the same story twice', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const h = meeting({ bots: ['p5'], at: { p5: 'storage', p4: 'electrical' }, kill: ['p5', 'p4'], caller: 'p2', seed });
      h.say('p2', 'body in electrical');
      h.say('p1', 'luna where were you');
      h.run(9000);
      h.say('p3', 'luna where were you');
      h.run(9000);
      for (const t of h.lines('p5')) expect(t).not.toMatch(/(i was|im|was|been|me) (in |at )?(the )?elec/i);
      expect(h.lines('p5').length).toBeGreaterThan(0);
    }
  });

  it('never accuse or vote for a partner nobody suspects', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const h = meeting({ bots: ['p5', 'p6'], roles: { p5: 'impostor', p6: 'impostor' }, n: 8, caller: 'p2', settings: { impostors: 2, votingTime: 30 }, seed });
      h.say('p1', 'rex sus');
      h.run(60_000, () => h.g.meeting?.stage === 'results');
      expect(h.p('p5').vote).not.toBe('p6');
      expect(h.p('p6').vote).not.toBe('p5');
      expect(h.lines('p5').join(' ')).not.toMatch(/taco/i);
      expect(h.lines('p6').join(' ')).not.toMatch(/luna/i);
    }
  });
});

describe('with a language model (a pretend one)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** Let time pass while the pretend network answers. */
  const chatter = async (h: H, ms: number) => {
    for (let t = 0; t < ms; t += 200) {
      h.run(200);
      await new Promise((r) => setImmediate(r));
    }
  };

  it('puts the line in its words, and never sends it anything the bot does not know', async () => {
    vi.stubEnv('BOT_LLM_KEY', 'not-a-real-key');
    const fetch = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'was over in nav the whole time' } }] }) }));
    vi.stubGlobal('fetch', fetch);
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation' }, caller: 'p2' });
    h.say('p1', 'pip where were you');
    await chatter(h, 9000);
    expect(h.lines('p0')).toContain('was over in nav the whole time');
    const asked = fetch.mock.calls.map((c) => c[1].body as string).join('\n');
    expect(asked).toMatch(/nav/i);
    // Who the impostor is, is not something Pip knows.
    expect(asked).not.toMatch(/luna[^.]{0,20}impostor/i);
    expect(asked).toContain('You are a crewmate');
  });

  it('falls back to its own line when the model fails', async () => {
    vi.stubEnv('BOT_LLM_KEY', 'not-a-real-key');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const h = meeting({ bots: ['p0'], at: { p0: 'navigation' }, caller: 'p2' });
    h.say('p1', 'pip where were you');
    await chatter(h, 9000);
    expect(h.lines('p0').some((t) => /nav/i.test(t)), h.lines('p0').join(' | ')).toBe(true);
  });

  it('makes no calls at all without a key', () => {
    vi.stubEnv('BOT_LLM_KEY', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const h = meeting({ bots: ['p0'], caller: 'p2' });
    h.say('p1', 'pip where were you');
    h.run(12_000);
    expect(h.lines('p0').length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});
