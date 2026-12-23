'use client'

import { memo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import Image from 'next/image'
import { AchievementMedal } from '@/components/achievements/AchievementMedal'
import { Award, CalendarDays, Flame, MapPin, Mic, Sparkles, Ticket, Trophy, type LucideIcon } from 'lucide-react'
import type {
  BadgesSlide, ChartSlide, ComparisonSlide, IntroSlide, ListSlide, OutroSlide, SpotlightSlide, StatSlide, StoryIcon, StorySlide,
} from './types'
import { useFitSlide } from './fitSlide'
import { VenueMark } from './VenueMark'

const ICONS: Record<StoryIcon, LucideIcon> = {
  sparkles: Sparkles,
  ticket: Ticket,
  calendar: CalendarDays,
  flame: Flame,
  'map-pin': MapPin,
  mic: Mic,
  award: Award,
  trophy: Trophy,
}

/** Staggered entrance order for the slide's parts (story.css; removed under reduced motion). */
const step = (index: number) => ({ '--i': index }) as CSSProperties

/**
 * Artwork with a graceful fallback: a missing or failing image shows the fallback (a rank or an icon) instead, so a
 * slide never shows a broken image.
 */
function Artwork({ src, size, fallback, className, style }: { src?: string | null; size: number; fallback: ReactNode; className: string; style?: CSSProperties }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  return (
    <span className={className} style={style}>
      {src && failedSrc !== src
        ? <Image src={src} alt="" width={size} height={size} onError={() => setFailedSrc(src)} />
        : fallback}
    </span>
  )
}

/** Renders one slide by kind. The slide container is keyed by the player, so each slide's entrance replays. */
export const StorySlideView = memo(function StorySlideView({ slide }: { slide: StorySlide }) {
  switch (slide.kind) {
    case 'intro': return <IntroSlideView slide={slide} />
    case 'stat': return <StatSlideView slide={slide} />
    case 'chart': return <ChartSlideView slide={slide} />
    case 'spotlight': return <SpotlightSlideView slide={slide} />
    case 'list': return <ListSlideView slide={slide} />
    case 'badges': return <BadgesSlideView slide={slide} />
    case 'comparison': return <ComparisonSlideView slide={slide} />
    case 'outro': return <OutroSlideView slide={slide} />
  }
})

/** Left-aligned editorial opening: the year in outsized type, then who it belongs to. */
function IntroSlideView({ slide }: { slide: IntroSlide }) {
  return (
    <div className="story-slide story-slide-intro">
      <p className="story-anim story-eyebrow" style={step(0)}>{slide.title}</p>
      <p className={`story-anim story-year${slide.wordFigure ? ' story-year-word' : ''}`} style={step(1)} aria-hidden="true">{slide.year}</p>
      <div className="story-intro-foot">
        <p className="story-anim story-intro-name" style={step(2)}>{slide.name}</p>
        <h2 className="story-anim story-intro-headline" style={step(3)}>{slide.headline}</h2>
        <p className="story-anim story-subtext" style={step(4)}>{slide.subtext}</p>
      </div>
    </div>
  )
}

/** One dominant figure, with an artwork ribbon (total) or a month-dot row (average) where the slide carries one. */
function StatSlideView({ slide }: { slide: StatSlide }) {
  const Icon = ICONS[slide.icon]
  const long = slide.headline.length > 5
  return (
    <div className={`story-slide story-slide-stat${slide.months ? ' story-slide-average' : ''}`}>
      <span className="story-anim story-icon story-icon-sm" style={step(0)}><Icon aria-hidden="true" /></span>
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
      <p className={`story-anim story-headline${long ? ' story-headline-long' : ''}`} data-tail={!long && /[gjpqy]/.test(slide.headline) ? '' : undefined} style={step(2)}>
        {slide.headline}
        {slide.unit && <span className="story-unit">{slide.unit}</span>}
      </p>
      {slide.months && (
        <ol className="story-anim story-dots" style={step(3)} aria-hidden="true">
          {slide.months.map((month, index) => (
            <li key={index} data-active={month.active ? '' : undefined} data-future={month.future ? '' : undefined} data-peak={month.peak ? '' : undefined}>
              <span className="story-dot" />
              <span className="story-dot-label">{month.label}</span>
            </li>
          ))}
        </ol>
      )}
      {slide.subtext && <p className="story-anim story-subtext" style={step(4)}>{slide.subtext}</p>}
      {slide.art && slide.art.length > 0 && (
        <div className="story-ribbon" aria-hidden="true">
          {slide.art.map((src, index) => (
            <Artwork key={src} src={src} size={96} className="story-anim story-ribbon-art" style={step(5 + index)}
              fallback={<Mic aria-hidden="true" />} />
          ))}
        </div>
      )}
    </div>
  )
}

function ChartSlideView({ slide }: { slide: ChartSlide }) {
  const max = Math.max(1, ...slide.data.map((d) => d.value))
  const total = slide.data.reduce((sum, d) => sum + d.value, 0)
  const peak = slide.data.reduce((best, d) => (d.value > best.value ? d : best), slide.data[0])
  const activeCount = slide.data.filter((d) => d.value > 0).length
  return (
    <div className="story-slide story-slide-chart">
      <h2 className="story-anim story-eyebrow" style={step(0)}>{slide.title}</h2>
      {slide.subtext && <p className="story-anim story-chart-headline" style={step(1)}>{slide.subtext}</p>}
      <dl className="story-anim story-figures" style={step(2)}>
        <div><dt>Total</dt><dd>{total}</dd></div>
        <div><dt>Peak</dt><dd className="story-accent">{slide.byYear ? peak.name : peak.name.slice(0, 3)}</dd></div>
        <div><dt>{slide.byYear ? 'Years with shows' : 'Active months'}</dt><dd>{activeCount}</dd></div>
      </dl>
      <div
        className="story-anim story-bars"
        data-years={slide.byYear ? '' : undefined}
        style={slide.byYear ? { ...step(3), gridTemplateColumns: `repeat(${slide.data.length}, minmax(0, 1fr))` } : step(3)}
        role="img"
        aria-label={slide.srText}
      >
        {slide.data.map((d, index) => (
          <span key={d.name} className="story-bar" data-peak={d === peak && d.value > 0 ? '' : undefined}
            data-empty={d.value === 0 && !d.future ? '' : undefined} data-future={d.future ? '' : undefined}>
            <span className="story-bar-value">{d.future ? '' : d.value}</span>
            <span className="story-bar-fill" style={{ height: d.future ? undefined : `${(d.value / max) * 100}%`, '--i': index } as CSSProperties} />
            <span className="story-bar-label">{d.label}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/** One artist or venue, large: artwork (or its icon; a venue's own mark), the name in display type, the count and a chip. */
function SpotlightSlideView({ slide }: { slide: SpotlightSlide }) {
  const Icon = ICONS[slide.icon]
  return (
    <div className="story-slide story-slide-spotlight">
      <h2 className="story-anim story-eyebrow" style={step(0)}>{slide.title}</h2>
      <Artwork src={slide.imageUrl} size={320} style={step(1)}
        className={`story-anim story-spot-art${slide.round ? ' story-spot-art-round' : ''}${slide.frame === 'flyer' ? ' story-spot-art-flyer' : ''}`}
        fallback={slide.icon === 'map-pin' ? <VenueMark name={slide.name} /> : <Icon aria-hidden="true" />} />
      <p className={`story-anim story-spot-name${slide.name.length > 18 ? ' story-spot-name-long' : ''}`} style={step(2)}>{slide.name}</p>
      {slide.detail && <p className="story-anim story-subtext" style={step(3)}>{slide.detail}</p>}
      <p className="story-anim story-spot-meta" style={step(4)}>
        <span className="story-spot-value">{slide.value}</span>
        {slide.chip && <span className="story-chip">{slide.chip}</span>}
      </p>
    </div>
  )
}

function ListSlideView({ slide }: { slide: ListSlide }) {
  const ref = useRef<HTMLDivElement>(null)
  useFitSlide(ref)
  return (
    <div ref={ref} className="story-slide story-slide-list">
      <h2 className="story-anim story-eyebrow" style={step(0)}>{slide.title}</h2>
      {slide.subtext && <p className="story-anim story-subtext" style={step(1)}>{slide.subtext}</p>}
      <ul className="story-list">
        {slide.items.map((item, index) => {
          const ItemIcon = item.icon ? ICONS[item.icon] : null
          return (
            <li key={item.key} className="story-anim story-list-item" style={step(2 + index)}>
              <Artwork src={item.imageUrl} size={56} className="story-list-art"
                fallback={ItemIcon ? <ItemIcon aria-hidden="true" className="story-list-icon" /> : <Mic aria-hidden="true" className="story-list-icon" />} />
              <span className="story-list-text">
                <span className="story-list-label">{item.label}</span>
                {item.detail && <span className="story-list-detail">{item.detail}</span>}
              </span>
              <span className="story-list-value">{item.value}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** A wall of medals: one per badge, named, secret ones marked. */
function BadgesSlideView({ slide }: { slide: BadgesSlide }) {
  return (
    <div className="story-slide story-slide-badges">
      <span className="story-anim story-icon story-icon-sm" style={step(0)}><Award aria-hidden="true" /></span>
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
      <p className="story-anim story-subtext" style={step(2)}>{slide.subtext}</p>
      <ul className="story-medals">
        {slide.items.map((badge, index) => (
          <li key={badge.key} className="story-anim story-medal" data-secret={badge.secret ? '' : undefined} style={step(3 + index)}>
            {badge.secret
              ? <AchievementMedal secret="earned" secretArtwork={badge.secretArtwork} size={56} loading="eager" />
              : <AchievementMedal artKey={badge.artworkKey} size={56} loading="eager" />}
            <span className="story-medal-name">{badge.name}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ComparisonSlideView({ slide }: { slide: ComparisonSlide }) {
  const max = Math.max(1, ...slide.entries.map((e) => e.shows))
  const ref = useRef<HTMLDivElement>(null)
  useFitSlide(ref)
  return (
    <div ref={ref} className="story-slide story-slide-comparison">
      <h2 className="story-anim story-eyebrow" style={step(0)}>{slide.title}</h2>
      <p className="story-anim story-headline story-rank-headline" style={step(1)}>{slide.headline}</p>
      <p className="story-anim story-subtext" style={step(2)}>{slide.subtext}</p>
      <ol className="story-rank-list">
        {slide.entries.map((entry, index) => (
          <li key={entry.key} className="story-anim story-rank-row" data-you={entry.isCurrentUser ? '' : undefined} style={step(3 + index)}>
            <span className="story-rank-pos">{entry.rank}</span>
            <span className="story-rank-bar">
              <span className="story-rank-fill" style={{ width: `${Math.max((entry.shows / max) * 100, 18)}%` }} />
              <span className="story-rank-name">{entry.isCurrentUser ? 'You' : entry.name}</span>
              <span className="story-rank-count">{entry.shows}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="story-anim story-footnote" style={step(9)}>Shows attended · equal totals share a rank</p>
    </div>
  )
}

/** The wrap-up card: the year's key figures in one place, ready to copy. It tightens until all of it shows without scrolling. */
function OutroSlideView({ slide }: { slide: OutroSlide }) {
  const ref = useRef<HTMLDivElement>(null)
  useFitSlide(ref)
  return (
    <div ref={ref} className="story-slide story-slide-outro">
      <span className="story-anim story-icon story-icon-sm" style={step(0)}><Trophy aria-hidden="true" /></span>
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
      <p className="story-anim story-outro-headline" style={step(2)}>{slide.headline}</p>
      <dl className="story-anim story-card" style={step(3)}>
        {slide.facts.map((fact) => (
          <div key={fact.label} data-wide={/^(Tied )?\d+(st|nd|rd|th)?$/.test(fact.value) ? undefined : ''}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <p className="story-anim story-subtext" style={step(4)}>{slide.subtext}</p>
    </div>
  )
}
