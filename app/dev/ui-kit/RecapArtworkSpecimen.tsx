'use client'

// The Recap artwork export (MAINT-08.4) with a made-up year. Flyers are painted here instead of fetched, so the
// kit makes no request.
import { useState } from 'react'
import { RecapArtworkDialog } from '@/components/recap/RecapArtworkDialog'
import { Button } from '@/components/ui/button'
import { NEUTRAL_PALETTE } from '@/lib/artwork/palette'
import { buildRecap } from '@/lib/recap-stats'
import '@/app/profile/recap/recap.css'

const MEMBER = 'kit-member'
const FRIEND = 'kit-friend'
const ACTS = ['Vela North', 'Koi Static', 'Pallas', 'Marrow Fields', 'June Atlas', 'Cinder Club', 'Low Orbit', 'Saffron Hour']
const VENUES = ['Example Hall', 'Harbor Room', 'The Sample Ballroom']
const SHAPES = [[800, 1000], [800, 1200], [1200, 675], [1000, 1000]]

function sampleYear() {
  const shows = Array.from({ length: 12 }, (_, i) => ({
    id: `kit-show-${i}`, title: `Sample show ${i + 1}`, venue: VENUES[i % VENUES.length], city: 'Boston', venue_id: null, show_artists: [],
    date_time: new Date(Date.UTC(2025, i, 12, 23)).toISOString(),
    // A second member for the first eight shows, so the member's own community rank (FT-0313) has a place to print.
    rsvps: [{ user_id: MEMBER, name: null, status: 'going' }, ...(i < 8 ? [{ user_id: FRIEND, name: null, status: 'going' }] : [])],
  }))
  const recap = buildRecap({
    year: 2025, viewerId: MEMBER, now: new Date('2026-06-01T12:00:00Z'), shows, artists: new Map(), venues: new Map(),
    lineup: shows.flatMap((show, i) => [ACTS[i % 3], ACTS[(i + 3) % ACTS.length]]
      .map((billed_name, slot) => ({ show_id: show.id, slot, billed_name, billing: 'Headliner', artist_id: null }))),
    members: new Map([[MEMBER, { display_name: 'Sample Member' }], [FRIEND, { display_name: 'Kit Friend' }]]),
  })
  return { ...recap, personal: { ...recap.personal, flyers: shows.map((_, i) => `kit-flyer:${i}`) } }
}

async function paintFlyer(url: string) {
  const index = Number(url.split(':')[1])
  const [width, height] = SHAPES[index % SHAPES.length]
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  context.fillStyle = `hsl(${index * 67} 55% 38%)`
  context.fillRect(0, 0, width, height)
  context.fillStyle = `hsl(${index * 67 + 40} 80% 72%)`
  context.beginPath()
  context.arc(width * 0.5, height * 0.42, Math.min(width, height) * 0.26, 0, Math.PI * 2)
  context.fill()
  context.font = `900 ${Math.round(width / 9)}px sans-serif`
  context.textAlign = 'center'
  context.fillText(ACTS[index % ACTS.length].toUpperCase(), width / 2, height * 0.86, width * 0.88)
  return { image: canvas, width, height, palette: NEUTRAL_PALETTE }
}

export function RecapArtworkSpecimen() {
  const [open, setOpen] = useState(false)
  const [recap] = useState(sampleYear)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Download artwork</Button>
      <RecapArtworkDialog open={open} onOpenChange={setOpen} recap={recap} displayName="Sample Member" load={paintFlyer} />
    </>
  )
}
