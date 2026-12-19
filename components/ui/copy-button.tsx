'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { ActionButton, IconButton } from '@/components/ui/button'
import { useCopy } from '@/lib/hooks/use-copy'
import { cn } from '@/lib/utils'

const CONFIRMED_MS = 2000

/**
 * Copies text and says so (FT-0334): the icon turns into a check for two seconds and a toast confirms it, or says it
 * could not. One component for every copy action, so address, lineup, set time, presale code and link copying behave and
 * sound the same. `what` names the thing copied ("Address"); without `children` the button is icon-only and `what` becomes
 * its accessible name ("Copy address"). Pass `getText` when the text is built only at the moment of the copy.
 */
export function CopyButton({ text, getText, what, children, size = 'default', variant = 'outline', className }: {
  text?: string
  getText?: () => string
  what: string
  children?: React.ReactNode
  /** `sm` is the 36px compact control for dense rows and inline values. */
  size?: 'default' | 'sm'
  variant?: 'outline' | 'ghost' | 'secondary'
  className?: string
}) {
  const copy = useCopy()
  const [done, setDone] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const onClick = async () => {
    const copied = await copy(getText ? getText() : text ?? '', what)
    if (!copied) return
    setDone(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setDone(false), CONFIRMED_MS)
  }
  const icon = done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />

  if (children) {
    return (
      <ActionButton type="button" variant={variant} className={cn(size === 'sm' && 'h-[var(--control-height-compact)] min-w-[var(--control-height-compact)] px-2.5', className)} onClick={onClick}>
        {icon}{children}
      </ActionButton>
    )
  }
  return (
    <IconButton type="button" variant={variant} size={size === 'sm' ? 'icon-sm' : 'icon'} label={`Copy ${what.toLowerCase()}`} className={className} onClick={onClick}>
      {icon}
    </IconButton>
  )
}
