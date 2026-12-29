import type { Metadata } from 'next'
import { FeaturePage } from '@/components/features/FeaturePage'
import { FestivalPage } from '@/components/studio/FestivalEditor'

export const metadata: Metadata = { title: 'New festival' }

/** A festival that is kept from its first change on, and has its own address from then. */
export default function NewFestivalPage() {
  return <FeaturePage feature="studio"><FestivalPage /></FeaturePage>
}
