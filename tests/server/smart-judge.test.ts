import { describe, expect, it } from 'vitest';
import { Judge } from '../../server/bots/smart/judge';

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('the judge', () => {
  it('starts from the numbers alone', () => {
    const j = new Judge(ids, 2);
    for (const id of ids) expect(j.p(id)).toBeCloseTo(1 / 3);
    expect(j.base).toBeCloseTo(1 / 3);
  });

  it('always adds up to the number of impostors', () => {
    const j = new Judge(ids, 2);
    j.lean('x', 'a', 5);
    j.lean('y', 'b', 0.2);
    j.note('z', (imp) => (imp('c') || imp('d') ? 1 : 0.1));
    expect(ids.reduce((s, id) => s + j.p(id), 0)).toBeCloseTo(2);
  });

  it('clearing some makes the rest look worse', () => {
    const j = new Judge(ids, 1);
    for (const id of ['a', 'b', 'c', 'd']) j.settle(id, false);
    expect(j.p('a')).toBeLessThan(0.01);
    expect(j.p('e')).toBeCloseTo(0.5, 1);
  });

  it('"one of you two is lying" points at both, and clearing one settles the other', () => {
    const j = new Judge(ids, 1);
    j.note('clash', (imp) => (imp('a') || imp('b') ? 1 : 0.02));
    expect(j.p('a')).toBeGreaterThan(0.4);
    expect(j.p('b')).toBeCloseTo(j.p('a'));
    expect(j.p('c')).toBeLessThan(0.1);
    j.settle('a', false);
    expect(j.p('b')).toBeGreaterThan(0.85);
  });

  it('the same key replaces what was there, and can be taken back', () => {
    const j = new Judge(ids, 1);
    j.lean('x', 'a', 50);
    j.lean('x', 'a', 2);
    expect(j.p('a')).toBeCloseTo(2 / 7);
    j.forget('x');
    expect(j.p('a')).toBeCloseTo(1 / 6);
  });

  it('tells how much each thing counts', () => {
    const j = new Judge(ids, 1);
    j.lean('big', 'a', 20);
    j.lean('small', 'a', 1.2);
    expect(j.weight('big', 'a')).toBeGreaterThan(j.weight('small', 'a'));
    expect(j.weight('small', 'a')).toBeGreaterThan(0);
    expect(j.weight('nothing', 'a')).toBe(0);
  });

  it('copes with everyone or no one being an impostor', () => {
    expect(new Judge(ids, 0).p('a')).toBe(0);
    expect(new Judge(['a'], 3).p('a')).toBe(1);
    expect(new Judge([], 1).p('a')).toBe(0);
  });
});
