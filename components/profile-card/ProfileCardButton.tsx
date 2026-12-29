'use client'

// Opens the profile card (FT-0213) from the member's own community profile, under their facts: beside the name it would narrow it on a phone. The dialog and the drawing engine load when it is opened.

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { ImageDown } from 'lucide-react'
import { Button } from '@/components/ui/button'

const ProfileCardDialog = dynamic(() => import('@/components/profile-card/ProfileCardDialog').then((module) => module.ProfileCardDialog), { ssr: false })

export function ProfileCardButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="link" className="member-card-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ImageDown aria-hidden="true" />Make a profile card
      </Button>
      {open && <ProfileCardDialog open onOpenChange={setOpen} />}
    </>
  )
}
