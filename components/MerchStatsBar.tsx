'use client'

import type { ReactNode } from 'react'
import { MerchStats } from '@/lib/types'
import { formatPriceMinor } from '@/lib/merch'
import { PrivateValue } from '@/components/FinancialPrivacy'
import { Skeleton } from '@/components/ui/skeleton'
import './merch.css'

interface MerchStatsBarProps {
  stats: MerchStats | null
  loading: boolean
}

interface Stat {
  key: string
  value: ReactNode
  label: string
  /** A name rather than a number: text size, one line, on its own row on phones (MAINT-15 D-03). */
  text?: boolean
}

export function MerchStatsBar({ stats, loading }: MerchStatsBarProps) {
  if (loading && !stats) {
    return (
      <div className="merch-stats" aria-hidden="true">
        {/* The shape of a typical row: three figures and the one-line top artist beneath them, so the bar keeps its height when the figures arrive. */}
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="merch-stat space-y-1.5" data-text={i === 3 ? '' : undefined}>
            <Skeleton className={i === 3 ? 'h-5 w-32 rounded-chip' : 'h-6 w-14 rounded-chip'} />
            <Skeleton className="h-3.5 w-20 rounded-chip" />
          </div>
        ))}
      </div>
    )
  }

  if (!stats || stats.totalItems === 0) return null

  const items: Stat[] = [
    {
      key: 'items',
      value: stats.totalItems,
      label: stats.totalQuantity > stats.totalItems ? `Items · ${stats.totalQuantity} pieces` : 'Items',
    },
  ]

  if (stats.totalSpent > 0) {
    items.push({
      key: 'spent',
      value: <PrivateValue size="lg">{formatPriceMinor(stats.totalSpent)}</PrivateValue>,
      label: 'Total spent',
    })
  }

  if (stats.topArtist) {
    items.push({
      key: 'top',
      value: stats.topArtist.name,
      label: stats.topArtist.count > 1 ? `Top artist · ${stats.topArtist.count} items` : 'Top artist',
      text: true,
    })
  }

  if (stats.signedCount > 0) {
    items.push({ key: 'signed', value: stats.signedCount, label: 'Signed' })
  }

  if (stats.limitedEditionCount > 0) {
    items.push({ key: 'limited', value: stats.limitedEditionCount, label: 'Limited' })
  }

  if (stats.customCount > 0) {
    items.push({ key: 'custom', value: stats.customCount, label: 'Custom' })
  }

  return (
    <section className="merch-stats" aria-label="Collection summary">
      {items.map(({ key, value, label, text }) => (
        <div key={key} className="merch-stat" data-text={text ? '' : undefined}>
          <div className="merch-stat-text">
            <div className="merch-stat-value" title={text && typeof value === 'string' ? value : undefined}>{value}</div>
            <div className="merch-stat-label">{label}</div>
          </div>
        </div>
      ))}
    </section>
  )
}
