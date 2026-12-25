/**
 * A small synthesizer: every sound is built from oscillators and filtered
 * noise at play time, so there are no audio files to load.
 */

const PREF = 'au:volume';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let ambientBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let volume = readVolume();
const listeners = new Set<() => void>();

function readVolume(): number {
  try {
    const v = localStorage.getItem(PREF);
    return v === null ? 0.7 : Math.min(1, Math.max(0, Number(v) || 0));
  } catch {
    return 0.7;
  }
}

export const getVolume = (): number => volume;

export function setVolume(v: number): void {
  volume = v;
  try {
    localStorage.setItem(PREF, String(v));
  } catch {
    /* storage unavailable */
  }
  if (ctx && master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.03);
  listeners.forEach((l) => l());
}

export function onVolume(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Browsers only allow audio after a gesture; call this from one. */
export function unlockAudio(): void {
  if (typeof AudioContext === 'undefined') return;
  if (!ctx) {
    ctx = new AudioContext();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(limiter).connect(ctx.destination);
    ambientBus = ctx.createGain();
    ambientBus.gain.value = 1;
    ambientBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

export function installAudioUnlock(): void {
  const go = () => unlockAudio();
  window.addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });
}

const ready = (): boolean => !!ctx && ctx.state === 'running' && volume > 0;

function output(pan: number): AudioNode {
  if (!pan || !ctx!.createStereoPanner) return master!;
  const p = ctx!.createStereoPanner();
  p.pan.value = Math.min(1, Math.max(-1, pan));
  p.connect(master!);
  return p;
}

export interface Tone {
  /** Start frequency, and where it glides to. */
  f: number;
  to?: number;
  /** Seconds from now, and length. */
  at?: number;
  dur: number;
  vol?: number;
  type?: OscillatorType;
  attack?: number;
  pan?: number;
}

export function tone({ f, to, at = 0, dur, vol = 0.2, type = 'sine', attack = 0.005, pan = 0 }: Tone): void {
  if (!ready()) return;
  const t = ctx!.currentTime + at;
  const o = ctx!.createOscillator();
  const g = ctx!.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(output(pan));
  o.start(t);
  o.stop(t + dur + 0.02);
}

export interface Noise {
  at?: number;
  dur: number;
  vol?: number;
  filter?: BiquadFilterType;
  f: number;
  to?: number;
  q?: number;
  attack?: number;
  pan?: number;
}

export function noise({ at = 0, dur, vol = 0.2, filter = 'bandpass', f, to, q = 1, attack = 0.003, pan = 0 }: Noise): void {
  if (!ready()) return;
  const t = ctx!.currentTime + at;
  const s = ctx!.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const b = ctx!.createBiquadFilter();
  b.type = filter;
  b.Q.value = q;
  b.frequency.setValueAtTime(f, t);
  if (to) b.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx!.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(b).connect(g).connect(output(pan));
  s.start(t, Math.random() * 1.5);
  s.stop(t + dur + 0.02);
}

/** A bed of low hum and filtered air that plays until stopped. */
export interface AmbientSpec {
  hums: number[];
  humVol: number;
  airFreq: number;
  airVol: number;
  /** How slowly the air swells, in Hz. */
  sway: number;
}

let stopAmbient: (() => void) | null = null;

/** Returns false if audio isn't running yet, so the caller can try again. */
export function playAmbient(spec: AmbientSpec | null): boolean {
  if (!ctx || ctx.state !== 'running') return false;
  stopAmbient?.();
  stopAmbient = null;
  if (!spec) return true;
  const c = ctx;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, c.currentTime);
  g.gain.linearRampToValueAtTime(1, c.currentTime + 2.5);
  g.connect(ambientBus!);
  const nodes: AudioScheduledSourceNode[] = [];
  spec.hums.forEach((f, i) => {
    const o = c.createOscillator();
    o.type = i ? 'sine' : 'triangle';
    o.frequency.value = f;
    o.detune.value = i * 5;
    const og = c.createGain();
    og.gain.value = spec.humVol / (i + 1);
    o.connect(og).connect(g);
    nodes.push(o);
  });
  const air = c.createBufferSource();
  air.buffer = noiseBuf;
  air.loop = true;
  const bf = c.createBiquadFilter();
  bf.type = 'lowpass';
  bf.frequency.value = spec.airFreq;
  const ag = c.createGain();
  ag.gain.value = spec.airVol;
  const lfo = c.createOscillator();
  lfo.frequency.value = spec.sway;
  const lg = c.createGain();
  lg.gain.value = spec.airVol * 0.6;
  lfo.connect(lg).connect(ag.gain);
  air.connect(bf).connect(ag).connect(g);
  nodes.push(air, lfo);
  nodes.forEach((n) => n.start());
  stopAmbient = () => {
    g.gain.cancelScheduledValues(c.currentTime);
    g.gain.setTargetAtTime(0.0001, c.currentTime, 0.4);
    nodes.forEach((n) => n.stop(c.currentTime + 2));
  };
  return true;
}
