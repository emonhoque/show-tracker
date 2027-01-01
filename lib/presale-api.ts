import { NextResponse } from 'next/server'
import { PRESALE_MIN_LEAD_MINUTES } from '@/lib/presales'

/*
 * What the presale routes answer when the database refuses (the functions of 20261217140000_show_presales.sql raise
 * `presale_too_soon` and `presale_locked`). Only the error code is logged: no presale text, link or code.
 */
export function presaleFailure(error: { code?: string; message?: string } | null) {
  const message = error?.message ?? ''
  if (message === 'presale_too_soon') {
    return NextResponse.json({ error: `The presale must start more than ${PRESALE_MIN_LEAD_MINUTES} minutes from now, so there is time to remind the group.` }, { status: 422 })
  }
  if (message === 'presale_locked') {
    return NextResponse.json({ error: 'This presale can no longer be changed: it has started, was cancelled, or its reminder is already being delivered or was delivered.' }, { status: 409 })
  }
  if (message === 'presale_show_cancelled') {
    return NextResponse.json({ error: 'This show is cancelled, so its presales can no longer be added or changed.' }, { status: 409 })
  }
  if (error?.code === '23505') return NextResponse.json({ error: 'This presale is already listed for the show.' }, { status: 409 })
  if (error?.code === '42501') return NextResponse.json({ error: 'Only the member who added this presale, or an administrator, can change it.' }, { status: 403 })
  if (error?.code === 'P0002') return NextResponse.json({ error: 'Presale not found' }, { status: 404 })
  if (error?.code === '22023' || error?.code === '23514') return NextResponse.json({ error: 'Invalid presale details' }, { status: 400 })
  return NextResponse.json({ error: 'Could not save the presale' }, { status: 500 })
}
