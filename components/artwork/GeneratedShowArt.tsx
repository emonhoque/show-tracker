import { memo, type CSSProperties } from 'react'
import { TALLY_DARK_GROUND } from '@/lib/brand/tally'
import {
  ART_BEAM_COLOURS, ART_CAPTION, ART_INK, ART_INK_QUIET, generatedArtLabel, generatedShowArt, type GeneratedArtInput,
} from '@/lib/artwork/generated-show-art'
import './generated-show-art.css'

/*
 * The picture a show gets when it has no official poster (FT-0211). Deterministic and drawn in place: one small inline SVG, no
 * request, no stored file, no script, no measuring, so it cannot shift the layout or flash. It fills whatever box it is put in
 * (a 3:4 drawing, centred and cropped to the box); a box narrower than 110 px gets the compact layout (the motif alone, no text)
 * by a container query in generated-show-art.css. Rules, palette and privacy: lib/artwork/generated-show-art.ts.
 *
 * `decorative`: the show's name is always beside it in lists, so the picture is then hidden from assistive technology. By
 * itself (a card's poster slot) it says what it is: "No poster available. Generated artwork for <show>."
 */
const COLOURS = { ...ART_BEAM_COLOURS, strike: TALLY_DARK_GROUND.strike } as const

export const GeneratedShowArt = memo(function GeneratedShowArt({ id, title, venue, city, decorative = false, className }: GeneratedArtInput & {
  decorative?: boolean
  className?: string
}) {
  const art = generatedShowArt({ id, title, venue, city })
  const motif = art.lines.map((line, index) => (
    <line key={index} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke={COLOURS[line.colour]} strokeWidth={line.width} strokeLinecap="round" />
  ))
  const labelled = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': generatedArtLabel(title) }
  return (
    <span className={className ? `generated-art ${className}` : 'generated-art'} data-family={art.family} {...labelled}>
      <svg viewBox="0 0 120 160" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true" style={{ '--art-rot': `${art.rotation}deg` } as CSSProperties}>
        <rect width="120" height="160" fill={art.ground} />
        <g className="generated-art-motif" transform={`translate(60 56) rotate(${art.rotation}) scale(0.72) translate(-50 -50)`}>{motif}</g>
        <g className="generated-art-poster-only">
          <rect y="104" width="120" height="56" fill="#000" fillOpacity="0.3" />
          <rect x="4" y="4" width="112" height="152" rx="5" fill="none" stroke={ART_INK} strokeOpacity="0.4" strokeWidth="0.8" strokeDasharray="3 3" />
          {art.titleLines.map((line, index) => (
            <text key={index} x="11" y={117 + index * 11.5} fontSize="10.5" fontWeight="800" fill={ART_INK} style={{ letterSpacing: '-0.01em' }}>{line}</text>
          ))}
          {art.place && <text x="11" y={117 + art.titleLines.length * 11.5 + 0.5} fontSize="6.6" fontWeight="600" fill={ART_INK_QUIET}>{art.place}</text>}
          <text x="11" y="150.5" fontSize="5.2" fontWeight="800" fill={ART_INK_QUIET} style={{ letterSpacing: '0.16em' }}>{ART_CAPTION}</text>
        </g>
      </svg>
    </span>
  )
})
