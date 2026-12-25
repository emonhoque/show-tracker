'use client'

import { useEffect, useId, useState, type Ref } from 'react'
import { Check, X } from 'lucide-react'
import { Label } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { USERNAME_HELP, normalizeUsername, type UsernameAvailability } from '@/lib/username'

// Username input with a live availability answer (MAINT-01). The format and reserved-name rules are checked locally;
// availability comes from GET /api/profile/username, which answers only available, taken or yours. The database
// decides on save; this is guidance.

export interface UsernameFieldProps {
  ref?: Ref<HTMLInputElement>
  value: string
  onChange: (value: string) => void
  /** The member's current username, so keeping it reads as fine rather than taken. */
  current?: string | null
  name?: string
  disabled?: boolean
  error?: string
  label?: string
  required?: boolean
  /** While choosing the first username: a free one also says which address the profile gets. */
  showsAddress?: boolean
  /** `unknown`: the check itself failed. Saving stays possible, because the server checks the name again. */
  onAvailability?: (status: UsernameAvailability | 'checking' | 'unknown' | null) => void
}

export function UsernameField({ ref, value, onChange, current, name, disabled, error, label = 'Username', required = false, showsAddress = false, onAvailability }: UsernameFieldProps) {
  const id = useId()
  const [answer, setAnswer] = useState<{ q: string; status: UsernameAvailability | 'unknown'; message: string } | null>(null)
  const local = normalizeUsername(value)
  const typed = value.trim().toLowerCase()

  useEffect(() => {
    if (!local.ok || (current && local.username === current)) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/profile/username?u=${encodeURIComponent(local.username)}`, { signal: controller.signal })
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'Could not check that username.')
        setAnswer({ q: local.username, status: body.status, message: body.message })
      } catch (caught) {
        if ((caught as Error).name !== 'AbortError') setAnswer({ q: local.username, status: 'unknown', message: 'Could not check that username. It is checked again when you save.' })
      }
    }, 350)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [local.ok, local.ok ? local.username : '', current]) // eslint-disable-line react-hooks/exhaustive-deps

  let status: UsernameAvailability | 'checking' | 'unknown' | null = null
  let message = USERNAME_HELP
  if (!typed) status = null
  else if (!local.ok) { status = local.reason; message = local.message }
  else if (current && local.username === current) { status = 'current'; message = 'This is your username.' }
  else if (answer?.q === local.username) {
    status = answer.status
    message = showsAddress && status === 'available' ? `Available. Your profile will be /member/${local.username}` : answer.message
  }
  else { status = 'checking'; message = 'Checking availability…' }

  useEffect(() => { onAvailability?.(status) }, [status, onAvailability])

  const good = status === 'available' || status === 'current'
  const bad = status === 'taken' || status === 'reserved' || status === 'invalid'
  const describedBy = `${id}-status${error ? ` ${id}-error` : ''}`

  return (
    <div className="grid gap-1.5" data-slot="username-field">
      <Label htmlFor={id}>{label}{required && <span aria-hidden="true" className="ms-0.5 text-danger">*</span>}</Label>
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
        <Input
          ref={ref}
          id={id}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={24}
          disabled={disabled}
          required={required}
          aria-invalid={bad || Boolean(error) || undefined}
          aria-describedby={describedBy}
          className="ps-7"
        />
      </div>
      <p id={`${id}-status`} aria-live="polite"
        className={`flex items-center gap-1 text-xs ${bad ? 'text-danger' : good ? 'text-success' : 'text-muted-foreground'}`}>
        {good && <Check aria-hidden="true" className="size-3.5" />}
        {bad && <X aria-hidden="true" className="size-3.5" />}
        {message}
      </p>
      {error && <p id={`${id}-error`} role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  )
}
