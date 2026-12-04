'use client'

import type { ReactNode } from 'react'
import { MerchStats } from '@/lib/types'
import { formatPriceMinor } from '@/lib/merch'
import { PrivateValue } from '@/components/FinancialPrivacy'
import { Skeleton } from '@/components/ui/skeleton'
import { ShoppingBag, Wallet, Crown, Star, Sparkles, Palette } from 'lucide-react'
import './merch.css'

interface MerchStatsBarProps {
  stats: MerchStats | null
  loading: boolean
}

interface Stat {
  key: string
  icon: ReactNode
  value: ReactNode
  label: string
}

export function MerchStatsBar({ stats, loading }: MerchStatsBarProps) {
  if (loading && !stats) {
    return (
      <div className="merch-stats" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[34px] rounded-control" />
        ))}
      </div>
    )
  }

  if (!stats || stats.totalItems === 0) return null

  const icon = (node: ReactNode) => <span className="merch-stat-icon" aria-hidden="true">{node}</span>

  const items: Stat[] = [
    {
      key: 'items',
      icon: icon(<ShoppingBag className="w-4 h-4" />),
      value: stats.totalItems,
      label: stats.totalQuantity > stats.totalItems ? `Items · ${stats.totalQuantity} pieces` : 'Items',
    },
  ]

  if (stats.totalSpent > 0) {
    items.push({
      key: 'spent',
      icon: icon(<Wallet className="w-4 h-4" />),
      value: <PrivateValue size="lg">{formatPriceMinor(stats.totalSpent)}</PrivateValue>,
      label: 'Total spent',
    })
  }

  if (stats.topArtist) {
    items.push({
      key: 'top',
      icon: icon(<Crown className="w-4 h-4" />),
      value: stats.topArtist.name,
      label: stats.topArtist.count > 1 ? `Top artist · ${stats.topArtist.count} items` : 'Top artist',
    })
  }

  if (stats.signedCount > 0) {
    items.push({ key: 'signed', icon: icon(<Star className="w-4 h-4" />), value: stats.signedCount, label: 'Signed' })
  }

  if (stats.limitedEditionCount > 0) {
    items.push({ key: 'limited', icon: icon(<Sparkles className="w-4 h-4" />), value: stats.limitedEditionCount, label: 'Limited' })
  }

  if (stats.customCount > 0) {
    items.push({ key: 'custom', icon: icon(<Palette className="w-4 h-4" />), value: stats.customCount, label: 'Custom' })
  }

  return (
    <section className="merch-stats" aria-label="Collection summary">
      {items.map(({ key, icon: ic, value, label }) => (
        <div key={key} className="merch-stat">
          {ic}
          <div className="merch-stat-text">
            <div className="merch-stat-value">{value}</div>
            <div className="merch-stat-label">{label}</div>
          </div>
        </div>
      ))}
    </section>
  )
}
