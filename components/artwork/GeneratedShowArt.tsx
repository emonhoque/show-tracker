import { memo } from 'react'
import { TALLY_DARK_GROUND, TALLY_STROKES, TALLY_STROKE_WIDTH } from '@/lib/brand/tally'
import { ART_INK, ART_INK_QUIET, artGradient, artGradientKey, generatedArtLabel, generatedShowArt, type GeneratedArtInput } from '@/lib/artwork/generated-show-art'
import './generated-show-art.css'

/*
 * The picture a show gets when it has no official poster (FT-0211): a vertical placeholder on one of eight named gradients, the
 * official Tally mark (the same strokes as the brand mark, on the brand's launcher tile) and the show's title and place. One small
 * inline SVG: no request, no stored file, no script, no measuring, so it cannot shift the layout or flash. It fills whatever box it
 * is put in (a 3:4 drawing, cropped to the box). Container queries in generated-show-art.css choose what a box can hold: under 84 px
 * the mark alone, larger; from there the title; from 170 px the place under it. Rules: lib/artwork/generated-show-art.ts.
 *
 * `decorative`: the show's name is always beside it in lists, so the picture is then hidden from assistive technology. By
 * itself (a card's poster slot) it says what it is: "No poster available for <show>."
 */
/** About a fifth larger than until V2.2.5, like the mark on every other picture (FT-0401); its ink starts where it did. */
const MARK_AT = { x: 7.6, y: 5.4 }
const MARK_SCALE = 0.26
const TITLE_BASE = 149
const TITLE_LEADING = 0.98

/**
 * The same picture for a box that is always under 84 px: there the drawing shows the mark on its gradient and nothing else, so it is
 * one element with one of eight backgrounds (generated-show-art.css; generated-art-launch-splash.test.mjs compares the two). Always decorative.
 */
export const SmallShowArt = memo(function SmallShowArt({ id, title }: Pick<GeneratedArtInput, 'id' | 'title'>) {
  return <span className="generated-art" data-small={artGradientKey(artGradient(id, title))} aria-hidden="true" />
})

export const GeneratedShowArt = memo(function GeneratedShowArt({ id, title, venue, city, decorative = false, className }: GeneratedArtInput & {
  decorative?: boolean
  className?: string
}) {
  const art = generatedShowArt({ id, title, venue, city })
  const gradientId = `art-${artGradientKey(art.gradient)}`
  const labelled = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': generatedArtLabel(title) }
  const { size, lines } = art.title
  return (
    <span className={className ? `generated-art ${className}` : 'generated-art'} {...labelled}>
      <svg viewBox="0 0 120 160" preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} gradientTransform="rotate(60 .5 .5)">
            <stop offset="0" stopColor={art.gradient.from} />
            <stop offset="1" stopColor={art.gradient.to} />
          </linearGradient>
          <linearGradient id="art-shade" x2="0" y2="1">
            <stop offset="0" stopOpacity="0" />
            <stop offset="0.5" stopOpacity="0.26" />
          </linearGradient>
        </defs>
        <rect width="120" height="160" fill={`url(#${gradientId})`} />
        <rect y="50" width="120" height="110" fill="url(#art-shade)" className="generated-art-poster-only" />
        <g className="generated-art-mark">
          <g transform={`translate(${MARK_AT.x} ${MARK_AT.y}) scale(${MARK_SCALE})`}>
            {TALLY_STROKES.map(({ id: strokeId, from, to }) => (
              <line key={strokeId} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={TALLY_DARK_GROUND[strokeId]} strokeWidth={TALLY_STROKE_WIDTH} strokeLinecap="round" />
            ))}
          </g>
        </g>
        <g className="generated-art-poster-only">
          <g className={art.place ? 'generated-art-title' : undefined} fontSize={size} fontWeight="900" fill={ART_INK} style={{ letterSpacing: '-0.02em' }}>
            {lines.map((line, index) => <text key={index} x="9" y={TITLE_BASE - (lines.length - 1 - index) * size * TITLE_LEADING}>{line}</text>)}
          </g>
          {art.place && <text className="generated-art-place" x="9.5" y={TITLE_BASE + 1} fontSize="6.6" fontWeight="600" fill={ART_INK_QUIET}>{art.place}</text>}
        </g>
      </svg>
    </span>
  )
})
