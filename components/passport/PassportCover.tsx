import { FOIL_CENTRE, foilRings } from '@/components/passport/print'
import { TALLY_DARK_GROUND, TALLY_STROKES, TALLY_STROKE_WIDTH } from '@/lib/brand/tally'

/**
 * The closed booklet as the server sends it: the cover `buildCover` (pages.ts) draws, with what lies around it, where and as large as
 * the engine will put it. It is on the screen before any script runs; the engine then takes its place with one that opens.
 */
export function PassportCover({ name }: { name: string }) {
  const ring = <><circle r={FOIL_CENTRE.outer} strokeWidth={1.5} /><circle r={FOIL_CENTRE.inner} strokeWidth={1.5} /></>
  return (
    <div className="pb-shape" data-cover="" aria-hidden="true">
      <span className="pb-floor" /><span className="pb-spine" />
      <span className="pb-cover">
        <span className="pb-foil pb-issuer">Show Tracker</span>
        <svg viewBox="-88 -88 176 176">
          <defs><path id="pb-foil-rings" strokeWidth={0.7} d={foilRings()} /></defs>
          <g className="pb-low" transform="translate(0 -0.7)"><use href="#pb-foil-rings" />{ring}</g>
          <g className="pb-high" transform="translate(0 0.8)"><use href="#pb-foil-rings" />{ring}</g>
          <g><use href="#pb-foil-rings" />{ring}</g>
          <g transform="translate(-33.6 -34.5) scale(.69)">
            {TALLY_STROKES.map(({ id, from, to }) => (
              <line key={id} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={TALLY_DARK_GROUND[id]} strokeWidth={TALLY_STROKE_WIDTH} strokeLinecap="round" />
            ))}
          </g>
        </svg>
        <span className="pb-foil pb-title">Concert<br />Passport</span>
        <span className="pb-foil pb-who">{name}</span>
      </span>
    </div>
  )
}
