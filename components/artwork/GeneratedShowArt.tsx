import { memo } from 'react'
import { TALLY_DARK_GROUND, TALLY_OPTICAL_OFFSET_X, TALLY_STROKES, TALLY_STROKE_WIDTH, TALLY_TILE, TALLY_TILES } from '@/lib/brand/tally'
import { ART_INK, ART_INK_QUIET, generatedArtLabel, generatedShowArt, type GeneratedArtInput } from '@/lib/artwork/generated-show-art'
import './generated-show-art.css'

/*
 * The picture a show gets when it has no official poster (FT-0211): a vertical placeholder on one of eight named gradients, the
 * official Tally mark (the same strokes as the brand mark, on the brand's launcher tile) and the show's title and place. One small
 * inline SVG: no request, no stored file, no script, no measuring, so it cannot shift the layout or flash. It fills whatever box it
 * is put in (a 3:4 drawing, cropped to the box); a box narrower than 110 px gets the compact layout (the mark alone, larger) by a
 * container query in generated-show-art.css. Rules: lib/artwork/generated-show-art.ts.
 *
 * `decorative`: the show's name is always beside it in lists, so the picture is then hidden from assistive technology. By
 * itself (a card's poster slot) it says what it is: "No poster available for <show>."
 */
const TILE = 22
const TILE_AT = { x: 9, y: 9 }
const MARK_SCALE = (TILE * TALLY_TILES.rounded.markScale) / 100

export const GeneratedShowArt = memo(function GeneratedShowArt({ id, title, venue, city, decorative = false, className }: GeneratedArtInput & {
  decorative?: boolean
  className?: string
}) {
  const art = generatedShowArt({ id, title, venue, city })
  const gradientId = `art-${art.gradient.name.replace(/\s+/g, '-').toLowerCase()}`
  const labelled = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': generatedArtLabel(title) }
  const placeY = 108 + (art.titleLines.length - 1) * 11.5 + 10
  return (
    <span className={className ? `generated-art ${className}` : 'generated-art'} {...labelled}>
      <svg viewBox="0 0 120 160" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} gradientTransform="rotate(60 .5 .5)">
            <stop offset="0" stopColor={art.gradient.from} />
            <stop offset="1" stopColor={art.gradient.to} />
          </linearGradient>
        </defs>
        <rect width="120" height="160" fill={`url(#${gradientId})`} />
        <rect y="90" width="120" height="70" fill="#000" fillOpacity="0.22" className="generated-art-poster-only" />
        <g className="generated-art-mark">
          <rect x={TILE_AT.x} y={TILE_AT.y} width={TILE} height={TILE} rx={TILE * TALLY_TILES.rounded.cornerRadius} fill={TALLY_TILE} />
          <g transform={`translate(${TILE_AT.x + (TILE * (1 - TALLY_TILES.rounded.markScale)) / 2 + TALLY_OPTICAL_OFFSET_X * MARK_SCALE} ${TILE_AT.y + (TILE * (1 - TALLY_TILES.rounded.markScale)) / 2}) scale(${MARK_SCALE})`}>
            {TALLY_STROKES.map(({ id: strokeId, from, to }) => (
              <line key={strokeId} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={TALLY_DARK_GROUND[strokeId]} strokeWidth={TALLY_STROKE_WIDTH} strokeLinecap="round" />
            ))}
          </g>
        </g>
        <g className="generated-art-poster-only">
          {art.titleLines.map((line, index) => (
            <text key={index} x="11" y={108 + index * 11.5} fontSize="10.5" fontWeight="800" fill={ART_INK} style={{ letterSpacing: '-0.01em' }}>{line}</text>
          ))}
          {art.place && <text x="11" y={placeY} fontSize="6.6" fontWeight="600" fill={ART_INK_QUIET}>{art.place}</text>}
        </g>
      </svg>
    </span>
  )
})
