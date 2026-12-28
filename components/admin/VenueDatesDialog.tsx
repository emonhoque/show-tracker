'use client'

// The time zone of a venue that has shows, saved together with their start times (FT-0404, DR-519). A show added while the venue had no zone
// was read on New York's clock, so for each one an administrator says what is right: the time that is written, or the stored start.
// The server works out the whole effect, and saves only what stands here.
import { useCallback, useEffect, useState } from 'react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Disclosure } from '@/components/ui/disclosure'
import { countLabel } from '@/lib/admin-directories'
import { failureText } from '@/lib/failure-text'
import { zoneOfShow } from '@/lib/show-calendar'
import { formatShowClock, formatUserTime } from '@/lib/time'
import type { VenueDatesPreview } from '@/lib/venue-dates/correction.server'
import { answerMeaning, needsAnswer, type Answer, type ShowMoment } from '@/lib/venue-dates/plan'
import './admin-directories.css'

type Load = { phase: 'loading' } | { phase: 'failed' } | { phase: 'ready'; preview: VenueDatesPreview }
type Show = VenueDatesPreview['shows'][number]

export function VenueDatesDialog({ venue, timeZone, onClose, onSaved }: {
  venue: { id: string; name: string }
  timeZone: string | null
  onClose: () => void
  onSaved: (shows: number) => void
}) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [reading, setReading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)

  const send = useCallback(async (given: Record<string, Answer>, print?: string, signal?: AbortSignal) => {
    const response = await fetch(`/api/venues/${venue.id}/dates`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ time_zone: timeZone, answers: given, ...(print ? { print } : {}) }),
    })
    return { response, data: await response.json().catch(() => ({})) }
  }, [venue.id, timeZone])

  useEffect(() => {
    const request = new AbortController()
    send(answers, undefined, request.signal).then(({ response, data }) => {
      if (!response.ok || !data.preview) throw new Error('load')
      setLoad({ phase: 'ready', preview: data.preview })
      setReading(false)
    }).catch(() => { if (!request.signal.aborted) { setLoad({ phase: 'failed' }); setReading(false) } })
    return () => request.abort()
  }, [answers, send])

  const answer = (id: string, value: Answer) => { setReading(true); setError(''); setAnswers((now) => ({ ...now, [id]: value })) }
  const preview = load.phase === 'ready' ? load.preview : null
  const given = (show: Show) => answers[show.id] ?? show.answer
  // A show whose two times disagree is asked about; the others keep what is written and can be looked at.
  const asked = preview?.shows.filter(needsAnswer) ?? []
  const agreeing = preview?.shows.filter((show) => !needsAnswer(show)) ?? []
  const open = asked.filter((show) => !given(show)).length

  // The clock its shows are read on already, and the server found nothing that would change: no question about a show, unless it is asked for.
  const plain = !!preview?.unchanged && !all

  const save = async () => {
    if (!preview || (open > 0 && !preview.unchanged)) return
    setSaving(true)
    setError('')
    try {
      const { response, data } = await send(answers, preview.print)
      if (response.status === 409 && data.preview) setLoad({ phase: 'ready', preview: data.preview })
      if (!response.ok) throw new Error(data.error || 'The time zone could not be saved.')
      onSaved(data.shows ?? 0)
    } catch (caught) {
      setError(failureText(caught, 'The time zone could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  const rows = (shows: Show[]) => (
    <div className="venue-dates-shows">
      {shows.map((show) => <ShowQuestion key={show.id} show={show} from={preview!.venue.time_zone} to={timeZone} value={given(show)} disabled={saving} onAnswer={(value) => answer(show.id, value)} />)}
    </div>
  )
  if (plain) {
    return (
      <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }}>
        <DialogContent size="form" busy={saving}>
          <DialogHeader>
            <DialogTitle>{timeZone ? `Set ${timeOf(timeZone)} for ${venue.name}?` : `Remove the time zone of ${venue.name}?`}</DialogTitle>
            <DialogDescription>{timeOf(timeZone)} is the clock its {countLabel(preview.shows.length, 'show')} {preview.shows.length === 1 ? 'has' : 'have'} already. The server has checked: no start time, date, figure, goal or badge changes.</DialogDescription>
          </DialogHeader>
          {asked.length > 0 && (
            <DialogBody>
              <p className="admin-card-lede">For {countLabel(asked.length, 'show')} the written time and the stored start do not agree already. That stays as it is. <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Check now</Button></p>
            </DialogBody>
          )}
          <DialogFooter error={error}>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={() => void save()} loading={saving} disabled={reading}>{saving ? 'Saving…' : timeZone ? 'Set time zone' : 'Remove time zone'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent size="complex" busy={saving}>
        <DialogHeader>
          <DialogTitle>Check the start times at {venue.name}</DialogTitle>
          <DialogDescription>
            {preview && `Its shows were read on ${timeOf(preview.venue.time_zone)}${preview.venue.time_zone ? '' : ', because it has no time zone'}. `}
            They will be read on {timeOf(timeZone)}. Nothing is saved until you confirm.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {load.phase === 'loading' && <AdminRecordsLoading label="Reading the shows of this venue" />}
          {load.phase === 'failed' && (
            <Alert tone="danger">The shows could not be read. Nothing was changed. <Button variant="ghost" onClick={() => { setLoad({ phase: 'loading' }); setReading(true); setAnswers((now) => ({ ...now })) }}>Try again</Button></Alert>
          )}
          {preview && (
            <>
              {asked.length > 0 && (
                <section aria-labelledby="venue-dates-asked">
                  <h3 id="venue-dates-asked" className="admin-section-title">{countLabel(asked.length, 'show')} to answer</h3>
                  <p className="admin-card-lede">The written time and the stored start of {asked.length === 1 ? 'this show' : 'these shows'} do not agree already. Look it up on the ticket or the poster.</p>
                  {rows(asked)}
                </section>
              )}
              {agreeing.length > 0 && (
                <Disclosure title={`${countLabel(agreeing.length, 'show')} ${agreeing.length === 1 ? 'keeps its' : 'keep their'} written time`} defaultOpen={asked.length === 0 && agreeing.length <= 4}
                  summary="Change one here if its written time was given on another clock.">
                  {rows(agreeing)}
                </Disclosure>
              )}
              <Effect preview={preview} stale={reading} />
            </>
          )}
        </DialogBody>
        <DialogFooter error={error}>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void save()} loading={saving} disabled={!preview || open > 0 || reading}>
            {saving ? 'Saving…' : open > 0 ? `${open} still to answer` : 'Save time zone and times'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const timeOf = (zone: string | null) => `${zoneOfShow(zone).split('/').at(-1)!.replaceAll('_', ' ')} time`
const clock = (moment: ShowMoment, zone: string | null) => formatUserTime(moment.start, moment.time, zone)

function ShowQuestion({ show, from, to, value, disabled, onAnswer }: {
  show: Show; from: string | null; to: string | null; value: Answer | null; disabled: boolean; onAnswer: (value: Answer) => void
}) {
  const name = `venue-dates-${show.id}`
  const options: Array<[Answer, ShowMoment, string]> = [
    ['written', show.written, 'The written time is right'],
    ['start', show.start, 'The stored start is right'],
  ]
  // Both answers save the same: there is nothing to choose, and two equal choices would only make somebody look for a difference.
  if (show.alike && show.sets === 0) {
    return (
      <div className="venue-dates-show">
        <strong>{show.title}</strong>
        <p className="admin-card-lede">
          {clock(show.written, to)}. {show.storedClock ? `Stored as ${formatShowClock(show.now.start, show.storedClock, from)}, which is the same moment: the written time and the stored start agree on the new clock.` : 'The written time and the stored start agree.'}
          {show.going > 0 && ` · ${show.going} going`}{show.recycled && ' · in the recycling bin'}
        </p>
      </div>
    )
  }
  return (
    <fieldset className="venue-dates-show" disabled={disabled}>
      <legend>{show.title}</legend>
      <p className="admin-card-lede">
        Shown now: {clock(show.now, from)}
        {show.storedClock && `, stored as ${formatShowClock(show.now.start, show.storedClock, from)}`}
        {show.going > 0 && ` · ${show.going} going`}{show.recycled && ' · in the recycling bin'}
      </p>
      {show.alike && <p className="admin-card-lede">Both come to the same start. They differ only for the {countLabel(show.sets, 'time')} in its timetable.</p>}
      {options.map(([answer, moment, label]) => (
        <label key={answer} className="venue-dates-answer" data-focus-proxy="">
          <input type="radio" name={name} value={answer} checked={value === answer} onChange={() => onAnswer(answer)} />
          <span><strong>{clock(moment, to)}</strong><small>{label}. {answerMeaning(show, answer)}</small></span>
        </label>
      ))}
    </fieldset>
  )
}

function Effect({ preview, stale }: { preview: VenueDatesPreview; stale: boolean }) {
  const { badges, keptDates, years, goals } = preview
  const lines = [
    ...years.map(({ year, members }) => `Shows in ${year} change for ${countLabel(members, 'member')}.`),
    ...(goals.changed > 0 ? [`The figure of ${countLabel(goals.changed, 'goal')} changes${goals.reached ? `; ${goals.reached} would be reached` : ''}${goals.noLongerReached ? `; ${goals.noLongerReached} would no longer be reached` : ''}.`] : []),
    ...(keptDates > 0 ? [`${countLabel(keptDates, 'badge')} ${keptDates === 1 ? 'keeps its' : 'keep their'} award date.`] : []),
  ]
  return (
    <section aria-labelledby="venue-dates-effect" aria-busy={stale} className="venue-dates-effect">
      <h3 id="venue-dates-effect" className="admin-section-title">What changes for members</h3>
      {lines.length === 0 && badges.length === 0 && <p className="admin-card-lede">Only the printed dates and times. No figure, goal or badge changes.</p>}
      {lines.length > 0 && <ul className="admin-samples">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
      {badges.length > 0 && (
        <>
          <p className="admin-card-lede">{countLabel(badges.length, 'badge')} would become possible. {badges.length === 1 ? 'It is' : 'They are'} held until you answer in Venues.</p>
          <ul className="admin-samples">{badges.map(({ member, badge, year }) => <li key={`${member}${badge}${year}`}>{member}: {badge}{year ? ` ${year}` : ''}</li>)}</ul>
        </>
      )}
      {(lines.length > 0 || badges.length > 0) && <p className="admin-card-lede">Badges that were earned stay, with their dates.</p>}
    </section>
  )
}
