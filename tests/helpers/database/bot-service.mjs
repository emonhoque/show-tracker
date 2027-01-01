// What the bot service and an administrator do to the database (BOT-SERVICE-CONTRACT.md version 4), for the database check
// modules: every bot call runs as service_role, or as the role of the bot that makes it (BOT_ROLES), with named arguments, the shape a Data API RPC
// call takes. Synthetic data only.
import { dbSession } from './db-session.mjs'

export const GUILD = '123456789012345678'
export const OTHER_GUILD = '987654321098765432'
export const SHOWS_CHANNEL = '223456789012345678'
export const ROLE = '323456789012345678'

/** Sets the one configuration as an administrator does. Pass null for a destination to leave it unset. */
export async function configureDiscord(db, admin, { guild = GUILD, shows = SHOWS_CHANNEL, presales = null, presaleRole = ROLE, releases = null } = {}) {
  const { q, member } = dbSession(db)
  await member(admin, async () => {
    await q('select public.admin_set_discord_server($1)', [guild])
    if (shows) await q(`select public.admin_set_discord_destination('shows', $1, null)`, [shows])
    if (presales || presaleRole) await q(`select public.admin_set_discord_destination('presales', $1, $2)`, [presales, presaleRole])
    if (releases) await q(`select public.admin_set_discord_destination('releases', $1, null)`, [releases])
  })
}

/** An administrator asks for a show to be announced, the only way an announcement comes to be. The bot counts as heard just now. */
export async function requestAnnouncement(db, admin, show, againOf = null) {
  const { q, one, member } = dbSession(db)
  await q(`insert into private.discord_activity (kind, last_claim_at) values ('shows', now()) on conflict (kind) do update set last_claim_at = now()`)
  return member(admin, () => one('select public.request_show_announcement($1, $2) r', [show, againOf])).then((row) => row.r)
}

/** The role of each bot (20270203000000). The same checks pass with them as with service_role. */
export const BOT_ROLES = { music: 'bot_music', presale: 'bot_presale' }

/** @param {import('@electric-sql/pglite').PGlite} db */
export function discordBot(db, { music = 'service_role', presale = 'service_role' } = {}) {
  const { q, one, as } = dbSession(db)
  const service = (fn) => as('service_role', null, fn)
  const asMusic = (fn) => as(music, null, fn)
  const value = (sql, params, role = presale) => as(role, null, () => one(sql, params)).then((row) => row.r)
  const rows = (sql, params, role = presale) => as(role, null, () => q(sql, params))
  return {
    service, asMusic,
    claim: (limit = 1) => rows('select * from public.claim_presale_deliveries(p_limit => $1)', [limit]),
    finish: (id, outcome, message = null, error = null) =>
      value('select public.finish_presale_delivery(p_id => $1, p_outcome => $2, p_message_id => $3, p_error => $4) r', [id, outcome, message, error]),
    list: (guild = GUILD, limit = 10) => rows('select * from public.bot_list_presales(p_guild_id => $1, p_limit => $2)', [guild, limit]),
    subscribe: (code, user, guild = GUILD) => value('select public.bot_subscribe_presale(p_guild_id => $1, p_code => $2, p_discord_user_id => $3) r', [guild, code, user]),
    unsubscribe: (code, user, guild = GUILD) => value('select public.bot_unsubscribe_presale(p_guild_id => $1, p_code => $2, p_discord_user_id => $3) r', [guild, code, user]),
    subscribers: (code, guild = GUILD) => rows('select * from public.bot_list_presale_subscribers(p_guild_id => $1, p_code => $2)', [guild, code]),
    cancelReminder: (number, actor, canManage, guild = GUILD) =>
      value('select public.bot_cancel_presale_reminder(p_guild_id => $1, p_display_number => $2, p_actor_user_id => $3, p_actor_can_manage => $4) r', [guild, number, actor, canManage]),
    createPresale: (actor, description, startsAt, { zone = null, code = null, guild = GUILD } = {}) =>
      rows('select * from public.bot_create_presale(p_guild_id => $1, p_actor_user_id => $2, p_description => $3, p_starts_at => $4, p_time_zone => $5, p_presale_code => $6)',
        [guild, actor, description, startsAt, zone, code]).then((r) => r[0]),
    setCode: (number, actor, canManage, code, guild = GUILD) =>
      value('select public.bot_set_presale_code(p_guild_id => $1, p_display_number => $2, p_actor_user_id => $3, p_actor_can_manage => $4, p_presale_code => $5) r', [guild, number, actor, canManage, code]),
    claimJobs: (limit = 50) => rows('select * from public.claim_requested_show_announcements(p_limit => $1)', [limit]),
    finishJob: (id, outcome, message = null, error = null) =>
      value('select public.finish_show_announcement_job(p_id => $1, p_outcome => $2, p_message_id => $3, p_error => $4) r', [id, outcome, message, error]),
    payload: (id) => rows('select * from public.show_announcement_payload(p_job_id => $1)', [id]),
    claimReleases: (limit = 1) => rows('select * from public.claim_release_announcements(p_limit => $1)', [limit], music),
    finishRelease: (id, outcome, message = null, error = null) =>
      value('select public.finish_release_announcement(p_id => $1, p_outcome => $2, p_message_id => $3, p_error => $4) r', [id, outcome, message, error], music),
    recover: () => as(presale, null, () => one('select * from public.recover_stale_announcement_claims()')),
    settings: () => rows('select * from public.bot_get_discord_settings()'),
    setSettings: (actor, canManage, { guild = GUILD, channel = null, role = null, zone = null } = {}) =>
      rows('select public.bot_set_presale_settings(p_guild_id => $1, p_actor_user_id => $2, p_actor_can_manage => $3, p_channel_id => $4, p_role_id => $5, p_time_zone => $6)',
        [guild, actor, canManage, channel, role, zone]),
  }
}
