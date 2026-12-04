'use client'

import { useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export function PasswordInput({ className, disabled, visibilityLabel = 'password', ...props }:
  Omit<ComponentProps<typeof Input>, 'type'> & { visibilityLabel?: string }) {
  const [visible, setVisible] = useState(false)

  return (
    <div data-slot="password-input" className="relative min-w-0">
      <Input {...props} disabled={disabled} type={visible ? 'text' : 'password'} autoCapitalize="none" spellCheck={false}
        className={cn('pe-11 [&::-ms-reveal]:hidden', className)} />
      <IconButton type="button" label={(visible ? 'Hide ' : 'Show ') + visibilityLabel} disabled={disabled}
        className="absolute end-0 top-0 text-muted-foreground focus-visible:-outline-offset-2"
        onClick={() => setVisible((current) => !current)}>
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </IconButton>
    </div>
  )
}
