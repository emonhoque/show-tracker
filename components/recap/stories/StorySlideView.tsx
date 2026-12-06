'use client'

import { memo, useState, type CSSProperties, type ReactNode } from 'react'
import Image from 'next/image'
import { Award, CalendarDays, Flame, MapPin, Mic, Sparkles, Ticket, Trophy, type LucideIcon } from 'lucide-react'
import type { ChartSlide, ComparisonSlide, ListSlide, StoryIcon, StorySlide, TextSlide } from './types'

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
function Artwork({ src, size, fallback, className }: { src?: string | null; size: number; fallback: ReactNode; className: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className={className} style={{ width: size, height: size }}>
      {src && !failed
        ? <Image src={src} alt="" width={size} height={size} onError={() => setFailed(true)} />
        : fallback}
    </span>
  )
}

/** Renders one slide by kind. The slide container is keyed by the player, so each slide's entrance replays. */
export const StorySlideView = memo(function StorySlideView({ slide }: { slide: StorySlide }) {
  switch (slide.kind) {
    case 'intro':
    case 'stat':
    case 'outro':
      return <TextSlideView slide={slide} />
    case 'chart':
      return <ChartSlideView slide={slide} />
    case 'list':
      return <ListSlideView slide={slide} />
    case 'comparison':
      return <ComparisonSlideView slide={slide} />
  }
})

function TextSlideView({ slide }: { slide: TextSlide }) {
  const Icon = slide.icon ? ICONS[slide.icon] : null
  return (
    <div className={`story-slide story-slide-text story-slide-${slide.kind}`}>
      {slide.imageUrl
        ? <Artwork src={slide.imageUrl} size={132} className="story-anim story-hero-art" fallback={Icon && <Icon aria-hidden="true" />} />
        : Icon && <span className="story-anim story-icon" style={step(0)}><Icon aria-hidden="true" /></span>}
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
      {slide.headline && (
        <p className={`story-anim story-headline ${slide.headline.length > 14 ? 'story-headline-long' : ''}`} style={step(2)}>
          {slide.headline}
        </p>
      )}
      {slide.subtext && <p className="story-anim story-subtext" style={step(3)}>{slide.subtext}</p>}
    </div>
  )
}

function ChartSlideView({ slide }: { slide: ChartSlide }) {
  const max = Math.max(1, ...slide.data.map((d) => d.value))
  const total = slide.data.reduce((sum, d) => sum + d.value, 0)
  const peak = slide.data.reduce((best, d) => (d.value > best.value ? d : best), slide.data[0])
  const activeMonths = slide.data.filter((d) => d.value > 0).length
  return (
    <div className="story-slide story-slide-chart">
      <h2 className="story-anim story-eyebrow" style={step(0)}>{slide.title}</h2>
      {slide.subtext && <p className="story-anim story-subtext" style={step(1)}>{slide.subtext}</p>}
      <dl className="story-anim story-figures" style={step(2)}>
        <div><dt>Total</dt><dd>{total}</dd></div>
        <div><dt>Peak</dt><dd className="story-accent">{peak.name.slice(0, 3)}</dd></div>
        <div><dt>Months</dt><dd>{activeMonths}</dd></div>
      </dl>
      <div className="story-anim story-bars" style={step(3)} role="img" aria-label={slide.srText}>
        {slide.data.map((d, index) => (
          <span key={d.name} className="story-bar" data-peak={d === peak && d.value > 0 ? '' : undefined} data-empty={d.value === 0 ? '' : undefined}>
            <span className="story-bar-value">{d.value > 0 ? d.value : ''}</span>
            <span className="story-bar-fill" style={{ height: `${(d.value / max) * 100}%`, '--i': index } as CSSProperties} />
            <span className="story-bar-label">{d.label}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function ListSlideView({ slide }: { slide: ListSlide }) {
  const Icon = slide.icon ? ICONS[slide.icon] : null
  return (
    <div className="story-slide story-slide-list">
      {Icon && <span className="story-anim story-icon story-icon-sm" style={step(0)}><Icon aria-hidden="true" /></span>}
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
      {slide.subtext && <p className="story-anim story-subtext" style={step(2)}>{slide.subtext}</p>}
      <ol className="story-list">
        {slide.items.map((item, index) => {
          const ItemIcon = item.icon ? ICONS[item.icon] : null
          return (
          <li key={item.key} className="story-anim story-list-item" style={step(3 + index)}>
            <Artwork
              src={item.imageUrl}
              size={index === 0 ? 64 : 52}
              className="story-list-art"
              fallback={ItemIcon ? <ItemIcon aria-hidden="true" className="story-list-icon" /> : <span className="story-list-rank">{index + 1}</span>}
            />
            <span className="story-list-text">
              <span className="story-list-label">{item.label}</span>
              {item.detail && <span className="story-list-detail">{item.detail}</span>}
              <span className="story-list-value">{item.value}</span>
            </span>
            {item.badge && <span className="story-chip">{item.badge}</span>}
          </li>
          )
        })}
      </ol>
    </div>
  )
}

function ComparisonSlideView({ slide }: { slide: ComparisonSlide }) {
  const max = Math.max(1, ...slide.entries.map((e) => e.shows))
  return (
    <div className="story-slide story-slide-comparison">
      <span className="story-anim story-icon story-icon-sm" style={step(0)}><Trophy aria-hidden="true" /></span>
      <h2 className="story-anim story-eyebrow" style={step(1)}>{slide.title}</h2>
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
      <p className="story-anim story-footnote" style={step(9)}>Shows attended</p>
    </div>
  )
}
