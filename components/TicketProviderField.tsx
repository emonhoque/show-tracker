'use client'

import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { NativeSelect } from '@/components/ui/select'
import { getTicketProvider, suggestTicketProvider, TICKET_PROVIDERS } from '@/lib/ticket-providers'

/**
 * The optional official ticketing provider on Add Show and Edit Show (Phase 4A, P4A-01, P4A-02). It is
 * independent of the purchase URL: either may be set without the other. A provider is suggested from a
 * recognised URL domain but never assigned silently; the member accepts the suggestion with one tap or ignores it.
 */
export function TicketProviderField({ value, ticketUrl, onChange }: {
  value: string
  ticketUrl: string
  onChange: (key: string) => void
}) {
  const known = getTicketProvider(value)
  const suggestion = !value ? suggestTicketProvider(ticketUrl) : null
  return (
    <div className="grid gap-1.5">
      <Field label="Ticketing provider" description="Optional. Members who hold a ticket can open this provider’s site from the show.">
        <NativeSelect value={known ? value : ''} onChange={(event) => onChange(event.target.value)}>
          <option value="">Not specified</option>
          {TICKET_PROVIDERS.map((provider) => <option key={provider.key} value={provider.key}>{provider.name}</option>)}
        </NativeSelect>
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
