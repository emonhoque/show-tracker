'use client'

// The profile card (FT-0213) on made-up data: the real dialog, designs and engine, with no account, no network and nothing saved. Pictures
// are left out on purpose, so the fallbacks (initials, titled panels) are what is reviewed here.

import { useState } from 'react'
import { ProfileCardDialog } from '@/components/profile-card/ProfileCardDialog'
import { Button } from '@/components/ui/button'
import type { ProfileCardSource } from '@/lib/artwork/profile-card/input'

const SOURCE: ProfileCardSource = {
  member: { displayName: 'Jordan Example-Reyes', username: 'jordan_example', avatarUrl: null },
  figures: { shows: 214, artists: 388, venues: 61, sets: 402, since: 2017 },
  shows: { favorites: true, list: ['Aurora Fields Live at the Harbor', 'Synthetic Fest 2026', 'Night Signal: The Long Night Tour'].map((title, index) => ({ id: `kit-${index}`, title, poster_url: null })) },
  artists: ['Aurora Fields', 'Night Signal', 'Copper Tide', 'Velvet Static', 'Glass Orchard', 'Low Sun', 'Paper Kites Club', 'Hollow Bloom'].map((name, index) => ({ name, times: 14 - index })),
  badges: { names: ['Debut', 'Home Turf', 'Road Warrior'], total: 23 },
  passport: { venues: 61, cities: 19, countries: 4, places: ['United States', 'Canada', 'Netherlands'] },
  goals: [{ label: 'Attend 25 shows', current: 14, target: 25 }],
  bucketList: ['Velvet Static', 'Paper Kites Club', 'Glass Orchard'],
}

export function ProfileCardKit() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Open the profile card</Button>
      {open && <ProfileCardDialog open onOpenChange={setOpen} source={SOURCE} load={async () => null} />}
    </>
  )
}
