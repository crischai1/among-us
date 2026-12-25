import { noise, tone, type AmbientSpec } from './engine';

/** Notes as semitones from A3 (220 Hz). */
const n = (semi: number) => 220 * 2 ** (semi / 12);

export const sfx = {
  click: () => {
    tone({ f: 620, to: 420, dur: 0.06, vol: 0.09, type: 'triangle' });
    noise({ f: 3200, dur: 0.02, vol: 0.05 });
  },
  open: () => {
    noise({ f: 700, to: 2600, dur: 0.13, vol: 0.09, q: 0.8 });
    tone({ f: 330, to: 520, dur: 0.12, vol: 0.05 });
  },
  close: () => noise({ f: 2200, to: 500, dur: 0.12, vol: 0.07, q: 0.8 }),

  taskStep: () => {
    tone({ f: n(15), dur: 0.12, vol: 0.12, type: 'triangle' });
    tone({ f: n(22), at: 0.08, dur: 0.2, vol: 0.12, type: 'triangle' });
  },
  taskDone: () => [12, 16, 19, 26].forEach((s, i) => tone({ f: n(s), at: i * 0.065, dur: 0.3, vol: 0.11, type: 'triangle' })),

  /** surface: how bright the floor sounds, 0 (snow) .. 1 (metal grating). */
  step: (vol: number, pan: number, surface: number) => {
    const wobble = 0.85 + Math.random() * 0.3;
    if (surface < 0.15) {
      noise({ f: 900 * wobble, dur: 0.1, vol: vol * 0.7, q: 0.5, attack: 0.02, pan });
      return;
    }
    noise({ f: (260 + surface * 420) * wobble, dur: 0.055, vol, q: 1.4, pan });
    if (surface > 0.6) tone({ f: 190 * wobble, to: 120, dur: 0.05, vol: vol * 0.35, pan });
  },

  kill: () => {
    noise({ f: 5200, to: 900, dur: 0.16, vol: 0.32, q: 2.5 });
    noise({ at: 0.09, filter: 'lowpass', f: 420, to: 70, dur: 0.35, vol: 0.55 });
    tone({ at: 0.09, f: 120, to: 38, dur: 0.5, vol: 0.45 });
  },
  killed: () => {
    sfx.kill();
    [0, 1, 6].forEach((s) => tone({ at: 0.25, f: n(s - 12), to: n(s - 15), dur: 1.9, vol: 0.13, type: 'sawtooth', attack: 0.05 }));
    tone({ at: 0.25, f: 55, to: 30, dur: 2, vol: 0.4 });
  },
  bodyFound: () => {
    for (let i = 0; i < 3; i++) {
      tone({ at: i * 0.26, f: n(-2), to: n(-7), dur: 0.24, vol: 0.2, type: 'sawtooth' });
      tone({ at: i * 0.26, f: n(4), to: n(-1), dur: 0.24, vol: 0.13, type: 'square' });
    }
    tone({ f: 62, to: 40, dur: 1.2, vol: 0.4 });
  },
  emergency: () => {
    for (let i = 0; i < 4; i++) {
      tone({ at: i * 0.21, f: n(i % 2 ? 7 : 12), dur: 0.19, vol: 0.14, type: 'square' });
    }
    noise({ filter: 'lowpass', f: 900, to: 120, dur: 0.4, vol: 0.3 });
  },
  /** One pulse of the critical-sabotage alarm; `urgency` 0..1 raises the pitch. */
  alarm: (urgency: number) => {
    tone({ f: n(-3 + urgency * 5), to: n(2 + urgency * 5), dur: 0.42, vol: 0.075, type: 'sawtooth', attack: 0.04 });
    tone({ f: n(-15), dur: 0.42, vol: 0.12, type: 'triangle', attack: 0.04 });
  },
  sabotage: () => {
    tone({ f: 300, to: 48, dur: 0.75, vol: 0.2, type: 'sawtooth' });
    noise({ filter: 'lowpass', f: 1800, to: 90, dur: 0.7, vol: 0.22 });
  },
  fixed: () => [7, 12, 19].forEach((s, i) => tone({ f: n(s), at: i * 0.09, dur: 0.35, vol: 0.11, type: 'triangle' })),
  vent: (vol: number, pan: number) => {
    noise({ f: 1700, to: 500, dur: 0.13, vol: vol * 0.7, q: 5, pan });
    tone({ at: 0.09, f: 210, to: 95, dur: 0.17, vol: vol * 0.7, type: 'square', pan });
  },
  shift: (vol: number, pan: number) => {
    for (let i = 0; i < 7; i++) tone({ at: i * 0.05, f: n(5 + i * 4), to: n(11 + i * 4), dur: 0.16, vol: vol * 0.3, pan });
  },
  door: (vol: number, pan: number) => {
    noise({ f: 500, to: 1500, dur: 0.17, vol: vol * 0.5, q: 2, pan });
    tone({ at: 0.15, f: 105, to: 48, dur: 0.24, vol, pan });
    noise({ at: 0.15, filter: 'lowpass', f: 700, to: 100, dur: 0.14, vol: vol * 0.8, pan });
  },

  chat: () => {
    tone({ f: n(19), dur: 0.05, vol: 0.05 });
    tone({ f: n(24), at: 0.045, dur: 0.08, vol: 0.05 });
  },
  vote: () => {
    tone({ f: 240, to: 160, dur: 0.09, vol: 0.18, type: 'square' });
    noise({ f: 1300, dur: 0.04, vol: 0.12 });
  },
  tick: () => tone({ f: 940, dur: 0.04, vol: 0.07, type: 'square' }),
  typing: () => noise({ f: 2600, dur: 0.018, vol: 0.07, q: 3 }),

  roleCrew: () => {
    [0, 7, 12, 16].forEach((s, i) => tone({ f: n(s), at: i * 0.05, dur: 2.2, vol: 0.075, type: 'triangle', attack: 0.3 }));
    tone({ f: n(-12), dur: 2.4, vol: 0.16, attack: 0.1 });
  },
  roleImpostor: () => {
    [-12, -11, -6].forEach((s) => tone({ f: n(s), to: n(s - 1), dur: 2.6, vol: 0.09, type: 'sawtooth', attack: 0.12 }));
    tone({ f: 58, to: 36, dur: 2.6, vol: 0.45 });
    noise({ filter: 'lowpass', f: 200, to: 1100, dur: 1.1, vol: 0.13, attack: 0.9 });
  },
  eject: () => noise({ filter: 'bandpass', f: 260, to: 1500, dur: 2.8, vol: 0.13, q: 0.7, attack: 1.2 }),
  victory: () => {
    [0, 4, 7, 12, 16, 19].forEach((s, i) => tone({ f: n(s), at: i * 0.1, dur: 1.1, vol: 0.1, type: 'triangle' }));
    [0, 7, 12, 16].forEach((s) => tone({ f: n(s), at: 0.65, dur: 2.4, vol: 0.07, type: 'triangle', attack: 0.08 }));
  },
  defeat: () => [3, 0, -4, -9].forEach((s, i) => tone({ f: n(s), to: n(s - 0.4), at: i * 0.28, dur: 1.3, vol: 0.11, type: 'sawtooth', attack: 0.03 })),
};

/** Room tone per place, tuned so each map has its own mood. */
export const AMBIENT: Record<'lobby' | 'skeld' | 'mira' | 'polus', AmbientSpec> = {
  lobby: { hums: [55, 82.4, 110], humVol: 0.028, airFreq: 320, airVol: 0.022, sway: 0.09 },
  skeld: { hums: [49, 73.4, 98.3], humVol: 0.035, airFreq: 240, airVol: 0.03, sway: 0.07 },
  mira: { hums: [65.4, 98], humVol: 0.018, airFreq: 620, airVol: 0.026, sway: 0.13 },
  polus: { hums: [41.2, 61.7], humVol: 0.026, airFreq: 850, airVol: 0.04, sway: 0.16 },
};
