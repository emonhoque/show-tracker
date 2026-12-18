'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, CircleDot } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Disclosure } from '@/components/ui/disclosure'
import { Button } from '@/components/ui/button'
import {
  INTEGRATION_STATE_LABELS, notificationAttention, stateForBackfill, stateForCalendarFeed, stateForPush, stateForReleaseMatching, stateForScheduler,
  stateForSpotify, type IntegrationFacts,
} from '@/lib/admin-integrations'
import { INTEGRATION_TAB_LABELS, type IntegrationTab } from '@/lib/admin-integrations-tabs'
import { matchingAttention } from '@/lib/release-apple-music'
import { formatAdminTimestamp } from '@/lib/admin-time'
import {
  DISCORD_BOTS, DISCORD_KINDS, attentionCounts, botActivity, effectiveChannel, presalesHaveNoChannel, type DiscordSettings,
} from '@/lib/discord-admin'
import { Facts, setLabel } from './IntegrationCard'
import type { DiscordLoad } from './DiscordAdmin'
import './admin-directories.css'
import './discord-admin.css'

// FT-0317: the Overview tab of Integrations & Jobs. One summary per tab, and what needs attention, taken from the records
// Show Tracker keeps (the same facts the tabs show). It runs nothing and judges nothing it cannot see: a count is a count,
// and nothing here gives a service a health label.

type Item = { key: string; text: string; tab: IntegrationTab; tone: 'danger' | 'warning' | 'info' }

export function attentionItems(facts: IntegrationFacts, discord: DiscordLoad): Item[] {
  const items: Item[] = []
  if (stateForSpotify(facts.spotify) === 'not_configured') items.push({ key: 'spotify', text: 'Spotify credentials are not set, so artist search and release sync are unavailable.', tab: 'music', tone: 'warning' })
  const matching = facts.release_matching
  if (!matching) items.push({ key: 'matching-unknown', text: 'The Apple Music matching status could not be read.', tab: 'music', tone: 'warning' })
  else {
    matchingAttention(matching, facts.generated_at).forEach((text, index) => items.push({ key: `matching-schedule-${index}`, text, tab: 'music', tone: 'warning' }))
    if (stateForReleaseMatching(matching, facts.generated_at) === 'failed') items.push({ key: 'matching', text: 'The last Apple Music matching run had failures.', tab: 'music', tone: 'danger' })
    if (matching.counts.failed > 0) items.push({ key: 'matching-failed', text: `${matching.counts.failed} Apple Music ${matching.counts.failed === 1 ? 'search' : 'searches'} failed and can be retried.`, tab: 'music', tone: 'danger' })
  }
  if (stateForBackfill(facts.badge_backfill, facts.cron_secret_configured) === 'failed') items.push({ key: 'backfill', text: 'The last badge backfill had failures.', tab: 'system', tone: 'danger' })
  notificationAttention(facts.notifications, facts.generated_at).forEach((text, index) => items.push({ key: `notifications-${index}`, text, tab: 'system', tone: 'warning' }))
  if (discord.phase === 'error') items.push({ key: 'discord-read', text: 'The Discord settings could not be read.', tab: 'discord', tone: 'warning' })
  if (discord.phase === 'ready') {
    const { settings } = discord
    const counts = attentionCounts(settings)
    if (!settings.server) items.push({ key: 'discord-server', text: 'No Discord server is set: no bot claims any work and nothing is announced.', tab: 'discord', tone: 'warning' })
    if (presalesHaveNoChannel(settings)) items.push({ key: 'discord-presales', text: 'Presale announcements will not be posted: Presales has no channel of its own and Shows is not set.', tab: 'discord', tone: 'warning' })
    if (counts.failed > 0) items.push({ key: 'discord-failed', text: `${counts.failed} Discord ${counts.failed === 1 ? 'delivery has' : 'deliveries have'} failed.`, tab: 'discord', tone: 'danger' })
    if (counts.uncertain > 0) items.push({ key: 'discord-uncertain', text: `${counts.uncertain} Discord ${counts.uncertain === 1 ? 'delivery is' : 'deliveries are'} uncertain: a post may have happened, so it is never retried automatically.`, tab: 'discord', tone: 'warning' })
    if (counts.pending > 0) items.push({ key: 'discord-pending', text: `${counts.pending} Discord ${counts.pending === 1 ? 'delivery is' : 'deliveries are'} waiting to be delivered.`, tab: 'discord', tone: 'info' })
  }
  return items
}

export function IntegrationsOverview({ facts, discord, onOpen }: { facts: IntegrationFacts; discord: DiscordLoad; onOpen: (tab: IntegrationTab) => void }) {
  const items = attentionItems(facts, discord)
  const matching = facts.release_matching
  return (
    <div className="grid gap-4">
      <section className="discord-section" aria-labelledby="overview-attention-heading">
        <h2 id="overview-attention-heading" className="discord-section-title">Needs attention</h2>
        {items.length === 0
          ? <p className="admin-card-lede">Nothing in Show Tracker’s records needs attention. That is not a check that every service is working.</p>
          : (
            <ul className="integrations-attention">
              {items.map((item) => (
                <li key={item.key}>
                  {item.tone === 'info' ? <CircleDot aria-hidden="true" className="size-4 shrink-0 text-primary" /> : <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-warning" />}
                  <span className="min-w-0 flex-1">{item.text}</span>
                  <Button variant="ghost" size="sm" onClick={() => onOpen(item.tab)}>Open {INTEGRATION_TAB_LABELS[item.tab]}</Button>
                </li>
              ))}
            </ul>
          )}
      </section>
      <ul className="admin-cards">
        <Summary title="Music" tab="music" onOpen={onOpen}
          summary={`Spotify ${INTEGRATION_STATE_LABELS[stateForSpotify(facts.spotify)].toLowerCase()} · ${facts.apple_music.linked} of ${facts.apple_music.artists} artists linked on Apple Music`}>
          <Facts rows={[
            ['Spotify release sync', INTEGRATION_STATE_LABELS[stateForSpotify(facts.spotify)]],
            ['Tracked artists', `${facts.spotify.tracked} of ${facts.spotify.artists}`],
            ['Apple Music artists linked', `${facts.apple_music.linked} of ${facts.apple_music.artists}`],
            ['Apple Music release matching', matching ? INTEGRATION_STATE_LABELS[stateForReleaseMatching(matching, facts.generated_at)] : 'Unknown'],
          ]} />
        </Summary>
        <Summary title="Discord" tab="discord" onOpen={onOpen}
          summary={discord.phase === 'ready' ? `${discord.settings.server ? 'Server set' : 'No server set'} · ${announced(discord.settings)} of ${DISCORD_KINDS.length} announcement types have a channel` : discord.phase === 'loading' ? 'Loading…' : 'Could not be read'}>
          <DiscordFacts discord={discord} />
        </Summary>
        <Summary title="System" tab="system" onOpen={onOpen}
          summary={`Notifications ${INTEGRATION_STATE_LABELS[stateForScheduler(facts.notifications.scheduler, facts.generated_at)].toLowerCase()} · push ${INTEGRATION_STATE_LABELS[stateForPush(facts.notifications.push)].toLowerCase()}`}>
          <Facts rows={[
            ['Scheduled notifications', INTEGRATION_STATE_LABELS[stateForScheduler(facts.notifications.scheduler, facts.generated_at)]],
            ['Web Push', INTEGRATION_STATE_LABELS[stateForPush(facts.notifications.push)]],
            ['Calendar feed', INTEGRATION_STATE_LABELS[stateForCalendarFeed(facts.notifications.calendar)]],
            ['Job secret', setLabel(facts.cron_secret_configured)],
            ['Badge backfill', INTEGRATION_STATE_LABELS[stateForBackfill(facts.badge_backfill, facts.cron_secret_configured)]],
            ['Last backfill', facts.badge_backfill.last ? formatAdminTimestamp(facts.badge_backfill.last.at) : 'None recorded'],
            ['Last bulk import', facts.bulk_import.recent[0] ? formatAdminTimestamp(facts.bulk_import.recent[0].at) : 'None recorded'],
          ]} />
        </Summary>
      </ul>
    </div>
  )
}

function Summary({ title, tab, summary, children, onOpen }: { title: string; tab: IntegrationTab; summary: ReactNode; children: ReactNode; onOpen: (tab: IntegrationTab) => void }) {
  return (
    <li>
      <Disclosure as="h3" title={title} summary={summary}>
        {children}
        <div className="admin-card-actions"><Button variant="outline" onClick={() => onOpen(tab)}>Open {INTEGRATION_TAB_LABELS[tab]}</Button></div>
      </Disclosure>
    </li>
  )
}

function DiscordFacts({ discord }: { discord: DiscordLoad }) {
  if (discord.phase === 'loading') return <p className="admin-card-lede" role="status">Loading the Discord settings…</p>
  if (discord.phase === 'error') return <p className="admin-card-lede">The Discord settings could not be read.</p>
  const { settings, at } = discord
  const counts = attentionCounts(settings)
  return (
    <Facts rows={[
      ['Authorized server', settings.server ? 'Set' : 'Not set: nothing is announced'],
      ['Announcement kinds with a channel', `${announced(settings)} of ${DISCORD_KINDS.length}`],
      ['Deliveries', (
        <span key="d" className="discord-count-list">
          <Badge variant={counts.pending ? 'info' : 'neutral'}>{counts.pending} pending</Badge>
          <Badge variant={counts.failed ? 'danger' : 'neutral'}>{counts.failed} failed</Badge>
          <Badge variant={counts.uncertain ? 'warning' : 'neutral'}>{counts.uncertain} uncertain</Badge>
        </span>
      )],
      ...DISCORD_BOTS.map((bot): [string, ReactNode] => {
        const activity = botActivity(bot.kind, settings, at)
        return [bot.name, activity.phase === 'asked' ? `Last asked for work ${activity.text}` : activity.text]
      }),
    ]} />
  )
}

/** How many of the four kinds resolve to a channel, the presale fallback included. */
const announced = (settings: DiscordSettings) => DISCORD_KINDS.filter((kind) => {
  const state = effectiveChannel(kind, settings).state
  return state === 'own' || state === 'fallback'
}).length
