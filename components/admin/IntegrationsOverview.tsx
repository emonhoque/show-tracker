'use client'

import { AlertTriangle, CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  matchingNotices, matchingWords, notificationAttention, stateForBackfill, stateForSpotify, type IntegrationFacts, type StateTone,
} from '@/lib/admin-integrations'
import { INTEGRATION_TAB_LABELS, type IntegrationTab } from '@/lib/admin-integrations-tabs'
import { adminAgo } from '@/lib/admin-time'
import { DISCORD_KINDS, attentionCounts, effectiveChannel, presalesHaveNoChannel, type DiscordSettings } from '@/lib/discord-admin'
import { alertsLine, monitoringNotices } from '@/lib/admin-monitoring'
import { spotifyRefreshNotices } from '@/lib/spotify-refresh'
import type { MonitoringLoad } from './AlertsAdmin'
import type { DiscordLoad } from './DiscordAdmin'
import './admin-directories.css'
import './discord-admin.css'

// FT-0317, simplified in the V2.2 UI audit: the Overview tab of Integrations & Jobs. What needs attention, then one row per area
// with a sentence and the way to its tab; every fact lives on the tab it belongs to. All of it is taken from the records Show
// Tracker keeps. It runs nothing and judges nothing it cannot see: a count is a count, and no service gets a health label.

type Item = { key: string; text: string; tab: IntegrationTab; tone: StateTone }

export function attentionItems(facts: IntegrationFacts, discord: DiscordLoad, monitoring: MonitoringLoad): Item[] {
  const items: Item[] = []
  const add = (tab: IntegrationTab, key: string, tone: StateTone, text: string) => items.push({ key, text, tab, tone })
  if (stateForSpotify(facts.spotify) === 'not_configured') add('music', 'spotify', 'warning', 'Spotify credentials are not set, so artist search and release sync are unavailable.')
  if (facts.spotify_refresh) spotifyRefreshNotices(facts.spotify_refresh, facts.spotify.configured, facts.generated_at).forEach(({ tone, text }, index) => add('music', `spotify-refresh-${index}`, tone, text))
  matchingNotices(facts.release_matching, facts.generated_at).forEach(({ tone, text }, index) => add('music', `matching-${index}`, tone, text))
  const backfill = stateForBackfill(facts.badge_backfill, facts.cron_secret_configured)
  if (backfill === 'failed') add('system', 'backfill', 'danger', 'The last badge backfill had failures.')
  if (backfill === 'not_configured') add('system', 'job-secret', 'warning', 'The job secret is not set, so scheduled jobs and the badge backfill cannot run.')
  notificationAttention(facts.notifications, facts.generated_at).forEach(({ tone, text }, index) => add('system', `notifications-${index}`, tone, text))
  if (discord.phase === 'error') add('discord', 'discord-read', 'warning', 'The Discord settings could not be read.')
  if (discord.phase === 'ready') {
    const { settings } = discord
    const counts = attentionCounts(settings)
    if (!settings.server) add('discord', 'discord-server', 'warning', 'No Discord server is set: no bot claims any work and nothing is announced.')
    // Without a server nothing is announced at all, so the presale channel is not a second problem.
    else if (presalesHaveNoChannel(settings)) add('discord', 'discord-presales', 'warning', 'Presale announcements will not be posted: Presales has no channel of its own and Shows is not set.')
    if (counts.failed > 0) add('discord', 'discord-failed', 'danger', `${counts.failed} Discord ${counts.failed === 1 ? 'delivery has' : 'deliveries have'} failed.`)
    if (counts.uncertain > 0) add('discord', 'discord-uncertain', 'warning', `${counts.uncertain} Discord ${counts.uncertain === 1 ? 'delivery is' : 'deliveries are'} uncertain: a post may have happened, so it is never retried automatically.`)
  }
  if (monitoring.phase === 'error') add('alerts', 'alerts-read', 'warning', 'The alerts could not be read.')
  if (monitoring.phase === 'ready') monitoringNotices(monitoring.status).forEach(({ tone, text }, index) => add('alerts', `alerts-${index}`, tone, text))
  // Failures first; the order within each kind stays Music, System, Discord, Alerts.
  return [...items.filter((item) => item.tone === 'danger'), ...items.filter((item) => item.tone === 'warning')]
}

export function IntegrationsOverview({ facts, discord, monitoring, onOpen }: { facts: IntegrationFacts; discord: DiscordLoad; monitoring: MonitoringLoad; onOpen: (tab: IntegrationTab) => void }) {
  const items = attentionItems(facts, discord, monitoring)
  const rows: Array<[IntegrationTab, string]> = [['music', musicLine(facts)], ['discord', discordLine(discord)], ['system', systemLine(facts)], ['alerts', monitoringLine(monitoring)]]
  return (
    <div className="grid gap-5">
      <section className="discord-section" aria-labelledby="overview-attention-heading">
        <h2 id="overview-attention-heading" className="discord-section-title">Needs attention</h2>
        {items.length === 0
          ? <p className="admin-card-lede">{discord.phase === 'loading' || monitoring.phase === 'loading' ? 'Checking the records…' : 'Nothing in Show Tracker’s records needs attention. That is not a check that every service is working.'}</p>
          : (
            <ul className="integrations-rows">
              {items.map((item) => (
                <li key={item.key} data-tone={item.tone}>
                  {item.tone === 'danger' ? <CircleAlert className="text-danger" role="img" aria-label="Failed:" /> : <AlertTriangle className="text-warning" role="img" aria-label="Warning:" />}
                  <span className="integrations-row-text">{item.text}</span>
                  <Button variant="ghost" size="sm" onClick={() => onOpen(item.tab)}>Open {INTEGRATION_TAB_LABELS[item.tab]}</Button>
                </li>
              ))}
            </ul>
          )}
      </section>
      <section className="discord-section" aria-labelledby="overview-areas-heading">
        <h2 id="overview-areas-heading" className="sr-only">Areas</h2>
        <ul className="integrations-rows">
          {rows.map(([tab, text]) => (
            <li key={tab}>
              <div className="integrations-row-text"><h3>{INTEGRATION_TAB_LABELS[tab]}</h3><p>{text}</p></div>
              <Button variant="ghost" size="sm" onClick={() => onOpen(tab)}>Open {INTEGRATION_TAB_LABELS[tab]}</Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

function musicLine({ spotify, release_matching: matching, generated_at: now }: IntegrationFacts): string {
  const sync = !spotify.configured ? 'Spotify not set up' : spotify.tracked === 0 ? 'No artist is tracked on Spotify' : `Spotify last checked ${adminAgo(spotify.newest_check, now)}`
  return `${sync} · ${matching ? lower(matchingWords(matching, now)) : 'matching could not be read'}`
}

function discordLine(discord: DiscordLoad): string {
  if (discord.phase === 'loading') return 'Loading…'
  if (discord.phase === 'error') return 'Could not be read'
  const { pending } = attentionCounts(discord.settings)
  return `${discord.settings.server ? 'Server set' : 'No server set'} · ${announced(discord.settings)} of ${DISCORD_KINDS.length} announcement types have a channel${pending ? ` · ${pending} waiting` : ''}`
}

function monitoringLine(monitoring: MonitoringLoad): string {
  if (monitoring.phase === 'loading') return 'Loading…'
  if (monitoring.phase === 'error') return 'Could not be read'
  return monitoring.phase === 'demo' ? 'Not available in the demo' : alertsLine(monitoring.status, monitoring.at)
}

function systemLine({ notifications: { scheduler }, generated_at: now }: IntegrationFacts): string {
  if (!scheduler.readable) return 'The notification record could not be read'
  if (scheduler.last_success_at) return `Notifications last succeeded ${adminAgo(scheduler.last_success_at, now)}`
  return scheduler.told_active || scheduler.last_run ? 'No notification run has succeeded yet' : 'Notifications off, no run recorded'
}

/** How many of the four kinds resolve to a channel, the presale fallback included. */
const announced = (settings: DiscordSettings) => DISCORD_KINDS.filter((kind) => {
  const state = effectiveChannel(kind, settings).state
  return state === 'own' || state === 'fallback'
}).length
