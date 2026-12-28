'use client'

import Image from 'next/image'
import { useState } from 'react'
import { dayWords } from '@/lib/journal/facts'
import type { CardFacts } from '@/lib/journal/document'

/** The small picture of a saved card. Without one, or when its address has run out, its place names the night. */
export function CardPicture({ url, facts, eager, onLost }: { url: string | null; facts: Pick<CardFacts, 'showName' | 'day'>; eager?: boolean; onLost?: () => void }) {
  const [lost, setLost] = useState<string | null>(null), { long } = dayWords(facts.day), name = `Journal card for ${facts.showName}, ${long}`
  if (!url || lost === url) return <span className="jg-picture" data-empty=""><b>{facts.showName}</b><small>{long}</small></span>
  return <Image unoptimized className="jg-picture" src={url} alt={name} width={648} height={810} loading={eager ? 'eager' : 'lazy'} draggable={false} onError={() => { setLost(url); onLost?.() }} />
}
