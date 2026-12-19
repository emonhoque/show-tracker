'use client'

import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCopy } from '@/lib/hooks/use-copy'

export interface CopyChoice { label: string; what: string; text: string | null }

/**
 * Copy set times as text (FT-0334). A schedule with one thing to copy is one button; a festival day with a personal plan offers
 * both in a small menu ("This day's times", "My plan"), so the section header never gains two look-alike buttons. Choices with
 * nothing to copy are not offered, and with none at all nothing is drawn.
 */
export function CopySchedule({ choices }: { choices: readonly CopyChoice[] }) {
  const copy = useCopy()
  const available = choices.filter((choice): choice is CopyChoice & { text: string } => choice.text !== null)
  if (available.length === 0) return null
  if (available.length === 1) {
    const only = available[0]
    return <CopyButton what={only.what} text={only.text} variant="outline" size="sm">{only.label}</CopyButton>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm"><Copy aria-hidden="true" />Copy</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {available.map((choice) => (
          <DropdownMenuItem key={choice.label} onSelect={() => void copy(choice.text, choice.what)}>{choice.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
