import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { hasShowStarted } from '@/lib/attendance'
import { z } from 'zod'
import { memberGet } from '@/lib/supabase/member-get'
import { getActiveMember } from '@/lib/active-member.server'
import { readBadgeInputEpoch } from '@/lib/badges'
import { createRequest } from '@/lib/create-once.server'
import { parseSaveDetails, setTimesAlreadySaved } from '@/lib/show-editor/details.server'
import { editEffect } from '@/lib/show-editor/effect.server'
import { changedShowFields, openedShowSchema } from '@/lib/show-editor/opened'
import { savedStart, showLocalToUTC } from '@/lib/time'
import { showProviderSchema } from '@/lib/ticket-schemas'
import { isAdministrator } from '@/lib/admin'
import { readAdminAccess } from '@/lib/admin-access.server'
import { mayWith } from '@/lib/permissions'
import { groupRefusal, moveQuestion, type GroupedShow } from '@/lib/group-membership.server'
import type { GroupName } from '@/lib/group-membership'
import { readShow } from '@/lib/show-read'
import { SELF_DELETE_MESSAGES, isSelfDeleteRefusal } from '@/lib/show-self-delete'
import { showSeriesIdSchema } from '@/lib/series-schemas'
import { parseLineupRevision, parseShowLineup, readVenueTimeZone, resolveShowVenue, saveShow, type SaveDetails, type SeenEffect, type ShowFields } from '@/lib/show-entities'
import {
  validateTitle,
  validateVenue,
  validateCity,
  validateUrl,
  validateNotes,
  validatePosterUrl,
  validateDate,
  validateTime
} from '@/lib/validation'
import { signInNotChecked } from '@/lib/auth/refusal'
import type { LifecycleStatus } from '@/lib/show-lifecycle'

const expectedDetails = z.strictObject({
  ticket_url: z.string().max(2048).nullable().optional(),
  ticket_provider: z.string().max(100).nullable().optional(),
  poster_url: z.string().max(2048).nullable().optional(),
})

/** One show with the member's own RSVP, the community attendance and the member's private ticket record. */
export const GET = memberGet(async ({ supabase, user }, _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }) => {
  try {
    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    const result = await readShow(supabase, user.id, parsedId.data)
    if (result.status === 'missing') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    if (result.status === 'error') return NextResponse.json({ error: 'Could not load show' }, { status: 500 })

    // Carries the caller's own RSVP and private ticket record.
    return NextResponse.json(result.show, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    // Whoever may recycle shows deletes any here (MIG-164); anyone else is handled by deleteOwnShow below (FT-0058).
    // FT-0304: a show is never destroyed here. It moves to the recycling bin, where its RSVPs, expenses,
    // tickets, attendance and every other record stay intact and the show is hidden from members everywhere. Whoever may recycle
    // restores it; a full administrator deletes it for good from the bin with a typed confirmation. The check runs on the person's own
    // session, and public.recycle_shows asks again.
    const access = await readAdminAccess(supabase)
    if (!access) return NextResponse.json({ error: 'Your permissions could not be checked. Try again.' }, { status: 503 })
    if (!mayWith(access, 'shows.recycle')) return deleteOwnShow(supabase, id)

    const { data, error } = await supabase.rpc('recycle_shows', { p_ids: [id], p_note: null })

    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'You don’t have permission to delete this show' }, { status: 403 })
      console.error('Database error:', error.code ?? 'unexpected')
      return NextResponse.json(
        { error: 'Could not delete show' },
        { status: 500 }
      )
    }
    // 'stale': the show is already gone or already in the bin.
    if ((data as { status?: string } | null)?.status === 'stale') {
      return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    }

    return NextResponse.json({ message: 'Show moved to the recycling bin' })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * FT-0058: a member who is not an administrator deletes a show they added. The database decides everything in one transaction
 * (public.delete_my_show: the caller is the creator, within 60 minutes, and no other member has a record on the show) and only
 * moves the show to the recycling bin. The caller is the session's own identity; nothing about who they are comes from the request.
 */
async function deleteOwnShow(supabase: Awaited<ReturnType<typeof getActiveMember>>['supabase'], id: string) {
  const { data, error } = await supabase.rpc('delete_my_show', { p_show_id: id })
  if (error) {
    if (error.code === '42501') return NextResponse.json({ error: SELF_DELETE_MESSAGES.not_creator }, { status: 403 })
    console.error('Database error:', error.code ?? 'unexpected')
    return NextResponse.json({ error: 'Could not delete show' }, { status: 500 })
  }
  const result = data as { status?: string; reason?: string } | null
  if (result?.status === 'recycled') return NextResponse.json({ message: 'Show moved to the recycling bin', by: 'creator' })
  if (result?.status === 'refused' && isSelfDeleteRefusal(result.reason)) {
    return NextResponse.json({ error: SELF_DELETE_MESSAGES[result.reason], reason: result.reason }, { status: result.reason === 'not_found' ? 404 : 403 })
  }
  console.error('Database error: unexpected delete_my_show answer')
  return NextResponse.json({ error: 'Could not delete show' }, { status: 500 })
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid show details' }, { status: 400 })
    const expected = expectedDetails.safeParse(body.expected_details ?? {})
    if (!expected.success) return NextResponse.json({ error: 'Invalid original show details' }, { status: 400 })
    const opened = openedShowSchema.optional().safeParse(body.opened_show)
    if (!opened.success) return NextResponse.json({ error: 'Invalid original show details' }, { status: 400 })
    const extra = parseSaveDetails(body)
    if (!extra.ok) return NextResponse.json({ error: extra.error }, { status: extra.status })
    const { title, date_local, time_local, ticket_url, ticket_provider, google_photos_url, poster_url, notes } = body

    // Lineup and venue identities (Phase 6, DEC-137). A linked venue supplies the venue and city text; a request
    // without `venue_id` leaves the link as it is, and one without `show_artists` leaves the lineup as it is.
    const lineup = parseShowLineup(body)
    if (!lineup.ok) return NextResponse.json({ error: lineup.error }, { status: 400 })
    const lineupRevision = parseLineupRevision(body)
    if (lineupRevision === undefined) return NextResponse.json({ error: 'Invalid lineup revision' }, { status: 400 })
    const venueLink = await resolveShowVenue(supabase, body)
    if (!venueLink.ok) return NextResponse.json({ error: venueLink.error }, { status: venueLink.status })
    const venue = venueLink.present && venueLink.venueId ? venueLink.name : body.venue
    const city = venueLink.present && venueLink.venueId ? venueLink.city : body.city

    // The series is changed only when the request names it (Edit Show always does). A request without the key leaves
    // the show's series exactly as it is, so no other caller can detach a show by omission.
    const seriesValidation = showSeriesIdSchema.safeParse(body.series_id ?? null)
    if (!seriesValidation.success) return NextResponse.json({ error: 'Invalid group' }, { status: 400 })


    // Validate and sanitize all inputs
    const titleValidation = validateTitle(title)
    if (!titleValidation.isValid) {
      return NextResponse.json({ error: titleValidation.error }, { status: 400 })
    }

    const venueValidation = validateVenue(venue)
    if (!venueValidation.isValid) {
      return NextResponse.json({ error: venueValidation.error }, { status: 400 })
    }

    const cityValidation = validateCity(city)
    if (!cityValidation.isValid) {
      return NextResponse.json({ error: cityValidation.error }, { status: 400 })
    }

    const dateValidation = validateDate(date_local)
    if (!dateValidation.isValid) {
      return NextResponse.json({ error: dateValidation.error }, { status: 400 })
    }

    const timeValidation = validateTime(time_local)
    if (!timeValidation.isValid) {
      return NextResponse.json({ error: timeValidation.error }, { status: 400 })
    }

    const ticketUrlValidation = validateUrl(ticket_url || '')
    if (!ticketUrlValidation.isValid) {
      return NextResponse.json({ error: ticketUrlValidation.error }, { status: 400 })
    }


    // Optional official provider: empty means none; anything else must be a registered key. Independent of the URL.
    const providerValidation = showProviderSchema.safeParse(ticket_provider)
    if (!providerValidation.success) {
      return NextResponse.json({ error: 'Unknown ticketing provider' }, { status: 400 })
    }

    const googlePhotosUrlValidation = validateUrl(google_photos_url || '')
    if (!googlePhotosUrlValidation.isValid) {
      return NextResponse.json({ error: googlePhotosUrlValidation.error }, { status: 400 })
    }

    const posterUrlValidation = validatePosterUrl(poster_url || '')
    if (!posterUrlValidation.isValid) {
      return NextResponse.json({ error: posterUrlValidation.error }, { status: 400 })
    }

    const notesValidation = validateNotes(notes || '')
    if (!notesValidation.isValid) {
      return NextResponse.json({ error: notesValidation.error }, { status: 400 })
    }

    // Read the typed date and clock in the zone of the show's venue (the one named by this request, else the one it already has) (FT-0321)
    const { data: current, error: currentError } = await supabase.from('shows').select('date_time, lifecycle_status, time_local, venue_id, id, title, series_id, group:show_series(id, name, type), place:venues(time_zone)').eq('id', id)
      .maybeSingle().overrideTypes<GroupedShow & { lifecycle_status: LifecycleStatus | null; time_local: string; venue_id: string | null; place: { time_zone: string | null } | null }, { merge: false }>()
    if (currentError) {
      console.error('Database error:', currentError.code ?? 'unexpected')
      return NextResponse.json({ error: 'Could not update show' }, { status: 500 })
    }
    if (!current) return NextResponse.json({ error: 'Show not found' }, { status: 404 })

    // Only whoever manages groups puts an existing show into one, moves it or takes it out (also in the database, MIG-163). Before it leaves a group they
    // are asked, as in Group Management: the answer names the group and what stays with it, and the second request says which group was seen.
    const groupId = seriesValidation.data || null
    // The group as the form had loaded it is no wish to change it, wherever somebody has moved the show meanwhile.
    const groupKept = opened.data?.series_id !== undefined && (opened.data.series_id || null) === groupId
    if (Object.hasOwn(body, 'series_id') && !groupKept && groupId !== current.series_id) {
      const access = await readAdminAccess(supabase)
      if (!access) return NextResponse.json({ error: 'Your permissions could not be checked. Try again.' }, { status: 503 })
      if (!mayWith(access, 'groups.manage')) return groupRefusal()
      if (current.series_id && body.series_from !== current.series_id) {
        const { data: to, error: groupError } = groupId
          ? await supabase.from('show_series').select('id, name, type').eq('id', groupId).maybeSingle().overrideTypes<GroupName, { merge: false }>() : { data: null, error: null }
        if (groupError) throw groupError
        if (groupId && !to) return NextResponse.json({ error: 'That group no longer exists' }, { status: 400 })
        return NextResponse.json({ error: 'This show is in another group. Nothing was saved.', reason: 'group', ...await moveQuestion(supabase, [current], to) },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
      }
    }

    const storedZone = current.place?.time_zone ?? null
    const venueId = venueLink.present ? venueLink.venueId : current.venue_id
    const zone = venueId === current.venue_id ? storedZone : await readVenueTimeZone(supabase, venueId)
    const typed = { date: dateValidation.sanitizedValue!, time: timeValidation.sanitizedValue!, zone }
    // `correct_start`: the member said that the clock is right where an older import stored another start (DR-519), so it is computed anew.
    const utcDateTime = body.correct_start === true ? showLocalToUTC(typed.date, typed.time, zone) : savedStart({ ...current, zone: storedZone }, typed)
    const sent: ShowFields = {
      title: titleValidation.sanitizedValue ?? null,
      date_time: utcDateTime.toISOString(),
      time_local: timeValidation.sanitizedValue ?? null,
      city: cityValidation.sanitizedValue ?? null,
      venue: venueValidation.sanitizedValue ?? null,
      ...(Object.hasOwn(body, 'ticket_url') ? { ticket_url: ticketUrlValidation.sanitizedValue || null } : {}),
      ...(Object.hasOwn(body, 'ticket_provider') ? { ticket_provider: providerValidation.data } : {}),
      google_photos_url: googlePhotosUrlValidation.sanitizedValue || null,
      ...(Object.hasOwn(body, 'poster_url') ? { poster_url: posterUrlValidation.sanitizedValue || null } : {}),
      notes: notesValidation.sanitizedValue || null,
      ...(venueLink.present ? { venue_id: venueLink.venueId } : {}),
      ...(Object.hasOwn(body, 'series_id') ? { series_id: seriesValidation.data || null } : {})
    }
    // What the member left as it was is not written: somebody else may have changed it since the form was opened.
    const fields = changedShowFields(sent, opened.data, typed, body.correct_start === true || (Array.isArray(body.set_times) && body.set_times.length > 0))
    const startsAt = fields.date_time ? utcDateTime : new Date(current.date_time)
    // The date of a postponed or cancelled show is the old one; its new date is a decision of its own (public.set_show_lifecycle, FT-0293).
    if (current.lifecycle_status && startsAt.getTime() !== Date.parse(current.date_time)) {
      return NextResponse.json({ error: `This show was ${current.lifecycle_status}. An administrator gives it a new date with “Change status” in its menu; everything else can be edited here.` }, { status: 409 })
    }

    // An administrator who adds an artist to a past show first sees what that changes for members (V2.3.1), as in an import; the second request
    // names what was seen. The answer names members and their badges, so nobody else gets it.
    const now = new Date()
    let seen: SeenEffect | null = null
    if (lineup.lineup && [new Date(current.date_time), startsAt].some((start) => hasShowStarted(start.toISOString(), now))) {
      // The epoch first, so that a change made while this reads is noticed when saving.
      const epoch = await isAdministrator(user.id) ? await readBadgeInputEpoch() : null
      const worked = epoch === null ? null : await editEffect(supabase, id, fields, lineup.lineup, lineupRevision, now)
      const effect = worked?.effect
      if (effect && effect.print !== body.effect_print) {
        return NextResponse.json({
          error: body.effect_print ? 'Something changed since you checked the effect. Nothing was saved: look at it again.' : 'Check first what this changes for members. Nothing was saved.', reason: 'effect', effect,
        }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (worked && epoch !== null) seen = { holds: worked.holds, epoch }
    }

    // The details and (when the request includes it) the lineup are saved in one transaction (public.save_show, B-54):
    // a refused lineup leaves the show exactly as it was. venue_id and series_id change only when the request names them.
    const details = extra.details(startsAt.toISOString(), zone)
    // A group named in the answer to the question above was seen, whichever group the form had loaded.
    const loaded = { ...opened.data, ...(body.series_from && body.series_from === current.series_id ? { series_id: current.series_id } : {}), ...expected.data }
    const save = (rest: SaveDetails | null) => saveShow(supabase, id, fields, lineup.lineup, lineupRevision, loaded, rest, seen, createRequest(request, user.id))
    let saved = await save(details)
    // The same save again after a lost answer: its set times are there already, so they are no conflict, and the rest is saved as usual.
    if (!saved.ok && saved.reason === 'set_times' && details && await setTimesAlreadySaved(supabase, id, details, lineup.lineup)) {
      saved = await save({ ...details, setTimes: [] })
    }

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.status === 500 ? 'Could not update show' : saved.error, reason: saved.reason },
        { status: saved.status }
      )
    }
    return NextResponse.json(saved.show)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
