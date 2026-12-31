'use client'

import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { EMAIL_CODE_LENGTH } from '@/lib/auth/email-request'
import { cn } from '@/lib/utils'
import './code-input.css'

/** The field for a code from an email. A phone offers to fill it in from the message. */
export function CodeInput({ value, onValueChange, className, ...props }: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & { value: string; onValueChange: (value: string) => void }) {
  return (
    <Input required name="code" className={cn('code-input', className)} aria-label={`${EMAIL_CODE_LENGTH}-digit code`} autoComplete="one-time-code" inputMode="numeric"
      pattern={`[0-9]{${EMAIL_CODE_LENGTH}}`} title={`The ${EMAIL_CODE_LENGTH} digits from the email`} {...props}
      value={value} onChange={(event) => onValueChange(event.target.value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH))} />
  )
}
