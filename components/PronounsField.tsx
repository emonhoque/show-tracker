'use client'

import type { Ref } from 'react'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PRONOUNS_MAX, pronounsProblem } from '@/lib/member-profile-rules'

/**
 * The optional Pronouns input (V2.1 Task 8), shared by onboarding and Edit profile. Free text in the member's own words: no list, no
 * "Other", nothing inferred. A value that the server and database would refuse is explained as it is typed; empty is always fine.
 */
export function PronounsField({ ref, value, onChange, name, disabled, error, description = 'Optional. How you’d like others to refer to you. Anyone who can view your profile can see it; leave it empty to show nothing.' }: {
  ref?: Ref<HTMLInputElement>
  value: string
  onChange: (value: string) => void
  name?: string
  disabled?: boolean
  /** A message from a failed save; a problem with the typed value takes its place while there is one. */
  error?: string
  description?: string
}) {
  return (
    <Field label="Pronouns" description={description} error={pronounsProblem(value) ?? error}>
      <Input ref={ref} name={name} value={value} disabled={disabled} maxLength={PRONOUNS_MAX} autoComplete="off"
        placeholder="e.g. he/him, she/her, they/them" onChange={(event) => onChange(event.target.value)} />
    </Field>
  )
}
