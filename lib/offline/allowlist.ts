import { stageColorsOf } from '@/lib/companion/stage-colors'
import type { FestivalCompanion, FestivalDay, ShowCompanion } from '@/lib/companion/read.server'
import type { ShowWithMemberData } from '@/lib/show-read'
import type { MemberIdentity, RSVPSummary } from '@/lib/types'

/*
 * What the offline copy may hold (FT-0275): an explicit allowlist, applied on the server before the copy is sent and in the
 * browser before fresher page data is written into it (lib/offline/write-through.ts). The copy is stored on the device, so
 * it carries only what the offline pages draw. Never in it: email addresses, tokens or credentials of any kind, private album
 * links, expenses, merchandise, administrator-only information, or other members' private ticket records (those are never
 * read at all). Other members' names in the Going, Maybe and Not going lists are kept, as members see them online (owner,
 * 2026-12-18). A field not named here is dropped.
 */

const pickIdentity = (member: MemberIdentity): MemberIdentity => ({
  userId: member.userId,
  displayName: member.displayName,
  avatarUrl: member.avatarUrl,
  ...(member.username ? { username: member.username } : {}),
  ...(member.ticketStatus ? { ticketStatus: member.ticketStatus } : {}),
  ...(member.guests ? { guests: member.guests } : {}),
})

const pickRsvps = (rsvps: RSVPSummary): RSVPSummary => ({
  going: (rsvps.going ?? []).map(pickIdentity),
  maybe: (rsvps.maybe ?? []).map(pickIdentity),
  not_going: (rsvps.not_going ?? []).map(pickIdentity),
})

/** The fields of a show the offline pages use. */
export function pickShow(show: ShowWithMemberData): ShowWithMemberData {
  return {
    id: show.id,
    slug: show.slug ?? null,
    title: show.title,
    date_time: show.date_time,
    time_local: show.time_local,
    ...(show.lifecycle_status ? { lifecycle_status: show.lifecycle_status } : {}),
    ...(show.rescheduled_from ? { rescheduled_from: show.rescheduled_from } : {}),
    city: show.city,
    venue: show.venue,
    venue_id: show.venue_id ?? null,
    venue_slug: show.venue_slug ?? null,
    ...(show.venue_place ? { venue_place: { region: show.venue_place.region, country: show.venue_place.country } } : {}),
    // Dates and times are read in the venue's own zone, offline as online (DR-487).
    ...(show.venue_time_zone ? { venue_time_zone: show.venue_time_zone } : {}),
    series_id: show.series_id ?? null,
    series: show.series
      ? { id: show.series.id, slug: show.series.slug ?? null, name: show.series.name, type: show.series.type, artwork_url: show.series.artwork_url ?? null }
      : null,
    ticket_url: show.ticket_url ?? null,
    ticket_provider: show.ticket_provider ?? null,
    poster_url: show.poster_url ?? null,
    notes: show.notes ?? null,
    show_artists: show.show_artists ?? [],
    created_at: show.created_at,
    myStatus: show.myStatus ?? null,
    ...(show.myTicket ? {
      // The member's own ticket state: never a barcode, code or credential (none is stored anywhere in the application).
      myTicket: {
        status: show.myTicket.status,
        providerOverride: show.myTicket.providerOverride,
        accessMethod: show.myTicket.accessMethod,
        questionResolved: show.myTicket.questionResolved,
      },
    } : {}),
    ...(show.myGuests ? { myGuests: show.myGuests } : {}),
    rsvps: pickRsvps(show.rsvps),
  }
}

const pickPlanners = (planners: ShowCompanion['planners']) =>
  Object.fromEntries(Object.entries(planners).map(([id, members]) => [id, members.map((member) => ({ ...pickIdentity(member), userId: member.userId as string }))]))

export function pickShowCompanion(entry: ShowCompanion): ShowCompanion {
  return {
    viewerId: entry.viewerId,
    show: pickShow(entry.show),
    lineup: entry.lineup.map(({ id, slot, billed_name, billing }) => ({ id, slot, billed_name, billing })),
    schedule: entry.schedule,
    planners: pickPlanners(entry.planners),
    myPicks: entry.myPicks,
    details: entry.details,
    // An administrator switch; the offline page never uses it.
    autoTab: true,
    venue: entry.venue ? { name: entry.venue.name, address: entry.venue.address, city: entry.venue.city, region: entry.venue.region ?? null, country: entry.venue.country ?? null } : null,
    checklist: entry.checklist.map(({ id, builtin, label, done, created_at }) => ({ id, builtin, label, done, created_at })),
    window: entry.window,
    festival: entry.festival,
    scheduleEdit: entry.scheduleEdit ?? null,
  }
}

function pickDay(day: FestivalDay): FestivalDay {
  return {
    show: pickShow(day.show),
    venue: day.venue ? { name: day.venue.name, address: day.venue.address, city: day.venue.city, region: day.venue.region ?? null, country: day.venue.country ?? null } : null,
    schedule: day.schedule,
    details: day.details,
    autoTab: true,
    window: day.window,
    scheduleEdit: day.scheduleEdit ?? null,
  }
}

export function pickFestivalCompanion(entry: FestivalCompanion): FestivalCompanion {
  const { festival } = entry
  return {
    viewerId: entry.viewerId,
    festival: { id: festival.id, slug: festival.slug ?? null, name: festival.name, type: festival.type, description: festival.description ?? null, artwork_url: festival.artwork_url ?? null },
    days: entry.days.map(pickDay),
    planners: pickPlanners(entry.planners),
    myPicks: entry.myPicks,
    checklist: entry.checklist.map(({ id, builtin, label, done, created_at }) => ({ id, builtin, label, done, created_at })),
    window: entry.window,
    // The festival's reference information and look are saved with it, so a map link or a policy is there without signal. Its logo and
    // banner are addresses only: offline the picture may not load, and the page then shows the festival as it would without one.
    info: (entry.info ?? []).map(({ id, kind, title, body, url, sort_order, created_at }) => ({ id, kind, title, body, url, sort_order, created_at })),
    branding: entry.branding ? {
      accent: entry.branding.accent ?? null,
      logo_url: entry.branding.logo_url ?? null,
      banner_url: entry.branding.banner_url ?? null,
      stage_colors: stageColorsOf(entry.branding.stage_colors),
    } : null,
  }
}

