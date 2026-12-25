import { colorOf } from '../../shared/colors';
import { hatOf } from '../../shared/cosmetics';
import * as art from '../../shared/crewArt';

interface Props {
  color: number;
  /** Index into HATS. */
  hat?: number;
  size?: number;
  dead?: boolean;
  ghost?: boolean;
  facing?: 1 | -1;
  className?: string;
  style?: React.CSSProperties;
}

const BACK_LEG = art.legPath(art.BACK_HIP, art.BACK_FOOT);
const FRONT_LEG = art.legPath(art.FRONT_HIP, art.FRONT_FOOT);

/** SVG crewmate for menus, meeting cards and cutscenes (matches the canvas drawing). */
export function CrewmateSvg({ color, hat = 0, size = 48, dead, ghost, facing = 1, className, style }: Props) {
  const c = colorOf(color);
  const tones = art.tonesOf(c);
  const outline = (d: string) => <path d={d} strokeWidth={art.BODY_LINE} />;
  const parts = (list: readonly art.CrewPart[]) => list.map((p) => <path key={p.d} d={p.d} fill={tones[p.fill]} stroke="none" />);
  /** The body and legs, each outlined beneath the fills it joins, so they read as one shape. */
  const standing = (d: string, lit: readonly art.CrewPart[]) => (
    <>
      {outline(BACK_LEG)}
      {outline(d)}
      <path d={BACK_LEG} fill={tones.shadow} stroke="none" />
      {outline(FRONT_LEG)}
      <path d={d} fill={tones.shadow} stroke="none" />
      {parts(lit)}
      <path d={FRONT_LEG} fill={tones.body} stroke="none" />
      <path d={art.FOOT_SHADE} transform={`translate(${art.FRONT_FOOT.x} ${art.FRONT_FOOT.y})`} fill={tones.shadow} stroke="none" />
    </>
  );
  return (
    <svg
      width={size}
      height={size * 1.1}
      viewBox="-22 -44 44 48"
      className={className}
      style={{ transform: facing === -1 ? 'scaleX(-1)' : undefined, opacity: ghost ? 0.55 : 1, overflow: 'visible', ...style }}
      aria-hidden
    >
      <g stroke={art.OUTLINE} strokeWidth={2.4} strokeLinejoin="round">
        {dead ? (
          <>
            {outline(art.PACK_STUB)}
            <path d={art.PACK_STUB} fill={tones.shadow} stroke="none" />
            {standing(art.TORSO, [{ d: art.TORSO_LIT, fill: 'body' }])}
            <ellipse cx={1} cy={art.CUT - 0.5} rx={10.5} ry={2.8} fill={art.FLESH} stroke={art.FLESH_LINE} strokeWidth={1.2} />
            <g transform={`translate(${art.BONE_X} ${art.CUT}) rotate(${(art.BONE_TILT * 180) / Math.PI})`}>
              {outline(art.BONE)}
              <path d={art.BONE} fill={art.BONE_FILL} stroke="none" />
            </g>
          </>
        ) : (
          <>
            {outline(art.PACK)}
            <path d={art.PACK} fill={tones.shadow} stroke="none" />
            {parts(art.PACK_PARTS)}
            {ghost ? (
              <>
                {outline(art.GHOST_BODY)}
                <path d={art.GHOST_BODY} fill={tones.body} stroke="none" />
                {parts(art.GHOST_PARTS)}
              </>
            ) : (
              standing(art.BODY, art.BODY_PARTS)
            )}
            {outline(art.VISOR)}
            {art.VISOR_PARTS.map((p) => (
              <path key={p.d} d={p.d} fill={p.fill} stroke="none" />
            ))}
            {hatOf(hat).parts.map((p, i) => (
              <path
                key={i}
                d={p.d}
                fill={p.fill === 'body' ? c.body : p.fill === 'shadow' ? c.shadow : p.fill}
                stroke={p.stroke}
                strokeWidth={p.width}
                strokeLinecap="round"
              />
            ))}
          </>
        )}
      </g>
    </svg>
  );
}
