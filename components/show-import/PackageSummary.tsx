'use client'

// Step three of the import review (V2.2.5): everything the import will write, before it does. Presales start unticked because they are announced.
import type { ReactNode } from 'react'
import { ValueChange } from '@/components/import-export/ValueChange'
import { Alert } from '@/components/ui/alert'
import { Disclosure } from '@/components/ui/disclosure'
import { CheckboxField } from '@/components/ui/form'
import { asText } from '@/lib/data-transfer/kinds'
import { placeLabel } from '@/lib/place-label'
import { PRESALE_REMINDER_LEAD_MINUTES } from '@/lib/presales'
import { artistValues, detailApproved, venueValues } from '@/lib/show-import/details'
import { detailChanges, effectiveVenue, keptZones, plannedEntities, presaleProblem, summarize, type ReviewContext, type ShowDraft } from '@/lib/show-import/review'
import { chosen, createContext, type Plan } from '@/lib/show-import/review-state'
import { zoneOfShow } from '@/lib/show-calendar'
import { showLocalToUTC, zoneName } from '@/lib/time'
import { proposalWords } from './UpdateShowDialog'
import { formatImportDate, plural, writtenTime } from './words'

export function PackageSummary({ ctx, plans, details, onDetail, onPresale }: {
  ctx: ReviewContext
  plans: readonly Plan[]
  details: ReadonlyMap<string, boolean>
  onDetail: (key: string, yes: boolean) => void
  onPresale: (show: ShowDraft, at: number, patch: { selected?: boolean; shareable?: boolean }) => void
}) {
  const { creates, updates, open } = chosen(plans)
  const created = createContext(ctx, plans)
  const summary = summarize(created, new Map(plans.map(({ show, assessment }) => [show.import_id, assessment])))
  const added = updates.flatMap((plan) => plan.proposals.flatMap((proposal) => (proposal.kind === 'artist' && plan.approved.includes(proposal.key) ? [proposal.entry] : [])))
  const entities = plannedEntities(created, creates.map(({ show }) => show), added)
  const venues = entities.venues.flatMap((venue) => ('create' in venue ? [venue.create] : []))
  const artists = entities.artists.flatMap((artist) => ('create' in artist ? [artist.create] : []))
  const groups = entities.groups.flatMap((group) => ('create' in group ? [group.create.name] : []))
  const posters = new Set([...summary.posters, ...updates.flatMap((plan) => plan.proposals.flatMap((proposal) => (proposal.kind === 'poster' && plan.approved.includes(proposal.key) ? [proposal.value] : [])))]).size
  const refs = { venues: entities.venues.map(({ key }) => key), artists: entities.artists.map(({ key }) => key) }
  const changes = detailChanges(ctx, refs)
  const taking = plans.filter((plan) => plan.show.selected && plan.ready)
  const withPresales = taking.filter((plan) => plan.presales.length > 0)
  const leftOut = [
    ...keptZones(ctx, refs.venues).map(({ name, asked, kept }) => `${name}: the time zone ${asked} is left out. A show package does not change the time zone of a venue you already have. Its times are read as ${kept}.`),
    ...ctx.manifest.venues.filter(({ ref }) => refs.venues.includes(ref)).flatMap((venue) => venueValues(venue).refused.map((text) => `${venue.name}: ${text}`)),
    ...ctx.manifest.artists.filter(({ ref }) => refs.artists.includes(ref)).flatMap((artist) => artistValues(artist).refused.map((text) => `${artist.name}: ${text}`)),
    ...taking.flatMap(({ show }) => show.presales.flatMap((presale) => { const why = presaleProblem(presale, effectiveVenue(ctx, show.venue).zone, ctx.now); return why ? [`${show.title}: the presale of ${presale.provider} is left out. ${why}`] : [] })),
    ...creates.flatMap(({ show, assessment }) => assessment.issues.filter(({ level }) => level === 'warning').map(({ message }) => `${show.title}: ${message}`)),
    ...summary.unreferencedPosters.map((name) => `${name}: no show of the package uses this picture, so it is not imported.`),
    ...summary.notGrouped.map((title) => `${title}: stays without its group.`),
  ]
  const figures: Array<[number, string]> = [
    [creates.length, creates.length === 1 ? 'show added' : 'shows added'], [updates.length, updates.length === 1 ? 'show updated' : 'shows updated'], [artists.length, artists.length === 1 ? 'artist added' : 'artists added'],
    [venues.length, venues.length === 1 ? 'venue added' : 'venues added'], [groups.length, groups.length === 1 ? 'group added' : 'groups added'], [posters, posters === 1 ? 'poster' : 'posters'],
  ]
  return (
    <div className="import-step">
      {open > 0 && <Alert tone="warning">{plural(open, 'show')} {open === 1 ? 'stays' : 'stay'} out because something is still open.</Alert>}
      <dl className="import-figures">{figures.filter(([count]) => count > 0).map(([count, label]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>

      {updates.length > 0 && (
        <Block title="Updated shows">
          {updates.map((plan) => <li key={plan.show.import_id} className="transfer-row"><p className="transfer-name">{plan.target!.title} <span>{formatImportDate(plan.target!.date)}</span></p>
            <p className="transfer-muted">{plan.proposals.filter(({ key }) => plan.approved.includes(key)).map((proposal) => proposalWords(proposal).label).join(', ') || 'Only the presale below'}</p></li>)}
        </Block>
      )}
      {changes.length > 0 && (
        <Block title="Details of venues and artists you have">
          {changes.map((change) => (
            <li key={change.key} className="transfer-row">
              <CheckboxField checked={detailApproved(change, details)} onChange={(event) => onDetail(change.key, event.target.checked)}
                label={<>{change.name} <span className="transfer-field">{change.label}</span></>}
                description={<ValueChange from={change.type === 'replace' ? asText(change.from) : null} to={asText(change.to)} />} />
            </li>
          ))}
        </Block>
      )}
      {withPresales.length > 0 && (
        <Block title="Presales" note={`Off until ticked. A ticked presale is announced in Discord when you import, with a reminder ${PRESALE_REMINDER_LEAD_MINUTES} minutes before it starts.`}>
          {withPresales.flatMap(({ show, presales }) => presales.map((presale) => {
            const at = show.presales.indexOf(presale)
            const zone = presale.time_zone ?? zoneOfShow(effectiveVenue(ctx, show.venue).zone)
            const [day, time] = [presale.starts.slice(0, 10), presale.starts.slice(11)]
            return (
              <li key={`${show.import_id}:${at}`} className="transfer-row">
                <CheckboxField checked={presale.selected} onChange={(event) => onPresale(show, at, { selected: event.target.checked })} label={<>{show.title} <span className="transfer-field">{presale.provider}</span></>}
                  description={`${formatImportDate(day)}, ${writtenTime(time)} ${zoneName(showLocalToUTC(day, time, zone), zone)}`} />
                {presale.selected && presale.code && <div className="import-nested"><CheckboxField checked={presale.shareable} onChange={(event) => onPresale(show, at, { shareable: event.target.checked })} label={`Post the code ${presale.code} with it`} description="Only if everybody may use it. Unticked, the code is left out." /></div>}
              </li>
            )
          }))}
        </Block>
      )}
      {venues.length > 0 && <Disclosure title={`New venues (${venues.length})`}><ul className="transfer-rows">{venues.map((venue) => <li key={`${venue.name}:${venue.city}`} className="transfer-row"><p className="transfer-name">{venue.name}</p><p className="transfer-muted">{[placeLabel(venue), venue.address, zoneName(new Date(), venue.time_zone)].filter(Boolean).join(', ')}</p></li>)}</ul></Disclosure>}
      {artists.length > 0 && <Disclosure title={`New artists (${artists.length})`}><p className="import-names">{artists.map(({ name, spotify_id }) => (spotify_id ? name : `${name} (without Spotify)`)).join(', ')}</p></Disclosure>}
      {groups.length > 0 && <Disclosure title={`New groups (${groups.length})`}><p className="import-names">{groups.join(', ')}</p></Disclosure>}
      {leftOut.length > 0 && <Disclosure title={`Left out or worth a look (${leftOut.length})`}><ul className="transfer-rows">{leftOut.map((text, index) => <li key={index} className="transfer-row"><p className="transfer-muted">{text}</p></li>)}</ul></Disclosure>}
    </div>
  )
}

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="transfer-section">
      <div className="transfer-section-head"><h3>{title}</h3></div>
      {note && <p className="transfer-muted import-block-note">{note}</p>}
      <ul className="transfer-rows">{children}</ul>
    </section>
  )
}
