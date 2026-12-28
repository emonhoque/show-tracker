'use client'

import dynamic from 'next/dynamic'
import Image from 'next/image'
import { useState } from 'react'
import { dayWords } from '@/lib/journal/facts'
import { DEMO_UI } from '@/lib/demo/presentation'
import type { CardFacts } from '@/lib/journal/document'

const DemoPicture = DEMO_UI ? dynamic(() => import('@/components/journal/DemoPicture'), { ssr: false }) : null

/** The small picture of a saved card. Without one, or when its address has run out, its place names the night. */
export function CardPicture({ id, url, facts, eager, onLost }: { id: string; url: string | null; facts: Pick<CardFacts, 'showName' | 'day'>; eager?: boolean; onLost?: () => void }) {
  const [lost, setLost] = useState<string | null>(null), { long } = dayWords(facts.day), name = `Journal card for ${facts.showName}, ${long}`
  if (DemoPicture && !url) return <DemoPicture id={id} label={name} />
  if (!url || lost === url) return <span className="jg-picture" data-empty=""><b>{facts.showName}</b><small>{long}</small></span>
  return <Image unoptimized className="jg-picture" src={url} alt={name} width={648} height={810} loading={eager ? 'eager' : 'lazy'} draggable={false} onError={() => { setLost(url); onLost?.() }} />
}
