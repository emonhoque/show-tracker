'use client'

import dynamic from 'next/dynamic'
import { MessageCircleWarning } from 'lucide-react'
import type { EntityActionItem } from '@/components/detail/EntityActions'

/** "Something wrong?" in the menu of a page. Its window comes with the first use (V2.3.6, FT-0408). */
export const REPORT_LABEL = 'Something wrong?'
export const reportItem = (onSelect: () => void): EntityActionItem => ({ label: REPORT_LABEL, icon: <MessageCircleWarning aria-hidden="true" />, onSelect })

export const CorrectionDialog = dynamic(() => import('@/components/corrections/CorrectionDialog').then((module) => module.CorrectionDialog), { ssr: false })
/** Only whoever answers corrections gets it, and only on a page opened from one. */
export const CorrectionWorkCard = dynamic(() => import('@/components/corrections/CorrectionWorkCard').then((module) => module.CorrectionWorkCard), { ssr: false })
