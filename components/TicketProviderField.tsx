'use client'

import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { MenuSelect, type MenuSelectGroup } from '@/components/ui/select'
import { getTicketProvider, suggestTicketProvider, TICKET_PROVIDERS } from '@/lib/ticket-providers'

/**
 * The optional official ticketing provider on Add Show and Edit Show (Phase 4A, P4A-01, P4A-02). It is
 * independent of the purchase URL: either may be set without the other. A provider is suggested from a
 * recognised URL domain but never assigned silently; the member accepts the suggestion with one tap or ignores it.
 */
export function TicketProviderField({ value, ticketUrl, onChange, plain }: {
  value: string
  ticketUrl: string
  onChange: (key: string) => void
  /** The label alone, without what the field is for. */
  plain?: boolean
}) {
  const known = getTicketProvider(value)
  const groups: MenuSelectGroup[] = [{ options: [{ value: '', label: 'Not specified' }, ...TICKET_PROVIDERS.map((provider) => ({ value: provider.key, label: provider.name }))] }]
  const suggestion = !value ? suggestTicketProvider(ticketUrl) : null
  return (
    <div className="grid gap-1.5">
      <Field label="Ticketing provider" description={plain ? undefined : 'Optional. Members with tickets can access the ticketing provider directly from the show card.'}>
        <MenuSelect value={known ? value : ''} onValueChange={onChange} groups={groups} />
      </Field>
      {suggestion && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          This ticket link looks like {suggestion.name}.
          <Button type="button" variant="link" className="text-xs" onClick={() => onChange(suggestion.key)}>Use {suggestion.name}</Button>
        </p>
      )}
    </div>
  )
}
