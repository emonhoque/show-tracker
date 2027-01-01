import { GUILD, OTHER_GUILD, configureDiscord, discordBot } from '../../helpers/database/bot-service.mjs'
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0228 (MIG-132): the Apple Music link of a release message that is already in Discord. Synthetic data only. The rules under test: the
// running bot's calls work as before; a message from before the feature is never offered; a new, changed or removed link is offered once, at any
// age, and never becomes a second message; a failing edit waits longer each time and gives up on the link, not on the message; a deleted message ends.

const ADA = 'fe228000-0000-4000-8000-000000000001'
const RELEASES = '423456789012345678'
const link = (n) => `https://music.apple.com/us/album/${n}`

export async function releaseLinkChecks(db, ok, roles) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.message) } }
  const bot = discordBot(db, roles)
  const claim = (limit = 50) => bot.asMusic(() => q('select * from public.claim_release_link_updates(p_limit => $1)', [limit]))
  const finish = (id, outcome, shown = null, error = null) =>
    bot.asMusic(() => one('select public.finish_release_link_update(p_id => $1, p_outcome => $2, p_shown_link => $3, p_error => $4) r', [id, outcome, shown, error])).then((row) => row.r)
  const waiting = () => bot.asMusic(() => one('select public.release_links_waiting() r')).then((row) => row.r)
  const row = (id) => one('select *, extract(epoch from next_attempt_at - now())::int as wait from private.release_message_links where post_id = $1', [id])
  const setLink = (release, n) => q(`update public.releases set apple_music_id = $2, apple_music_kind = case when $2::text is null then null else 'album' end, apple_music_url = $3 where spotify_id = $1`,
    [release, n === null ? null : String(n), n === null ? null : link(n)])
  const newRelease = (id, name = id) => q(`insert into public.releases (spotify_id, name, release_type, release_date, spotify_url, artists)
    values ($1, $2, 'single', (now() at time zone 'America/New_York')::date, 'https://open.spotify.com/album/x', '[{"id":"spLinksAAAAAAAAAAAAAAA"}]')`, [id, name])
  let messages = 700000000000000000n
  /** Posts one release as the bot does; `shown` is left out of the call as the running bot leaves it out. */
  const post = async (id, shown) => {
    await newRelease(id)
    const [claimed] = await bot.claimReleases()
    const message = String(messages += 1n)
    if (shown === undefined) await bot.finishRelease(claimed.id, 'sent', message)
    else await bot.asMusic(() => one('select public.finish_release_announcement(p_id => $1, p_outcome => $2, p_message_id => $3, p_apple_music_url => $4) r', [claimed.id, 'sent', message, shown]))
    return { id: claimed.id, message }
  }

  await seedMembers(db, [{ id: ADA, email: 'ft228-0@example.test', name: 'Ada Links' }], [ADA])
  await configureDiscord(db, ADA, { releases: RELEASES })
  await q(`insert into public.artists (artist_name, spotify_id) values ('Links', 'spLinksAAAAAAAAAAAAAAA')`)

  await step('a message from before the feature is never offered, whatever its link becomes', async () => {
    await newRelease('relBefore')
    await q(`insert into public.discord_release_posts (guild_id, channel_id, release_spotify_id, message_id, sent_at) values ($1, $2, 'relBefore', '700000000000000900', now())`, [GUILD, RELEASES])
    await setLink('relBefore', 1)
    return (await claim()).length === 0 && (await waiting()) === 0
  })
  await step('the running bot reports a message with four arguments: it counts as showing no link, and nothing is offered until there is one', async () => {
    const { id, message } = await post('relOne')
    const before = [await waiting(), (await claim()).length]
    await setLink('relOne', 11)
    const offered = await claim()
    const columns = 'id,guild_id,channel_id,message_id,spotify_url,apple_music_url,attempts'
    const again = (await claim()).length
    await finish(id, 'updated', offered[0].apple_music_url)
    return (before.join() === '1,0' && offered.length === 1 && Object.keys(offered[0]).join() === columns && offered[0].id === id && offered[0].message_id === message &&
      offered[0].guild_id === GUILD && offered[0].channel_id === RELEASES && offered[0].apple_music_url === link(11) && offered[0].attempts === 0 && again === 0 &&
      (await claim()).length === 0 && (await waiting()) === 0) || JSON.stringify({ before, offered, again })
  })
  await step('a message that already shows its link at posting is not edited; another address than Apple Music\'s is taken as none and never fails the report', async () => {
    await setLink('relOne', 11)
    await newRelease('relTwo')
    await setLink('relTwo', 12)
    const [claimed] = await bot.claimReleases()
    await bot.asMusic(() => one('select public.finish_release_announcement(p_id => $1, p_outcome => $2, p_message_id => $3, p_apple_music_url => $4) r', [claimed.id, 'sent', '700000000000000950', claimed.apple_music_url]))
    const none = (await claim()).length
    const odd = await post('relOdd', 'https://example.test/album/9')
    return (none === 0 && (await row(odd.id)).shown_link === null && (await one('select status from public.discord_release_posts where id = $1', [odd.id])).status === 'sent') || JSON.stringify({ none })
  })
  await step('a corrected link is offered and a removed one too, also on a message older than 14 days', async () => {
    const { id } = await one(`select id from public.discord_release_posts where release_spotify_id = 'relOne'`)
    await q(`update public.discord_release_posts set sent_at = now() - interval '40 days' where id = $1`, [id])
    await setLink('relOne', 13)
    const corrected = await claim()
    await finish(id, 'updated', link(13))
    await setLink('relOne', null)
    const removed = await claim()
    await finish(id, 'updated', null)
    return (corrected.length === 1 && corrected[0].apple_music_url === link(13) && removed.length === 1 && removed[0].id === id && removed[0].apple_music_url === null &&
      (await claim()).length === 0 && (await waiting()) === 1) || JSON.stringify({ corrected, removed })
  })
  await step('a failing edit waits 1, 5, 15 and 60 minutes, then a day; from the 14th day it waits for another link, and never touches the ledger that prevents double posts', async () => {
    const { id } = await post('relFails')
    const ledger = () => one('select * from public.discord_release_posts where id = $1', [id]).then((r) => JSON.stringify(r))
    const before = await ledger()
    await setLink('relFails', 21)
    const waits = []
    for (let n = 0; n < 6; n += 1) {
      const [offered] = await claim()
      if (offered?.id !== id || offered.attempts !== n) return JSON.stringify({ n, offered })
      await finish(id, 'retry', null, 'x'.repeat(900))
      waits.push((await row(id)).wait)
      if ((await claim()).length) return 'offered before its time'
      await q('update private.release_message_links set next_attempt_at = now() where post_id = $1', [id])
    }
    const same = before === (await ledger())
    await q(`update public.discord_release_posts set sent_at = now() - interval '14 days' where id = $1`, [id])
    await claim()
    await finish(id, 'retry')
    const parked = [(await row(id)).next_attempt_at, (await claim()).length]
    await setLink('relFails', 22)
    const [fresh] = await claim()
    await finish(id, 'updated', link(22))
    return (waits.join() === '60,300,900,3600,86400,86400' && same && parked.join() === ',0' && fresh.attempts === 0 && fresh.apple_music_url === link(22)) || JSON.stringify({ waits, same, parked, fresh })
  })
  await step('a deleted message is given up for good', async () => {
    const { id } = await post('relGone')
    await setLink('relGone', 31)
    const offered = (await claim()).length
    await finish(id, 'gone', null, 'Unknown Message')
    await setLink('relGone', 32)
    return (offered === 1 && (await claim()).length === 0 && (await one('select status from public.discord_release_posts where id = $1', [id])).status === 'sent') || JSON.stringify({ offered })
  })
  await step('a bot that stopped between the edit and its report: after 10 minutes the edit is offered again; the result keeps its three columns', async () => {
    const { id } = await post('relStops')
    await setLink('relStops', 41)
    await claim()
    const early = await bot.recover()
    const held = (await claim()).length
    await q(`update private.release_message_links set claimed_at = now() - interval '11 minutes' where post_id = $1`, [id])
    const late = await bot.recover()
    await q('update private.release_message_links set next_attempt_at = now() where post_id = $1', [id])
    const [again] = await claim()
    await finish(id, 'updated', link(41))
    return (held === 0 && again?.id === id && again.attempts === 1 && [early, late].every((r) => Object.keys(r).join() === 'presale_announcements,show_jobs,release_announcements' && r.release_announcements === 0) &&
      (await q(`select 1 from public.discord_release_posts where release_spotify_id = 'relStops'`)).length === 1) || JSON.stringify({ held, late, again })
  })
  await step('the newest message goes first, at most the number asked for, and only the authorized server\'s', async () => {
    const first = await post('relOlder'), second = await post('relNewer'), other = await post('relElsewhere')
    await q(`update public.discord_release_posts set sent_at = now() - interval '1 hour' where id = $1`, [first.id])
    await q(`update public.discord_release_posts set guild_id = $2 where id = $1`, [other.id, OTHER_GUILD])
    await setLink('relOlder', 51); await setLink('relNewer', 52); await setLink('relElsewhere', 53)
    const one_ = await claim(1), rest = await claim()
    for (const [r, n] of [[first, 51], [second, 52]]) await finish(r.id, 'updated', link(n))
    return (one_.map((r) => r.id).join() === second.id && rest.map((r) => r.id).join() === first.id) || JSON.stringify({ one_, rest })
  })
  await step('only messages of the last two days count as waiting', async () => {
    const { id } = await post('relWaits')
    const before = await waiting()
    await q(`update public.discord_release_posts set sent_at = now() - interval '3 days' where id = $1`, [id])
    return before - (await waiting()) === 1 || `${before} ${await waiting()}`
  })
  await step('coded errors: unknown message, not claimed, bad outcome, a link of somewhere else', async () => {
    const { id } = await one(`select id from public.discord_release_posts where release_spotify_id = 'relOne'`)
    const errors = []
    for (const args of [['fe228000-0000-4000-8000-0000000000ff', 'updated'], [id, 'updated'], [id, 'sent'], [id, 'updated', 'https://example.test/x']]) errors.push((await failure(() => finish(...args)))?.code)
    return errors.join() === 'P0002,55000,22023,22023' || errors.join()
  })
  await step('only the service role calls these functions, one finish function exists, and no role reads the table', async () => {
    const calls = ['public.claim_release_link_updates(1)', `public.finish_release_link_update('${ADA}', 'updated')`, 'public.release_links_waiting()', `public.finish_release_announcement('${ADA}', 'retry')`]
    const refused = []
    for (const call of calls) {
      refused.push((await failure(() => member(ADA, () => q(`select ${call}`))))?.code, (await failure(() => as('anon', null, () => q(`select ${call}`))))?.code)
    }
    refused.push((await failure(() => bot.service(() => q('select 1 from private.release_message_links'))))?.code)
    const overloads = (await q(`select 1 from pg_proc where proname = 'finish_release_announcement'`)).length
    return (refused.every((c) => c === '42501') && overloads === 1) || JSON.stringify({ refused, overloads })
  })
}
