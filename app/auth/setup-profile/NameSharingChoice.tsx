'use client'

import { useState } from 'react'
import { UserCheck, UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * The name-sharing choice (FT-0305), shown while setting up instead of only in Settings. Today's default stays: included.
 * The form carries a value only when it differs from what the account already has, so setup never writes a default.
 */
export function NameSharingChoice({ saved, disabled }: { saved: boolean; disabled?: boolean }) {
  const [shared, setShared] = useState(saved)
  return (
    <div className="auth-choice" role="group" aria-labelledby="name-sharing-title">
      <div className="auth-choice-head">
        <p id="name-sharing-title">Your name on show artwork and Discord reminders</p>
        <Button type="button" variant="outline" size="sm" disabled={disabled} aria-describedby="name-sharing-effect" onClick={() => setShared(!shared)}>
          {shared ? <UserX aria-hidden="true" /> : <UserCheck aria-hidden="true" />}
          {shared ? 'Keep my name out' : 'Include my name'}
        </Button>
      </div>
      <p id="name-sharing-effect" role="status">
        {shared
          ? 'Your first name can appear on shared show artwork and in Discord reminders when you are Going or went. This is on unless you turn it off.'
          : 'Your name stays off show artwork and Discord reminders, even when you are Going.'}
      </p>
      {shared !== saved && <input type="hidden" name="share_name" value={shared ? 'yes' : 'no'} />}
    </div>
  )
}
