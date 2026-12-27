import type { PlayerColor } from '../../shared/colors';
import { hatOf } from '../../shared/cosmetics';
import * as art from '../../shared/crewArt';
import type { CrewPart, CrewTones, LegPose } from '../../shared/crewArt';

export interface CrewOpts {
  facing?: 1 | -1;
  /** Walk cycle phase (radians), advanced by distance travelled. */
  walk?: number;
  /** Walk blend 0 (standing) .. 1 (full stride); eases in and out. */
  amp?: number;
  ghost?: boolean;
  alpha?: number;
  scale?: number;
  /** Draw the whole shape in this one colour (used to build outlines). */
  silhouette?: string;
  /** Index into HATS. */
  hat?: number;
}

const { OUTLINE, CUT } = art;
const HAT_LINE = 2.4;

const paths = new Map<string, Path2D>();
function pathOf(d: string): Path2D {
  let path = paths.get(d);
  if (!path) paths.set(d, (path = new Path2D(d)));
  return path;
}

function fill(ctx: CanvasRenderingContext2D, d: string, style: string): void {
  ctx.fillStyle = style;
  ctx.fill(pathOf(d));
}

function outline(ctx: CanvasRenderingContext2D, d: string | Path2D, silhouette?: string): void {
  ctx.lineWidth = art.BODY_LINE;
  ctx.strokeStyle = silhouette ?? OUTLINE;
  ctx.stroke(typeof d === 'string' ? pathOf(d) : d);
}

/** Fill a shape and its shading; with a silhouette, just the shape. */
function shaded(ctx: CanvasRenderingContext2D, d: string, base: string, parts: readonly CrewPart[], tones: CrewTones, silhouette?: string): void {
  fill(ctx, d, silhouette ?? base);
  if (!silhouette) for (const p of parts) fill(ctx, p.d, tones[p.fill]);
}

/** The near leg, filled and shaded along the sole. */
function fillFrontLeg(ctx: CanvasRenderingContext2D, leg: Path2D, foot: LegPose, tones: CrewTones, silhouette?: string): void {
  ctx.fillStyle = silhouette ?? tones.body;
  ctx.fill(leg);
  if (silhouette) return;
  ctx.save();
  ctx.translate(foot.x, foot.y);
  ctx.rotate(foot.tilt);
  fill(ctx, art.FOOT_SHADE, tones.shadow);
  ctx.restore();
}

function visor(ctx: CanvasRenderingContext2D, silhouette?: string): void {
  outline(ctx, art.VISOR, silhouette);
  if (silhouette) fill(ctx, art.VISOR, silhouette);
  else for (const p of art.VISOR_PARTS) fill(ctx, p.d, p.fill);
}

function drawHat(ctx: CanvasRenderingContext2D, hat: number | undefined, color: PlayerColor, silhouette?: string): void {
  if (!hat) return;
  for (const part of hatOf(hat).parts) {
    const path = pathOf(part.d);
    if (part.fill !== 'none') {
      ctx.fillStyle = silhouette ?? (part.fill === 'body' ? color.body : part.fill === 'shadow' ? color.shadow : part.fill);
      ctx.fill(path);
    }
    if (part.stroke === 'none') continue;
    ctx.save();
    ctx.lineWidth = part.width ?? HAT_LINE;
    ctx.lineCap = 'round';
    ctx.strokeStyle = silhouette ?? part.stroke ?? OUTLINE;
    ctx.stroke(path);
    ctx.restore();
  }
}

/** The part of a ghost's sprite, in crewmate units: room for the tallest hat and the tail. */
const GHOST_BOX = { x: -26, y: -66, w: 52, h: 72 };
let ghostSprite: CanvasRenderingContext2D | null = null;

/** A ghost: painted solid off screen, then blended once so its layers don't show through each other. */
function drawGhost(ctx: CanvasRenderingContext2D, color: PlayerColor, hat?: number): void {
  const g = (ghostSprite ??= document.createElement('canvas').getContext('2d')!);
  const m = ctx.getTransform();
  const k = Math.hypot(m.a, m.b) || 1;
  const { x, y, w, h } = GHOST_BOX;
  const cw = Math.ceil(w * k);
  const ch = Math.ceil(h * k);
  // Only ever grow the canvas: resizing it for every ghost would be slow.
  if (g.canvas.width < cw) g.canvas.width = cw;
  if (g.canvas.height < ch) g.canvas.height = ch;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(k, 0, 0, k, -x * k, -y * k);
  g.lineJoin = 'round';

  const t = performance.now() / 300;
  const tones = art.tonesOf(color);
  outline(g, art.PACK);
  shaded(g, art.PACK, tones.shadow, art.PACK_PARTS, tones);
  // body with a wavy tail
  const body = new Path2D();
  body.moveTo(-11, -6);
  body.lineTo(-11, -25);
  body.bezierCurveTo(-11, -41, 13, -41, 13, -25);
  body.lineTo(13, -6);
  for (let i = 0; i < 4; i++) {
    const px = 13 - i * 6;
    body.quadraticCurveTo(px - 3, -2 + Math.sin(t * 2 + i) * 3 + (i % 2 ? 4 : -2), px - 6, -6);
  }
  body.closePath();
  g.lineWidth = art.BODY_LINE;
  g.strokeStyle = OUTLINE;
  g.stroke(body);
  g.fillStyle = tones.body;
  g.fill(body);
  g.save();
  g.clip(body);
  for (const p of art.GHOST_PARTS) fill(g, p.d, tones[p.fill]);
  g.restore();
  visor(g);
  drawHat(g, hat, color);

  ctx.globalAlpha *= 0.55;
  ctx.drawImage(g.canvas, 0, 0, cw, ch, x, y + Math.sin(t) * 2 - 6, cw / k, ch / k);
}

/** Draw a crewmate with feet at (x, y). About 40 units tall at scale 1. */
export function drawCrewmate(ctx: CanvasRenderingContext2D, x: number, y: number, color: PlayerColor, o: CrewOpts = {}): void {
  const facing = o.facing ?? 1;
  const scale = o.scale ?? 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * facing, scale);
  ctx.globalAlpha *= o.alpha ?? 1;
  ctx.lineJoin = 'round';
  const sil = o.silhouette;
  const tones = art.tonesOf(color);

  if (o.ghost) {
    drawGhost(ctx, color, o.hat);
    ctx.restore();
    return;
  }

  const amp = o.amp ?? 0;
  const p = o.walk ?? 0;
  const sn = Math.sin(p);
  const cs = Math.cos(p);
  // Front leg is ahead when sin > 0 and swinging forward (in the air) when cos > 0.
  const stride = sn * 5.5 * amp;
  const frontLift = Math.max(0, cs) * 3.8 * amp;
  const backLift = Math.max(0, -cs) * 3.8 * amp;
  // Body is highest as the legs pass each other, lowest at full stride.
  const bob = -(1 - Math.abs(sn)) * 2.2 * amp;
  const lean = 0.09 * amp;
  const stretch = (1 - Math.abs(sn)) * 0.035 * amp;
  const breathe = (1 - amp) * Math.sin(performance.now() / 650) * 0.015;
  const packSway = -Math.sin(p * 2 + 0.6) * 0.9 * amp;

  // ground shadow
  if (!sil) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(1, 0, 14 - amp * Math.abs(sn) * 1.5, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const upper = (draw: () => void) => {
    ctx.save();
    ctx.translate(0, bob - 8);
    ctx.rotate(lean);
    ctx.scale(1, 1 + stretch + breathe);
    ctx.translate(0, 8);
    draw();
    ctx.restore();
  };
  // Same transform as `upper`, for the tops of the legs.
  const cosL = Math.cos(lean);
  const sinL = Math.sin(lean);
  const sy = 1 + stretch + breathe;
  const toGround = (px: number, py: number) => [cosL * px - sinL * sy * (py + 8), bob - 8 + sinL * px + cosL * sy * (py + 8)] as const;
  const backFoot = { x: art.BACK_FOOT.x - stride * 1.05, y: -backLift, tilt: stride * 0.05 };
  const frontFoot = { x: art.FRONT_FOOT.x + stride * 1.05, y: -frontLift, tilt: -stride * 0.05 };
  const backLeg = new Path2D(art.legPath(art.BACK_HIP, backFoot, toGround));
  const frontLeg = new Path2D(art.legPath(art.FRONT_HIP, frontFoot, toGround));

  // Each part's outline goes under the fills of the parts it joins, so the body and legs read as one shape.
  outline(ctx, backLeg, sil);
  upper(() => {
    ctx.save();
    ctx.translate(packSway, 0);
    outline(ctx, art.PACK, sil);
    shaded(ctx, art.PACK, tones.shadow, art.PACK_PARTS, tones, sil);
    ctx.restore();
    outline(ctx, art.BODY, sil);
  });
  ctx.fillStyle = sil ?? tones.shadow;
  ctx.fill(backLeg);
  outline(ctx, frontLeg, sil);
  upper(() => shaded(ctx, art.BODY, tones.shadow, art.BODY_PARTS, tones, sil));
  fillFrontLeg(ctx, frontLeg, frontFoot, tones, sil);
  upper(() => {
    visor(ctx, sil);
    drawHat(ctx, o.hat, color, sil);
  });
  ctx.restore();
}

const KILL_OUTLINE = '#ff1f1f';
const OUTLINE_DIRS = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * Math.PI * 2), Math.sin((i / 8) * Math.PI * 2)]);

/** Solid red outline around a crewmate (the impostor's kill target); draw it just before the crewmate. */
export function drawKillOutline(ctx: CanvasRenderingContext2D, x: number, y: number, color: PlayerColor, o: CrewOpts = {}): void {
  for (const [dx, dy] of OUTLINE_DIRS) drawCrewmate(ctx, x + dx * 2.6, y + dy * 2.6, color, { ...o, silhouette: KILL_OUTLINE });
}

/** The victim stands for a moment, then the top half topples off. */
const STAND_MS = 300;
const FALL_MS = 1000;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Ease out with a little overshoot, for the bone popping up. */
const easeOutBack = (k: number) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;

/** The lower half left on the floor: legs, torso up to a jagged cut, and a bone (scaled by `bone`). */
function lowerHalf(ctx: CanvasRenderingContext2D, color: PlayerColor, bone: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(1, 0, 14, 3.8, 0, 0, Math.PI * 2);
  ctx.fill();
  const tones = art.tonesOf(color);
  const backLeg = pathOf(art.legPath(art.BACK_HIP, art.BACK_FOOT));
  const frontLeg = pathOf(art.legPath(art.FRONT_HIP, art.FRONT_FOOT));
  outline(ctx, backLeg);
  outline(ctx, art.PACK_STUB);
  fill(ctx, art.PACK_STUB, tones.shadow);
  outline(ctx, art.TORSO);
  ctx.fillStyle = tones.shadow;
  ctx.fill(backLeg);
  outline(ctx, frontLeg);
  fill(ctx, art.TORSO, tones.shadow);
  fill(ctx, art.TORSO_LIT, tones.body);
  fillFrontLeg(ctx, frontLeg, art.FRONT_FOOT, tones);
  // cut surface
  ctx.beginPath();
  ctx.ellipse(1, CUT - 0.5, 10.5, 2.8, 0, 0, Math.PI * 2);
  ctx.fillStyle = art.FLESH;
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = art.FLESH_LINE;
  ctx.stroke();
  if (bone > 0) {
    ctx.save();
    ctx.translate(art.BONE_X, CUT);
    ctx.rotate(art.BONE_TILT);
    ctx.scale(bone, bone);
    outline(ctx, art.BONE);
    fill(ctx, art.BONE, art.BONE_FILL);
    ctx.restore();
  }
}

/**
 * A dead body. For the first moments after the kill (ageMs since death) the
 * victim stands, then the top half topples backwards and fades as the bone
 * pops out; after that only the lower half remains.
 */
export function drawBody(ctx: CanvasRenderingContext2D, x: number, y: number, color: PlayerColor, ageMs = Infinity, hat = 0): void {
  if (ageMs < STAND_MS) {
    drawCrewmate(ctx, x + Math.sin(ageMs / 16) * 1.4, y, color, { hat });
    return;
  }
  const k = clamp01((ageMs - STAND_MS) / FALL_MS);
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  lowerHalf(ctx, color, easeOutBack(clamp01((k - 0.25) / 0.4)));
  if (k < 1) {
    // Top half: tips back around the rear of the cut, speeding up as it falls, then fades.
    const fall = k * k;
    ctx.save();
    ctx.globalAlpha *= 1 - clamp01((k - 0.7) / 0.3);
    ctx.translate(-11 - fall * 8, CUT + fall * 14);
    ctx.rotate(-1.8 * fall);
    ctx.translate(11, -CUT);
    ctx.beginPath();
    ctx.rect(-40, -80, 80, 80 + CUT);
    ctx.clip();
    drawCrewmate(ctx, 0, 0, color, { hat });
    ctx.restore();
  }
  ctx.restore();
}

export function drawNameTag(ctx: CanvasRenderingContext2D, x: number, y: number, name: string, color: string, scale = 1): void {
  ctx.save();
  ctx.font = `600 ${Math.round(12 * scale)}px "Trebuchet MS", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(name, x, y);
  ctx.fillStyle = color;
  ctx.fillText(name, x, y);
  ctx.restore();
}
