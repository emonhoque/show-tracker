'use client'

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Inbox, RefreshCw } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { useToast } from '@/components/ui/toast'
import { formatAdminTimestamp } from '@/lib/admin-time'
import {
  DEFAULT_TIME_ZONE, DELIVERY_STATUSES, botActivity, presalesHaveNoChannel, DISCORD_BOTS, DISCORD_KINDS, KIND_LABELS, LEDGER_KINDS, STATUS_LABELS,
  changesChannel, changesServer, effectiveChannel, effectiveChannelText, snowflakeError, timeZoneError, todayInNewYork,
  type DeliveryPage, type DeliveryStatus, type DiscordKind, type DiscordSettings, type LedgerKind,
} from '@/lib/discord-admin'
import { Facts, environmentLabel } from './IntegrationCard'
import './admin-directories.css'
import './discord-admin.css'

// FT-0317 (DEC-607): the Discord tab of Integrations & Jobs. Administrators only (the routes and the database functions check).
// It sets the one authorized server and where each kind of announcement goes, and reads the delivery history and each bot's
// queue. Read from /api/admin/discord*, written through the same routes; nothing here calls Discord, and no credential or
// token is held, shown or stored. A bot is never given a health label: the only evidence is the time it last
// asked for work, which shows that its delivery loop ran and nothing about Discord itself.

export type DiscordLoad = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; settings: DiscordSettings; at: string }

type Saved = { ok: true; settings: DiscordSettings } | { ok: false; error: string }

async function save(url: string, body: Record<string, unknown>): Promise<Saved> {
  try {
    const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body) })
    const data = await response.json().catch(() => null) as (DiscordSettings & { error?: string }) | null
    if (!response.ok) return { ok: false, error: response.status < 500 && typeof data?.error === 'string' ? data.error : 'Something went wrong. Try again.' }
    if (!data?.destinations || !data.bots) return { ok: false, error: 'Something went wrong. Try again.' }
    return { ok: true, settings: data }
  } catch {
    return { ok: false, error: 'Could not reach Show Tracker. Check your connection and try again.' }
  }
}

export function DiscordTab({ load, onLoaded, onRetry, retired }: {
  load: DiscordLoad
  /** The settings after a save (the routes answer with them), so the page and the Overview agree without another read. */
  onLoaded: (settings: DiscordSettings) => void
  onRetry: () => void
  /** The retired web-to-Discord notice card, kept as it was (its removal awaits the owner). */
  retired: ReactNode
}) {
  const [changes, setChanges] = useState(0)
  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading Discord settings" />
  if (load.phase === 'error') {
    return (
      <div className="grid gap-4">
        <ErrorState title="Could not load the Discord settings" description="Check your connection and try again." onRetry={onRetry} />
        {retired}
      </div>
    )
  }
  const { settings, at } = load
  const saved = (next: DiscordSettings) => { onLoaded(next); setChanges((n) => n + 1) }
  return (
    <div className="admin-directory-page">
      {settings.environment !== 'production' && (
        <Alert tone="info">
          This is not production ({environmentLabel(settings.environment)}). What you set here is kept in this deployment’s own database, and the bots deliver only for the production database.
        </Alert>
      )}
      <section className="discord-section" aria-labelledby="discord-server-heading">
        <h2 id="discord-server-heading" className="discord-section-title">Authorized server</h2>
        <ul className="admin-cards"><ServerCard key={`${settings.server?.guild_id}|${settings.server?.time_zone}|${settings.server?.updated_at}`} settings={settings} onSaved={saved} /></ul>
      </section>
      <section className="discord-section" aria-labelledby="discord-destinations-heading">
        <h2 id="discord-destinations-heading" className="discord-section-title">Announcements</h2>
        <p className="admin-card-lede">Where each kind of announcement goes. A kind with no channel is not announced. Show Tracker holds the configuration; the bots read it.</p>
        <ul className="admin-cards">
          {DISCORD_KINDS.map((kind) => {
            const record = settings.destinations[kind]
            return <DestinationCard key={`${kind}|${record.channel_id}|${record.role_id}|${record.announce_from}|${record.time_zone}|${record.updated_at}`} kind={kind} settings={settings} onSaved={saved} />
          })}
        </ul>
      </section>
      <section className="discord-section" aria-labelledby="discord-bots-heading">
        <h2 id="discord-bots-heading" className="discord-section-title">Bots</h2>
        <p className="admin-card-lede">When each bot last asked for work, and how many of its deliveries are waiting, failed or uncertain. The time shows that its delivery loop ran. It does not show that Discord is reachable or that a message arrived.</p>
        <ul className="admin-cards">
          {DISCORD_BOTS.map((bot) => <BotCard key={bot.kind} bot={bot} settings={settings} now={at} />)}
        </ul>
      </section>
      <DeliveryHistory reloadKey={changes} />
      {retired && (
      <section className="discord-section" aria-labelledby="discord-retired-heading">
        <h2 id="discord-retired-heading" className="discord-section-title">Retired web-to-Discord notice</h2>
        <p className="admin-card-lede">Before Event Bot, the website itself posted a notice when a show was added. That notice is retired and its bot is gone. The card below is kept as it was until the owner decides whether to remove it; it is not how shows are announced now.</p>
        <ul className="admin-cards">{retired}</ul>
      </section>
      )}
    </div>
  )
}

// -- The server -----------------------------------------------------------------------------------------------------

function ServerCard({ settings, onSaved }: { settings: DiscordSettings; onSaved: (settings: DiscordSettings) => void }) {
  const { showToast } = useToast()
  const server = settings.server
  const [guild, setGuild] = useState(server?.guild_id ?? '')
  const [zone, setZone] = useState(server?.time_zone ?? DEFAULT_TIME_ZONE)
  const [submitted, setSubmitted] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const guildTrim = guild.trim()
  const guildError = guildTrim === '' ? 'Enter the server id.' : snowflakeError(guild, 'The server id')
  const zoneError = timeZoneError(zone)
  const dirty = guildTrim !== (server?.guild_id ?? '') || zone.trim() !== (server?.time_zone ?? DEFAULT_TIME_ZONE)
  const needsConfirm = changesServer(server, guildTrim)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    setError('')
    if (guildError || zoneError) return
    if (needsConfirm) setConfirming(true)
    else void write(false)
  }

  const write = async (confirmed: boolean) => {
    setBusy(true)
    setError('')
    const result = await save('/api/admin/discord/server', { guild_id: guildTrim, time_zone: zone.trim() || null, ...(confirmed ? { confirmed: true } : {}) })
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    setConfirming(false)
    showToast({ title: 'Server saved', description: 'The change is recorded in the Audit Log.', type: 'success', duration: 5000 })
    onSaved(result.settings)
  }

  return (
    <li className="admin-card">
      <div className="admin-card-head">
        <h3 className="admin-card-title">Discord server</h3>
        <Badge variant={server ? 'info' : 'warning'}>{server ? 'Server set' : 'Not set'}</Badge>
      </div>
      <p className="admin-card-lede">
        {server
          ? 'Commands, interactions and deliveries are restricted to this server. Records of any other server are never delivered.'
          : 'Not set: no server is authorized, so no bot claims any work and nothing is announced.'}
      </p>
      <Facts rows={[
        ['Server id', <span key="id" className="discord-id">{server?.guild_id ?? 'Not set'}</span>],
        ['Time zone', server?.time_zone ?? `Not set (${DEFAULT_TIME_ZONE} when the server is first saved)`],
        ['Last changed', server?.updated_at ? formatAdminTimestamp(server.updated_at) : 'Never'],
      ]} />
      <form className="discord-form" onSubmit={submit} noValidate aria-label="Authorized server">
        <div className="discord-form-fields">
          <Field label="Server id" required description="Digits only: in Discord, turn on Developer Mode, then right-click the server and choose Copy Server ID." error={(submitted || guild !== (server?.guild_id ?? '')) && guildError ? guildError : undefined}>
            <Input value={guild} onChange={(event) => setGuild(event.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={40} />
          </Field>
          <Field label="Time zone" description="Used for presale times, and for birthdays unless they have their own." error={(submitted || zone !== (server?.time_zone ?? DEFAULT_TIME_ZONE)) && zoneError ? zoneError : undefined}>
            <Input value={zone} onChange={(event) => setZone(event.target.value)} autoComplete="off" spellCheck={false} maxLength={64} placeholder={DEFAULT_TIME_ZONE} />
          </Field>
        </div>
        {error && !confirming && <Alert tone="danger">{error}</Alert>}
        <div className="admin-card-actions">
          <Button type="submit" disabled={!dirty || busy} loading={busy && !confirming}>Save server</Button>
        </div>
      </form>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} tone={server ? 'destructive' : 'default'}
        title={server ? 'Change the authorized server?' : 'Set the authorized server?'}
        description={server
          ? `Bots will work only for server ${guildTrim} instead of ${server.guild_id}. Pending show announcements follow the change. It is recorded in the Audit Log.`
          : `Bots will work only for server ${guildTrim}. Nothing is announced until a channel is set for a kind of announcement. It is recorded in the Audit Log.`}
        confirmLabel={server ? 'Change server' : 'Set server'} loadingLabel="Saving…" loading={busy} error={error}
        onConfirm={() => void write(true)} />
    </li>
  )
}

// -- A destination --------------------------------------------------------------------------------------------------

// DEC-617 / DEC-618: Event Bot is activated by the owner when they choose, not at launch. These words say how, in plain terms.
const OVERDUE_RULE = 'More than 12 hours late: cancelled when Event Bot first claims, never posted. Less than 12 hours late: will post when Event Bot starts.'

function ShowsGuidance({ set }: { set: boolean }) {
  return (
    <div className="discord-note" data-guidance="shows">
      {set
        ? <p>Event Bot is switched on by this channel. To deactivate it, clear the channel and save: the database stops handing out show announcements. Clearing does not cancel announcements already queued, and there is no bulk cancel.</p>
        : <p>Event Bot is not active: while Shows has no channel, no show announcements are queued and it has nothing to post. This is expected. Leave Shows unset until you activate Event Bot.</p>}
      <p>{set ? 'Setting this channel queued' : 'Setting this channel queues'} announcements only for shows whose announcement time (noon, three New York days before the show) is still ahead. Nothing from the past is posted.</p>
      <p>Overdue announcements: {OVERDUE_RULE} Before activating, check the delivery history for Show announcements with status Pending.</p>
    </div>
  )
}

const KIND_LEDE: Record<DiscordKind, string> = {
  shows: 'Event Bot announces each upcoming show here, three days ahead. Event Bot stays off until this channel is set.',
  presales: 'QueueAnon announces presales and their reminders here, on its own channel and role, whether or not Shows is set. With no channel of its own it falls back to the shows channel.',
  releases: 'Beep Boop announces new releases from tracked artists here, from the boundary date on. Moving the channel re-announces nothing.',
  birthdays: 'Beep Boop posts birthdays here. Birthdays take no mention role and may use their own time zone.',
}

function DestinationCard({ kind, settings, onSaved }: { kind: DiscordKind; settings: DiscordSettings; onSaved: (settings: DiscordSettings) => void }) {
  const { showToast } = useToast()
  const record = settings.destinations[kind]
  const [channel, setChannel] = useState(record.channel_id ?? '')
  const [role, setRole] = useState(record.role_id ?? '')
  const [from, setFrom] = useState(record.announce_from ?? '')
  const [zone, setZone] = useState(record.time_zone ?? '')
  const [today] = useState(() => todayInNewYork())
  const [submitted, setSubmitted] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = KIND_LABELS[kind]

  const channelTrim = channel.trim()
  const roleTrim = role.trim()
  const channelError = snowflakeError(channel, 'The channel id')
  const roleError = kind === 'birthdays' ? null : snowflakeError(role, 'The role id')
  const zoneError = kind === 'birthdays' ? timeZoneError(zone) : null
  const fromError = kind === 'releases' && from && from !== record.announce_from && from < today ? 'The boundary can be today or later, or the date already saved.' : null
  const dirty = channelTrim !== (record.channel_id ?? '') || roleTrim !== (record.role_id ?? '') || from !== (record.announce_from ?? '') || zone.trim() !== (record.time_zone ?? '')
  const needsConfirm = changesChannel(record.channel_id, channelTrim || null)
  const shown = (value: string, saved: string | null, problem: string | null) => ((submitted || value.trim() !== (saved ?? '')) && problem ? problem : undefined)
  const effective = effectiveChannel(kind, settings)
  // Presales with no channel of its own uses the shows channel; with Shows unset too, nothing would be posted.
  const presalesSilent = kind === 'presales' && presalesHaveNoChannel(settings, channelTrim || null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSubmitted(true)
    setError('')
    if (channelError || roleError || zoneError || fromError) return
    if (needsConfirm) setConfirming(true)
    else void write(false)
  }

  const write = async (confirmed: boolean) => {
    setBusy(true)
    setError('')
    const result = await save('/api/admin/discord/destinations', {
      kind, channel_id: channelTrim || null,
      ...(kind === 'birthdays' ? { time_zone: zone.trim() || null } : { role_id: roleTrim || null }),
      ...(kind === 'releases' && from ? { announce_from: from } : {}),
      ...(confirmed ? { confirmed: true } : {}),
    })
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    setConfirming(false)
    showToast({ title: `${label} saved`, description: 'The change is recorded in the Audit Log.', type: 'success', duration: 5000 })
    onSaved(result.settings)
  }

  const presalesLoseFallback = kind === 'shows' && !channelTrim && !settings.destinations.presales.channel_id
  const confirmText = kind === 'shows' && !record.channel_id
    ? `This queues show announcements for Event Bot, for shows whose announcement time is still ahead, and Event Bot posts them once it runs. Nothing from the past is posted. ${OVERDUE_RULE} It is recorded in the Audit Log.`
    : kind === 'shows' && !channelTrim
      ? `Clearing the Shows channel stops Event Bot being handed show announcements. It does not cancel announcements already queued, and there is no bulk cancel.${presalesLoseFallback ? ' Presales has no channel of its own, so presale announcements will not be posted either.' : ''} It is recorded in the Audit Log.`
      : !record.channel_id
        ? `${label} will be announced in channel ${channelTrim}. It is recorded in the Audit Log.`
        : !channelTrim
          ? `${label} will no longer have a channel of its own${kind === 'presales' ? `: presales will use the shows channel${settings.destinations.shows.channel_id ? '' : ', which is not set, so presale announcements will not be posted'}` : ', so nothing will be announced'}. It is recorded in the Audit Log.`
          : `${label} will be announced in channel ${channelTrim} instead of ${record.channel_id}. It is recorded in the Audit Log.${kind === 'shows' ? ' Pending show announcements follow the change.' : ''}`

  return (
    <li className="admin-card">
      <div className="admin-card-head">
        <h3 className="admin-card-title">{label}</h3>
        <Badge variant={effective.state === 'not_set' ? 'neutral' : effective.state === 'no_server' ? 'warning' : 'info'}>
          {effective.state === 'not_set' ? 'Not set' : effective.state === 'no_server' ? 'Needs a server' : effective.state === 'fallback' ? 'Uses the shows channel' : 'Channel set'}
        </Badge>
      </div>
      <p className="admin-card-lede">{KIND_LEDE[kind]}</p>
      {kind === 'shows' && <ShowsGuidance set={Boolean(record.channel_id)} />}
      <Facts rows={[
        ['Channel in effect', <span key="c" className="discord-id">{effectiveChannelText(kind, settings)}</span>],
        ...(kind === 'birthdays' ? [] : [['Mention role', <span key="r" className="discord-id">{record.role_id ?? 'Not set: no one is mentioned'}</span>] as [string, ReactNode]]),
        ...(kind === 'releases' ? [['Announced from', record.announce_from ?? 'Not set yet: it is today (New York) when a channel is first saved'] as [string, ReactNode]] : []),
        ...(kind === 'birthdays' ? [['Time zone', record.time_zone ?? `The server’s${settings.server ? ` (${settings.server.time_zone})` : ''}`] as [string, ReactNode]] : []),
        ['Last changed', record.updated_at ? formatAdminTimestamp(record.updated_at) : 'Never'],
      ]} />
      <form className="discord-form" onSubmit={submit} noValidate aria-label={`${label} destination`}>
        <div className="discord-form-fields">
          <Field label="Channel id" description={kind === 'presales' ? 'Leave blank to use the shows channel.' : 'Leave blank to announce nothing.'} error={shown(channel, record.channel_id, channelError)}>
            <Input value={channel} onChange={(event) => setChannel(event.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={40} />
          </Field>
          {kind !== 'birthdays' && (
            <Field label="Mention role id" description="Leave blank to mention no one." error={shown(role, record.role_id, roleError)}>
              <Input value={role} onChange={(event) => setRole(event.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={40} />
            </Field>
          )}
          {kind === 'releases' && (
            <Field label="Announce releases from" description="Releases dated before this day are not announced. Today or later." error={fromError ?? undefined}>
              <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </Field>
          )}
          {kind === 'birthdays' && (
            <Field label="Time zone" description="Leave blank to use the server’s time zone." error={shown(zone, record.time_zone, zoneError)}>
              <Input value={zone} onChange={(event) => setZone(event.target.value)} autoComplete="off" spellCheck={false} maxLength={64} placeholder={settings.server?.time_zone ?? DEFAULT_TIME_ZONE} />
            </Field>
          )}
        </div>
        {presalesSilent && (
          <Alert tone="warning">Presale announcements will not be posted: Presales has no channel of its own and Shows is not set, so there is no channel to fall back to. Set a Presales channel so QueueAnon can post while Event Bot is off.</Alert>
        )}
        {error && !confirming && <Alert tone="danger">{error}</Alert>}
        <div className="admin-card-actions">
          <Button type="submit" disabled={!dirty || busy} loading={busy && !confirming}>Save {label.toLowerCase()}</Button>
        </div>
      </form>
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} tone={record.channel_id ? 'destructive' : 'default'}
        title="Change where announcements go?" description={confirmText}
        confirmLabel="Save change" loadingLabel="Saving…" loading={busy} error={error}
        onConfirm={() => void write(true)} />
    </li>
  )
}

// -- Bots -----------------------------------------------------------------------------------------------------------

function BotCard({ bot, settings, now }: { bot: (typeof DISCORD_BOTS)[number]; settings: DiscordSettings; now: string }) {
  const record = settings.bots[bot.kind]
  const activity = botActivity(bot.kind, settings, now)
  const count = (value: number, tone: 'danger' | 'warning' | 'info') => <Badge variant={value > 0 ? tone : 'neutral'}>{value}</Badge>
  return (
    <li className="admin-card">
      <div className="admin-card-head">
        <h3 className="admin-card-title">{bot.name}</h3>
        <span className="discord-count-list">
          <Badge variant="outline">{KIND_LABELS[bot.kind]}</Badge>
          <Badge variant={activity.phase === 'asked' ? 'info' : 'neutral'}>{activity.label}</Badge>
        </span>
      </div>
      <p className="admin-card-lede">{bot.does}</p>
      <Facts rows={[
        ['Last asked for work', activity.text],
        ['Pending', count(record.pending, 'info')],
        ['Failed', count(record.failed, 'danger')],
        ['Uncertain', count(record.uncertain, 'warning')],
      ]} />
      {record.uncertain > 0 && <p className="discord-note">Uncertain: a post may have happened, so it is never retried automatically. Check the channel by hand.</p>}
    </li>
  )
}

// -- The delivery history -------------------------------------------------------------------------------------------

type History = { phase: 'loading' } | { phase: 'error' } | { phase: 'ready'; data: DeliveryPage; at: number }
const STATUS_TONES: Record<DeliveryStatus, 'info' | 'success' | 'danger' | 'warning' | 'outline'> = {
  pending: 'info', claiming: 'info', sent: 'success', failed: 'danger', uncertain: 'warning', cancelled: 'outline',
}

/** A show announcement still Pending after its scheduled time. The database cancels one more than 12 hours late when Event Bot first claims it. */
const isOverdue = (row: { kind: string; status: string; scheduled_for: string | null }, now: number) =>
  row.kind === 'shows' && row.status === 'pending' && row.scheduled_for !== null && Date.parse(row.scheduled_for) < now

function DeliveryHistory({ reloadKey }: { reloadKey: number }) {
  const [kind, setKind] = useState<LedgerKind | ''>('')
  const [status, setStatus] = useState<DeliveryStatus | ''>('')
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [history, setHistory] = useState<History>({ phase: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ page: String(page) })
    if (kind) query.set('kind', kind)
    if (status) query.set('status', status)
    fetch(`/api/admin/discord/deliveries?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as DeliveryPage | null
        if (!response.ok || !Array.isArray(data?.rows)) throw new Error('load')
        setHistory({ phase: 'ready', data, at: Date.now() })
      })
      .catch(() => { if (!controller.signal.aborted) setHistory({ phase: 'error' }) })
    return () => controller.abort()
  }, [kind, status, page, attempt, reloadKey])

  const reload = () => { setHistory({ phase: 'loading' }); setAttempt((n) => n + 1) }
  const filtered = kind !== '' || status !== ''
  const pages = history.phase === 'ready' ? Math.max(1, Math.ceil(history.data.total / history.data.page_size)) : 1
  const change = (apply: () => void) => { apply(); setPage(1); setHistory({ phase: 'loading' }) }

  return (
    <section className="discord-section" aria-labelledby="discord-history-heading">
      <h2 id="discord-history-heading" className="discord-section-title">Delivery history</h2>
      <p className="admin-card-lede">Every announcement the bots were asked to deliver, newest first. Read only.</p>
      <div className="discord-filters">
        <Field label="Kind">
          <NativeSelect value={kind} onChange={(event) => change(() => setKind(event.target.value as LedgerKind | ''))}>
            <option value="">All kinds</option>
            {LEDGER_KINDS.map((value) => <option key={value} value={value}>{KIND_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Status">
          <NativeSelect value={status} onChange={(event) => change(() => setStatus(event.target.value as DeliveryStatus | ''))}>
            <option value="">All statuses</option>
            {DELIVERY_STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {history.phase === 'loading' && <AdminRecordsLoading label="Loading the delivery history" />}
      {history.phase === 'error' && <ErrorState title="Could not load the delivery history" description="Check your connection and try again." onRetry={reload} />}
      {history.phase === 'ready' && (history.data.rows.length === 0
        ? (
          <EmptyState icon={Inbox} title={filtered ? 'No deliveries match these filters' : 'No deliveries yet'}
            description={filtered ? 'Try another kind or status.' : 'Announcements appear here once a server and a channel are set and something is due.'}
            actionLabel={filtered ? undefined : 'Check again'} onAction={filtered ? undefined : reload} />
        )
        : (
          <>
            {history.data.rows.some((row) => isOverdue(row, history.at)) && <p className="discord-note" data-guidance="overdue">Overdue show announcements. {OVERDUE_RULE}</p>}
            <div className="admin-runs-wrap">
              <table className="admin-runs discord-deliveries">
                <caption className="sr-only">Discord delivery history, page {history.data.page} of {pages}</caption>
                <thead>
                  <tr>
                    <th scope="col">Announcement</th><th scope="col">Status</th><th scope="col">Scheduled</th><th scope="col">Next attempt</th>
                    <th scope="col">Sent</th><th scope="col">Attempts</th><th scope="col">Last error</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.rows.map((row, index) => (
                    <tr key={`${row.kind}-${row.title}-${row.scheduled_for}-${index}`}>
                      <td><span className="discord-title"><strong>{row.title}</strong><span>{KIND_LABELS[row.kind]}</span></span></td>
                      <td>
                        <span className="discord-count-list">
                          <Badge variant={STATUS_TONES[row.status]}>{STATUS_LABELS[row.status]}</Badge>
                          {isOverdue(row, history.at) && <Badge variant="warning">Overdue</Badge>}
                        </span>
                      </td>
                      <td>{formatAdminTimestamp(row.scheduled_for, 'Not scheduled')}</td>
                      <td>{formatAdminTimestamp(row.next_attempt_at, 'None')}</td>
                      <td>{formatAdminTimestamp(row.sent_at, 'Not sent')}</td>
                      <td>{row.attempts}</td>
                      <td className="discord-error">{row.last_error ?? 'None'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav className="admin-pager" aria-label="Delivery history pages">
              <Button variant="outline" onClick={() => { setPage(page - 1); setHistory({ phase: 'loading' }) }} disabled={page <= 1}><ChevronLeft aria-hidden="true" />Previous</Button>
              <span className="admin-pager-status" role="status">Page {history.data.page} of {pages} · {history.data.total} {history.data.total === 1 ? 'delivery' : 'deliveries'}</span>
              <Button variant="outline" onClick={() => { setPage(page + 1); setHistory({ phase: 'loading' }) }} disabled={page >= pages}>Next<ChevronRight aria-hidden="true" /></Button>
              <Button variant="ghost" onClick={reload}><RefreshCw aria-hidden="true" />Refresh</Button>
            </nav>
          </>
        ))}
    </section>
  )
}
