/** Decides what plays when, by watching game state rather than being called from every component. */
import { CRITICAL_SABOTAGES, F_GHOST, isImpostorRole, type GameEvent } from '../../shared/types';
import type { FloorKind } from '../../shared/map/types';
import { serverNow } from '../net/clock';
import { useGame } from '../store/game';
import { useSession } from '../store/session';
import { world } from '../world/world';
import { installAudioUnlock, playAmbient } from './engine';
import { AMBIENT, sfx } from './sfx';

/** Radians of walk cycle per footfall. */
const STEP_PHASE = Math.PI;
const HEARING = 420;

const SURFACE: Partial<Record<FloorKind, number>> = { grate: 1, metal: 0.8, pad: 0.75, dark: 0.7, balcony: 0.7, carpet: 0.2, greenhouse: 0.25, snow: 0 };
const surfaceCache = new Map<string, number>();

function surfaceAt(x: number, y: number): number {
  const { map } = world;
  const id = map.roomAt(x, y);
  const key = `${map.def.id}:${id ?? ''}`;
  let v = surfaceCache.get(key);
  if (v === undefined) {
    const floor = id ? map.rooms.get(id)?.floor : map.def.theme.hall;
    v = (floor && SURFACE[floor]) ?? 0.5;
    surfaceCache.set(key, v);
  }
  return v;
}

/** Volume (0..1) and pan for something at a world point, as heard by us. */
function heard(x: number, y: number): { vol: number; pan: number } {
  const dx = x - world.self.x;
  const d = Math.hypot(dx, y - world.self.y);
  return { vol: Math.max(0, 1 - d / HEARING) ** 1.5, pan: dx / HEARING };
}

const lastStep = new Map<number, number>();

/** Called every frame: footsteps follow the walk animation, so they land with the feet. */
export function updateFootsteps(): void {
  const s = world.self;
  const footfall = (key: number, walk: number, moving: boolean, x: number, y: number, base: number) => {
    const phase = Math.floor(walk / STEP_PHASE);
    const prev = lastStep.get(key);
    lastStep.set(key, phase);
    if (prev === undefined || prev === phase || !moving) return;
    const { vol, pan } = heard(x, y);
    if (vol > 0.03) sfx.step(base * vol, pan * 0.7, surfaceAt(x, y));
  };
  if (!(s.flags & F_GHOST)) footfall(-1, s.walk, s.moving, s.x, s.y, 0.11);
  for (const e of world.ents.values()) {
    if (!(e.flags & F_GHOST) && e.alpha > 0.5) footfall(e.eid, e.walk, e.moving, e.x, e.y, 0.06);
  }
  if (lastStep.size > 60) lastStep.clear();
}

export function onGameEvent(ev: GameEvent): void {
  switch (ev.k) {
    case 'killed':
      return sfx.killed();
    case 'meeting':
      return ev.kind === 'report' ? sfx.bodyFound() : sfx.emergency();
    case 'voted':
      return sfx.vote();
    case 'chat':
      if (ev.fromId !== useSession.getState().selfId) sfx.chat();
      return;
    case 'vent':
    case 'shift': {
      const { vol, pan } = heard(ev.x, ev.y);
      return sfx[ev.k](0.05 + vol * 0.25, pan);
    }
    default:
  }
}

function doorSounds(prev: readonly string[], next: readonly string[]): void {
  let vol = 0;
  let pan = 0;
  for (const [from, to] of [[prev, next], [next, prev]]) {
    for (const id of to) {
      if (from.includes(id)) continue;
      const seg = world.map.doors.get(id)?.seg;
      if (!seg) continue;
      const h = heard((seg.x1 + seg.x2) / 2, (seg.y1 + seg.y2) / 2);
      if (h.vol > vol) ({ vol, pan } = h);
    }
  }
  if (vol > 0.04) sfx.door(vol * 0.3, pan);
}

let installed = false;

export function installAudio(): void {
  if (installed) return;
  installed = true;
  installAudioUnlock();

  // Every button clicks, without each one having to ask.
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest?.('button');
    if (b && !b.disabled && !b.classList.contains('action')) sfx.click();
  });

  let phaseAt = 0;
  useGame.subscribe((s, p) => {
    const a = s.pub;
    const b = p.pub;
    if (a !== b && a) {
      if (a.phase !== b?.phase) {
        phaseAt = serverNow();
        if (a.phase === 'ejection') sfx.eject();
        if (a.phase === 'gameover' && a.gameOver) {
          const mine = a.gameOver.roles[useSession.getState().selfId ?? ''];
          const won = !!mine && (a.gameOver.winner === 'impostors') === isImpostorRole(mine);
          setTimeout(won ? sfx.victory : sfx.defeat, 250);
        }
      }
      if (b && a.phase === 'playing') {
        if (a.sabotage && a.sabotage.startedAt !== b.sabotage?.startedAt) {
          sfx.sabotage();
        }
        if (!a.sabotage && b.sabotage && b.phase === 'playing') sfx.fixed();
        doorSounds(Object.keys(b.doors), Object.keys(a.doors));
      }
    }
    if (s.priv && p.priv && s.priv !== p.priv) {
      const steps = (tasks: { step: number; done: boolean }[]) => tasks.reduce((n, t) => n + t.step + (t.done ? 1 : 0), 0);
      const finished = (tasks: { done: boolean }[]) => tasks.filter((t) => t.done).length;
      if (s.priv.tasks.length === p.priv.tasks.length) {
        if (finished(s.priv.tasks) > finished(p.priv.tasks)) sfx.taskDone();
        else if (steps(s.priv.tasks) > steps(p.priv.tasks)) sfx.taskStep();
      }
      // Our own cooldown resetting mid-round (not as a round begins) means our kill landed.
      if (serverNow() - phaseAt > 600 && s.pub?.phase === 'playing' && p.pub?.phase === 'playing' && s.priv.killReadyAt > p.priv.killReadyAt && serverNow() >= p.priv.killReadyAt) {
        sfx.kill();
      }
    }
    if (s.overlay !== p.overlay) {
      if (s.overlay && !p.overlay) sfx.open();
      else if (!s.overlay && p.overlay) sfx.close();
    }
  });

  let place: string | null = null;
  let nextAlarm = 0;
  let lastTick = -1;
  setInterval(() => {
    const want = useSession.getState().room ? world.mapId : 'lobby';
    if (want !== place && playAmbient(AMBIENT[want])) place = want;

    const pub = useGame.getState().pub;
    const now = serverNow();
    const sab = pub?.phase === 'playing' ? pub.sabotage : null;
    if (sab?.endsAt && CRITICAL_SABOTAGES.includes(sab.kind) && now >= nextAlarm) {
      const left = Math.max(0, sab.endsAt - now);
      sfx.alarm(1 - Math.min(1, left / 30_000));
      nextAlarm = now + (left < 10_000 ? 620 : 1100);
    }
    const m = pub?.meeting;
    if (pub?.phase === 'meeting' && m?.stage === 'voting') {
      const left = Math.ceil((m.endsAt - now) / 1000);
      if (left > 0 && left <= 10 && left !== lastTick) sfx.tick();
      lastTick = left;
    }
  }, 100);
}
