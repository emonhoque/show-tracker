// Suspended members, planned deletions, appeals and sign-in methods (V2.3.7, MIG-173 to MIG-175) through the application's real code and the real Auth,
// Data API and Storage servers. Called by localreg.mjs after recovery-lifecycle.mjs, whose browser it uses. The database rules are proved in
// tests/db/features/account-*.mjs and sign-in-methods-database.mjs; this proves what Auth itself does with them. Discord is made up and runs here; the
// emails the application sends itself are caught instead of sent. Synthetic accounts only.
import { createServer } from 'node:http'
import { startRecordStore } from '../helpers/storage/private-record-store.mjs'
import { Browser, install } from './recovery-lifecycle.mjs'

const origin = 'http://127.0.0.1:3000'

export async function heldAccounts(ctx) {
  const { rec, psql, one, auth, http, rest, rpc, API, SEC, PORT, rand, password, signIn, invited, admin, pause, mailLink, clearMail } = ctx
  await install(ctx)
  // The second store of the records of accounts (MIG-178). The first is the bucket of the real Storage server.
  const records = await startRecordStore(); Object.assign(process.env, records.env)
  const base = new URL('../../', import.meta.url).href
  const load = (path) => import(new URL(path, base).href)
  const { NextRequest } = await import('next/server.js')
  const [proxy, signing, held, leaving, back, methods, callback, exporting, profile, server, job] = await Promise.all([load('lib/supabase/proxy.ts'), load('app/auth/actions.ts'), load('app/auth/suspended/actions.ts'),
    load('app/auth/leaving/actions.ts'), load('app/auth/leaving/return/route.ts'), load('app/auth/methods.ts'), load('app/auth/callback/route.ts'), load('app/api/profile/export/route.ts'), load('app/api/profile/route.ts'),
    load('lib/supabase/server.ts'), load('lib/accounts/job.server.ts')])

  // ---- The edges: a browser, the emails, a made-up Discord ------------------------------------------------------------------------------------
  const where = (location) => { if (!location) return null; const url = new URL(location, origin); return url.pathname + url.search }
  const stand = (world, path) => { globalThis.__lifecycleBrowser = world; world.path = path }
  const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f }
  const at = async (world, path, fn) => { stand(world, path); try { return await fn() } catch (e) { if (e?.digest === 'NEXT_REDIRECT') return { redirect: e.location }; throw e } }
  async function request(world, method, path, handler, body) {
    const url = new URL(path, origin)
    stand(world, url.pathname)
    const cookie = world.header(url.pathname)
    const req = new NextRequest(url, { method, headers: { ...(cookie ? { cookie } : {}), ...(world.page ? { 'x-show-tracker-member': world.page } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const gate = await proxy.updateSession(req)
    world.applyResponse(gate)
    if (gate.headers.get('x-middleware-next') !== '1') return { status: gate.status, location: where(gate.headers.get('location')), state: gate.headers.get('x-show-tracker-account'), body: await gate.text() }
    if (!handler) return { status: 200, passed: true }
    const answer = await handler(req)
    world.applyResponse(answer)
    return { status: answer.status, location: where(answer.headers.get('location')), state: answer.headers.get('x-show-tracker-account'), body: await answer.text() }
  }
  const come = async (email, pass) => { const world = new Browser(); const to = await at(world, '/auth/login', () => signing.login('', form({ email, password: pass, next: '/' }))); return Object.assign(world, { to }) }
  const session = (world) => world.session('sb-127-auth-token')
  const mail = []
  const reallyFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (String(input instanceof Request ? input.url : input) !== 'https://api.resend.com/emails') return reallyFetch(input, init)
    mail.push(JSON.parse(init.body)); return Response.json({ id: 'caught' })
  }
  const environment = { RESEND_API_KEY: process.env.RESEND_API_KEY, EMAIL_TEST_RECIPIENTS: process.env.EMAIL_TEST_RECIPIENTS }
  const reachable = []
  process.env.RESEND_API_KEY = 'caught-here'
  const last = async (email, wait = 3000) => { for (const until = Date.now() + wait; Date.now() < until; await pause(50)) { const found = mail.findLast((m) => [m.to].flat().includes(email)); if (found) return found } return null }
  const codeOf = async (email) => { const found = await last(email); mail.length = 0; return found?.text.match(/\b\d{3} ?\d{3}\b/)?.[0].replace(' ', '') ?? null }
  const wrong = (code) => (code[0] === '9' ? '1' : '9') + code.slice(1)
  const person = async (name) => { const email = `held-${name}-${rand()}@example.test`, pass = password(); reachable.push(email); process.env.EMAIL_TEST_RECIPIENTS = reachable.join()
    const made = await invited(email, pass)
    psql(`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"profile_setup_complete": true}' where id = '${made.id}'`)
    await rpc('set_my_username', { p_username: `held_${name}_${rand(3)}` }, made.token)
    return { email, pass, ...made }
  }
  let atDiscord
  const discord = createServer((q, r) => {
    r.setHeader('content-type', 'application/json')
    if (/\/token$/.test(q.url)) return r.end(JSON.stringify({ access_token: 'x', token_type: 'bearer', expires_in: 600 }))
    if (/\/users\/@me$/.test(q.url)) return r.end(JSON.stringify({ id: atDiscord.id, username: atDiscord.name, global_name: atDiscord.name, discriminator: '0', email: atDiscord.email, verified: atDiscord.verified !== false }))
    r.statusCode = 404; r.end('{}')
  })
  await new Promise((ready) => discord.listen(PORT, '0.0.0.0', ready))
  /** At Discord somebody says yes; Auth then sends the browser back to the application. Returns that address. */
  const fromDiscord = async (url, who) => {
    atDiscord = who
    // Signing in goes through Auth's own address first; connecting is given Discord's at once.
    const asked = new URL(url).searchParams.has('state') ? url : (await reallyFetch(url, { redirect: 'manual' })).headers.get('location')
    const answer = await reallyFetch(`${API}/auth/v1/callback?code=c${rand()}&state=${encodeURIComponent(new URL(asked).searchParams.get('state'))}`, { redirect: 'manual' })
    return answer.headers.get('location')
  }
  const discordSignIn = async (world, who) => { const start = await at(world, '/auth/login', () => signing.startOAuth('', form({ provider: 'discord', next: '/' }))); return start.redirect?.startsWith('http') ? request(world, 'GET', await fromDiscord(start.redirect, who), callback.GET) : start }
  const turn = (name, on) => psql(`update private.account_functions set is_on = ${on} where name = '${name}'`)
  const sees = async (token, id, headers) => { const answer = await rest(`/profiles?select=id&id=eq.${id}`, { token, headers }); return Array.isArray(answer.json) ? answer.json.length : answer.status }

  try {
    // ---- Suspended --------------------------------------------------------------------------------------------------------------------------
    const sam = await person('sam'), samTab = await come(sam.email, sam.pass), old = session(samTab)
    const before = [await sees(old.access_token, sam.id), (await request(samTab, 'GET', '/api/profile', profile.GET)).status]
    const suspended = await rpc('admin_suspend_account', { p_user: sam.id, p_reason: 'A made-up reason' }, admin)
    const after = [await sees(old.access_token, sam.id), (await auth('/user', { token: old.access_token })).status, (await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: old.refresh_token } })).status]
    const [reads, change, opens] = [await request(samTab, 'GET', '/api/profile', profile.GET), await rest(`/profiles?id=eq.${sam.id}`, { method: 'PATCH', body: { bio: 'while suspended' }, token: old.access_token }), await request(samTab, 'GET', '/')]
    rec('LR-190a', 'a suspension ends every session at once: the token issued before it reads and writes nothing, Auth refuses it, it is not renewed, and the application answers nothing with it',
      before.join() === '1,200' && suspended.json?.status === 'suspended' && after[0] === 0 && after[1] >= 400 && after[2] >= 400 && [401, 403].includes(reads.status) && /^\/auth\//.test(opens.location ?? '') && one(`select bio from public.profiles where id = '${sam.id}'`).bio !== 'while suspended',
      `${before} -> ${after}; read ${reads.status}, change ${change.status}, page ${opens.location}`)
    const again = await come(sam.email, sam.pass), wrongPass = await come(sam.email, 'Not-the-password-1!'), nobody = await come(`nobody-${rand()}@example.test`, 'Not-the-password-1!')
    psql(`update auth.users set recovery_sent_at = null where id = '${sam.id}'`)
    const link = await http(API, '/auth/v1/admin/generate_link', { method: 'POST', key: SEC, token: SEC, body: { type: 'recovery', email: sam.email } }), hash = link.json?.hashed_token ?? link.json?.properties?.hashed_token
    const reset = hash ? await auth('/verify', { method: 'POST', body: { type: 'recovery', token_hash: hash } }) : link
    rec('LR-190b', 'no way back in while suspended: not with the password, which the form answers like a wrong one and an unknown address, and not with a link from "Forgot password"',
      !session(again) && typeof again.to === 'string' && again.to === wrongPass.to && again.to === nobody.to && !reset.json?.access_token, `${again.to}; reset ${reset.status} ${reset.json?.error_code ?? ''}`)

    const page = new Browser()
    const known = await at(page, '/auth/suspended', () => held.sendAppealCode(sam.email)), code = await codeOf(sam.email), passes = () => [...page.jar.values()].filter((c) => c.name === 'st-account-pass')
    // Somebody else who knows the address asks as well and guesses: the member's code goes on working, in the member's browser only.
    const stranger = new Browser(); await at(stranger, '/auth/suspended', () => held.sendAppealCode(sam.email)); const strangersCode = await codeOf(sam.email)
    for (let i = 0; i < 6; i += 1) await at(stranger, '/auth/suspended', () => held.enterAppealCode(sam.email, wrong(strangersCode ?? '000000')))
    const stolen = await at(stranger, '/auth/suspended', () => held.enterAppealCode(sam.email, code ?? ''))
    const unknown = await at(page, '/auth/suspended', () => held.sendAppealCode(`nobody-${rand()}@example.test`)); await pause(500)
    const bad = await at(page, '/auth/suspended', () => held.enterAppealCode(sam.email, wrong(code ?? '000000'))), none = passes().length
    const good = await at(page, '/auth/suspended', () => held.enterAppealCode(sam.email, code ?? '')), pass = passes()[0]
    const twice = await at(new Browser(), '/auth/suspended', () => held.enterAppealCode(sam.email, code ?? ''))
    rec('LR-191a', 'without a session, a code from the mailbox opens the page of a suspension: a wrong code, a used one and one from another browser do not, nobody else can end it by asking or guessing, an unknown address is answered alike and gets no email, and what the browser keeps is for that page alone',
      known.ok && unknown.ok && Object.keys(known).join() === Object.keys(unknown).join() && mail.length === 0 && !bad.ok && none === 0 && good.ok && !twice.ok && pass?.path === '/auth/suspended' && pass.httpOnly === true && !stolen.ok && [...page.jar.values()].every((c) => c.path === '/auth/suspended' && c.httpOnly), `code ${code ? 'sent' : 'missing'}, ${page.names()}`)
    const sent = await at(page, '/auth/suspended', () => held.appealSuspension('Please look again.')), second = await at(page, '/auth/suspended', () => held.appealSuspension('And again.'))
    const list = (await rpc('admin_appeals', { p_state: 'open' }, admin)).json, appeal = list?.appeals?.find((a) => a.message === 'Please look again.')
    const notMine = await rpc('admin_appeals', { p_state: 'open' }, old.access_token)
    const passUses = [(await request(page, 'GET', '/api/profile', profile.GET)).status, (await request(page, 'GET', '/')).location]
    rec('LR-191b', 'the appeal reaches the administrators once, and the pass opens nothing else', sent.ok && !second.ok && Boolean(appeal) && notMine.status >= 400 && passUses[0] === 401 && /^\/auth\/login/.test(passUses[1] ?? ''), `${JSON.stringify(second)} ${passUses}`)
    const answered = await rpc('admin_answer_appeal', { p_id: appeal?.id, p_state: 'resolved', p_answer: 'Thank you.' }, admin), stillBanned = (await signIn(sam.email, sam.pass)).status
    const lifted = await rpc('admin_lift_suspension', { p_user: sam.id }, admin), fresh = await come(sam.email, sam.pass)
    rec('LR-190c', 'an answered appeal opens nothing by itself; lifting does, for a new sign-in only: the token from before stays refused although it has not expired',
      answered.json?.status !== undefined && stillBanned >= 400 && lifted.json?.status === 'lifted' && Boolean(session(fresh)) && (await sees(session(fresh)?.access_token, sam.id)) === 1 && (await sees(old.access_token, sam.id)) === 0 && (await request(samTab, 'GET', '/api/profile', profile.GET)).status === 401,
      `${answered.json?.status}, sign-in while suspended ${stillBanned}, ${lifted.json?.status}`)

    // ---- Leaving ----------------------------------------------------------------------------------------------------------------------------
    const lea = await person('lea'), tab = await come(lea.email, lea.pass), phone = await come(lea.email, lea.pass)
    tab.page = lea.id
    const show = psql(`insert into public.shows (title, date_time, time_local, venue, city) values ('Held Night', now() - interval '30 days', '20:00', 'Hall', 'Boston') returning id`).split('\n')[0]
    psql(`insert into public.rsvps (show_id, user_id, status) values ('${show}', '${lea.id}', 'going')`)
    // A photo on a Journal card, and one of another member under the same name of a night.
    const { createClient } = await import('@supabase/supabase-js')
    const service = createClient(API, SEC, { auth: { persistSession: false } }), photoOf = {}
    for (const [who, words] of [[lea, 'the photo of lea'], [sam, 'the photo of sam']]) {
      const [card, photo, name] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()], bytes = Buffer.from(words)
      await service.storage.from('journal').upload(`${name}.jpg`, bytes, { contentType: 'image/jpeg' })
      psql(`insert into public.journal_cards (last_save, id, user_id, show_id, facts, layout, notes) values (gen_random_uuid(), '${card}', '${who.id}', '${show}', '{"showName":"Held Night","day":"2026-11-30","venue":null,"city":null,"code":null,"artists":[]}', '{"format":1,"pieces":[]}', '')`)
      psql(`insert into public.journal_photos (id, user_id, meant_for, card_id, kind, file, bytes, arrived) values ('${photo}', '${who.id}', '${card}', '${card}', 'photo', '${name}', ${bytes.length}, true)`)
      photoOf[who.id] = name
    }
    const off = await at(tab, '/profile/settings/account', () => leaving.sendDeletionCode())
    turn('deletion', true)
    mail.length = 0
    const askedAs = await at(Object.assign(await come(lea.email, lea.pass), { page: sam.id }), '/profile/settings/account', () => leaving.sendDeletionCode())
    const asked = await at(tab, '/profile/settings/account', () => leaving.sendDeletionCode()), leave = await codeOf(lea.email)
    const wrongCode = await at(tab, '/profile/settings/account', () => leaving.scheduleDeletion({ code: wrong(leave ?? '000000'), feedback: '' }))
    const oldToken = session(tab).access_token, phoneToken = session(phone)
    const planned = await at(tab, '/profile/settings/account', () => leaving.scheduleDeletion({ code: leave ?? '', feedback: 'Too many shows' })), told = await last(lea.email); mail.length = 0
    rec('LR-192a', 'scheduling a deletion needs the code of its own email, a page made for the member, and the function turned on', !off.ok && !askedAs.ok && asked.ok && !wrongCode.ok && planned.ok && /delet/i.test(told?.subject ?? '') && !told.subject.includes(leave), `${JSON.stringify(planned)} "${told?.subject}"`)
    const [api, homePage, login, own, ownOld, others, renewed] = [await request(tab, 'GET', '/api/profile', profile.GET), await request(tab, 'GET', '/shows'), await request(tab, 'GET', '/auth/login'), await sees(session(tab).access_token, lea.id), await sees(oldToken, lea.id),
      await sees(phoneToken.access_token, lea.id), (await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: phoneToken.refresh_token } })).status]
    const seenByOthers = await sees(session(fresh).access_token, lea.id)
    rec('LR-192b', 'from then on the application is closed to them, whatever they ask with, and leads to the one page of their state; their other devices are signed out; other members do not find them',
      api.status === 403 && api.state === 'leaving' && homePage.location === '/auth/leaving' && login.location === '/auth/leaving' && (await request(tab, 'GET', '/auth/leaving')).passed && own === 0 && ownOld === 0 && others === 0 && renewed >= 400 && seenByOthers === 0,
      `${api.status} ${api.state} ${homePage.location} ${login.location}; rows ${own},${ownOld},${others}; other device ${renewed}; seen ${seenByOthers}`)
    const file = await request(tab, 'POST', '/api/profile/export', exporting.POST, { format: 'json' })
    const guess = await sees(session(tab).access_token, lea.id, { 'x-show-tracker-export': 'a-guess' }), direct = await rpc('open_account_export', { p_user: lea.id, p_key_sha256: 'a'.repeat(64) }, session(tab).access_token)
    rec('LR-192c', 'they can still download their own data, complete, while their token alone, a guessed key and the function behind it open nothing', file.status === 200 && file.body.includes('Held Night') && guess === 0 && direct.status >= 400, `${file.status} ${file.body.length} bytes, ${guess}, ${direct.status}`)
    const listed = await request(tab, 'POST', '/api/profile/export', exporting.POST, { format: 'photos' }), photos = JSON.parse(listed.body), opened = photos.photos?.[0] ? await (await fetch(photos.photos[0].url)).text() : null
    const make = (file, headers = {}) => http(API, `/storage/v1/object/sign/journal/${file}.jpg`, { method: 'POST', body: { expiresIn: 60 }, token: session(tab).access_token, headers }).then((r) => r.status)
    const alone = [await make(photoOf[lea.id]), await make(photoOf[lea.id], { 'x-show-tracker-export': 'a-guess' }), await make(photoOf[sam.id])]
    rec('LR-192f', 'and the photos on their Journal cards, by addresses for these files only: their token alone, a guessed key and a photo of somebody else open nothing', listed.status === 200 && photos.photos.length === 1 && photos.missing === 0 && photos.photos[0].path === 'held-night-2026-11-30/photo-1.jpg' && opened === 'the photo of lea' && alone.every((s) => s >= 400), `${listed.status} ${photos.photos?.length}, missing ${photos.missing}, "${opened}" ${alone}`)
    const otherMember = await at(tab, '/auth/leaving', () => leaving.keepMyAccount(sam.id)), kept = await at(tab, '/auth/leaving', () => leaving.keepMyAccount(lea.id))
    const backAgain = [await request(tab, 'GET', '/api/profile', profile.GET), await request(tab, 'GET', '/shows')]
    rec('LR-192d', 'keeping the account gives everything back at once, in the same browser', !otherMember.ok && kept.ok && backAgain[0].status === 200 && backAgain[1].passed && one(`select count(*)::int n from public.rsvps where user_id = '${lea.id}'`).n === 1, `${JSON.stringify(otherMember)} ${JSON.stringify(kept)} ${backAgain[0].status} ${JSON.stringify(backAgain[1])}`)

    // ---- An administrator deletes; the appeal waits, then the day comes -------------------------------------------------------------------------
    psql('select private.seal_database()')
    const byAdmin = await rpc('admin_plan_deletion', { p_user: lea.id, p_confirm: one(`select username d from public.profiles where id = '${lea.id}'`).d, p_reason: 'A made-up reason' }, admin)
    const cut = (await request(tab, 'GET', '/api/profile', profile.GET)).status, returned = await come(lea.email, lea.pass)
    const cannot = await at(returned, '/auth/leaving', () => leaving.keepMyAccount(lea.id)), appealed = await at(returned, '/auth/leaving', () => leaving.appealMyDeletion(lea.id, 'I would like to stay.'))
    psql(`update private.account_deletions set planned_at = planned_at - interval '20 days', due_at = now() - interval '1 minute' where user_id = '${lea.id}'`)
    const waits = await job.lookAfterAccounts(service), stillThere = one(`select count(*)::int n from auth.users where id = '${lea.id}'`).n
    rec('LR-193a', 'a deletion by an administrator: the member signs in to its page only, cannot stop it, can appeal, and nothing is deleted while the appeal is open, though its day has passed',
      byAdmin.json?.status === 'planned' && cut === 401 && returned.to.redirect === '/auth/leaving' && !cannot.ok && appealed.ok && waits.deleted === 0 && stillThere === 1, `${byAdmin.json?.status} ${cut} ${returned.to.redirect ?? returned.to} ${JSON.stringify(waits)}`)
    const leaAppeal = (await rpc('admin_appeals', { p_state: 'open' }, admin)).json.appeals.find((a) => a.user_id === lea.id)
    await rpc('admin_answer_appeal', { p_id: leaAppeal.id, p_state: 'declined', p_answer: 'No.' }, admin)
    const daysLeft = one(`select extract(epoch from due_at - now()) / 86400 as d from private.account_deletions where user_id = '${lea.id}'`).d, tokenOfLast = session(returned).access_token
    psql(`update private.account_deletions set planned_at = planned_at - interval '20 days', due_at = now() - interval '1 minute' where user_id = '${lea.id}'`)
    mail.length = 0
    // One that cannot be deleted, before Lea in the row: a table a later release forgot. It must not hold her up, nor what the job does after it.
    const stuck = await person('ivo'); await rpc('admin_plan_deletion', { p_user: stuck.id, p_confirm: one(`select username d from public.profiles where id = '${stuck.id}'`).d, p_reason: 'A made-up reason' }, admin)
    psql(`create table private.forgotten (user_id uuid references auth.users (id)); insert into private.forgotten values ('${stuck.id}'); update private.account_deletions set planned_at = planned_at - interval '20 days', due_at = now() - interval '2 minutes' where user_id = '${stuck.id}'`)
    records.down = true; const without = await job.lookAfterAccounts(service).then(() => 'went on', (e) => e.problem), kept1 = one(`select count(*)::int n from auth.users where id = '${lea.id}'`).n, noted = one('select agreed, problem from private.account_record_check')
    rec('LR-193e', 'while the second store does not answer nobody is deleted, and the database says why', without === 'copying' && kept1 === 1 && noted.agreed === false && noted.problem === 'copying', `${without} ${kept1} ${JSON.stringify(noted)}`)
    records.down = false; mail.length = 0
    const done = await job.lookAfterAccounts(service), goodbye = await last(lea.email)
    const stays = one(`select (select count(*) from public.profiles where id = '${stuck.id}') as n, (select failure from private.account_deletions where user_id = '${stuck.id}') as why`)
    psql('drop table private.forgotten'); await rpc('admin_stop_deletion', { p_user: stuck.id }, admin)
    rec('LR-193d', 'one that cannot be deleted stays whole, is counted and noted, and holds nobody up', done.failed === 1 && done.deleted === 1 && Number(stays.n) === 1 && stays.why === '23503 forgotten' && typeof done.unfinished === 'number', `${JSON.stringify(done)} ${JSON.stringify(stays)}`)
    const gone = one(`select (select count(*) from auth.users where id = '${lea.id}') + (select count(*) from public.profiles where id = '${lea.id}') + (select count(*) from public.rsvps where user_id = '${lea.id}') + (select count(*) from auth.identities where user_id = '${lea.id}') as n`).n
    const { data: files } = await service.storage.from('account-records').list(), { data: record } = await service.storage.from('account-records').download([...records.files.keys()].sort().findLast((name) => name.startsWith(`deletion-${ctx.sha(lea.id)}`)) ?? 'none')
    const forMembers = await http(API, `/storage/v1/object/account-records/${files?.[0]?.name}`, { token: session(fresh).access_token }), forEverybody = await http(API, `/storage/v1/object/public/account-records/${files?.[0]?.name}`)
    const kept2 = record ? await record.text() : ''
    rec('LR-193b', 'after a declined appeal at least seven days remain; then the scheduled job deletes the account with the real Auth, says so once by email, and leaves a record outside the database that names nobody and that no member can open',
      daysLeft > 6.9 && done.deleted === 1 && Number(gone) === 0 && /delet/i.test(goodbye?.subject ?? '') && files?.length >= 1 && kept2.includes('"state":"done"') && !kept2.includes(lea.email) && forMembers.status >= 400 && forEverybody.status >= 400, `${Number(daysLeft).toFixed(1)} days, ${JSON.stringify(done)}, left ${gone}, record ${kept2.slice(0, 160)}, member ${forMembers.status}`)
    // The next day's comparison takes older versions away.
    psql('update private.account_record_check set compared_at = null'); await job.lookAfterAccounts(service)
    const { data: filesLater } = await service.storage.from('account-records').list()
    const copies = [...records.files.keys()], bothSame = JSON.stringify(copies.sort()) === JSON.stringify((filesLater ?? []).map((f) => f.name).sort()), agreed = one('select agreed, problem from private.account_record_check')
    rec('LR-193f', 'both stores hold the same records, the latest of each account only, also of a suspension, and agree with the database', bothSame && copies.some((name) => name.startsWith(`suspension-${ctx.sha(sam.id)}`)) && new Set(copies.map((name) => name.slice(0, -26))).size === copies.length && agreed.problem === null, `${copies.length} and ${filesLater?.length}, ${JSON.stringify(agreed)}`)
    const goneToken = [await sees(tokenOfLast, lea.id), (await auth('/user', { token: tokenOfLast })).status], newcomer = await invited(lea.email, password())
    rec('LR-193c', 'the token they left with opens nothing, and the same address can join again as a new person with nothing of before', goneToken[0] === 0 && goneToken[1] >= 400 && Boolean(newcomer.id) && newcomer.id !== lea.id && one(`select count(*)::int n from public.rsvps where user_id = '${newcomer.id}'`).n === 0 && (await sees(newcomer.token, newcomer.id)) === 1, `${goneToken}`)
    turn('deletion', false)

    // ---- Google or Discord ------------------------------------------------------------------------------------------------------------------
    const mia = await person('mia'), noa = await person('noa'), miaTab = Object.assign(await come(mia.email, mia.pass), { page: mia.id }), noaTab = Object.assign(await come(noa.email, noa.pass), { page: noa.id })
    const account = '/profile/settings/account', connect = { action: 'connect', method: 'discord' }, remove = { action: 'remove', method: 'discord' }
    const connections = (id) => one(`select coalesce(string_agg(provider, ',' order by provider), '') p from auth.identities where user_id = '${id}'`).p
    const miaDiscord = { id: `7${Date.now()}`, name: 'Mia Elsewhere', email: `elsewhere-${rand()}@example.test` }
    const whileOff = await at(miaTab, account, () => methods.sendMethodCode(connect))
    turn('linking', true)
    /** From "Connect Discord" to the page that asks, with everything between them real. */
    const allow = async (world, email, what = connect) => { mail.length = 0; const a = await at(world, account, () => methods.sendMethodCode(what)); const c = await codeOf(email); return { asked: a, code: c, confirm: () => at(world, account, () => methods.confirmMethodCode(what, c ?? '')) } }
    const go = async (world, who) => { const leaves = await at(world, account, () => methods.continueToProvider('discord')); return leaves.redirect ? { to: await fromDiscord(leaves.redirect, who), leaves } : { leaves } }
    const land = (world, to) => request(world, 'GET', to, callback.GET)
    const options = (world) => at(world, account, () => methods.readAccountOptions())

    const noCode = await go(miaTab, miaDiscord), noCodeLand = noCode.to ? await land(miaTab, noCode.to) : null
    rec('LR-194a', 'nothing is offered while it is off, and without a code from the member\'s mailbox a connection made directly at Auth is refused by Auth', !whileOff.ok && connections(mia.id) === 'email' && /connection=failed/.test(noCodeLand?.location ?? ''), `${noCodeLand?.location ?? JSON.stringify(noCode.leaves)}`)
    const step = await allow(miaTab, mia.email), badCode = await at(miaTab, account, () => methods.confirmMethodCode(connect, wrong(step.code ?? '000000'))), confirmed = await step.confirm()
    const miaBefore = session(miaTab), out = await go(miaTab, miaDiscord), landed = await land(miaTab, out.to), seen = await options(miaTab)
    const early = new Browser(), tooEarly = await discordSignIn(early, miaDiscord)
    rec('LR-194b', 'after the code and the yes at Discord the connection is held: the member sees whose account came back, with an address that is not theirs here, and nobody can sign in with it yet',
      step.asked.ok && !badCode.ok && confirmed.ok && landed.location === '/profile/settings/account?connection=ready' && seen.held?.email === miaDiscord.email && seen.held?.name === miaDiscord.name && seen.methods?.connections.length === 0 && !session(early) && /^\/auth\/login/.test(tooEarly.location ?? ''),
      `${landed.location} held ${JSON.stringify(seen.held)}; signing in with it ${tooEarly.location}`)
    mail.length = 0
    const finished = await at(miaTab, account, () => methods.finishConnection(true)), added = await last(mia.email), now = await options(miaTab), miaAfter = session(miaTab)
    const withDiscord = new Browser(), home = await discordSignIn(withDiscord, miaDiscord)
    rec('LR-194c', 'the yes makes it count: it is listed, an email says so, signing in with it opens the same account, whose address stays, and the member keeps the session they had',
      finished.ok && finished.method === 'Discord' && now.held === null && now.methods.connections[0]?.email === miaDiscord.email && Boolean(added) && session(withDiscord)?.user?.id === mia.id && one(`select email from auth.users where id = '${mia.id}'`).email === mia.email && miaAfter.refresh_token === miaBefore.refresh_token
      && one(`select count(*)::int n from auth.users where lower(email) = '${miaDiscord.email}'`).n === 0, `${JSON.stringify(finished)} ${home.location} "${added?.subject}"`)
    const [taken, cancelled] = [await (await allow(noaTab, noa.email)).confirm().then(() => go(noaTab, miaDiscord)).then(({ to }) => land(noaTab, to)), null]
    const denied = await at(noaTab, account, () => methods.continueToProvider('discord')).then(() => land(noaTab, `${origin}/auth/callback?error=access_denied&error_description=The+user+said+no`))
    rec('LR-195a', 'a Discord account that belongs to somebody else here is refused and said so; "Cancel" at Discord comes back as cancelled', /connection=taken/.test(taken.location ?? '') && /connection=cancelled/.test(denied.location ?? '') && connections(noa.id) === 'email', `${taken.location} ${denied.location} ${cancelled ?? ''}`)
    // Noa starts a connection and gets Mia to finish it: Mia's other Discord account must not end up on Noa's account.
    const victim = { id: `8${Date.now()}`, name: 'A second account', email: `second-${rand()}@example.test` }
    await (await allow(noaTab, noa.email)).confirm()
    const trap = await go(noaTab, victim), sprung = await land(miaTab, trap.to), claimed = await at(noaTab, account, () => methods.finishConnection(true)), into = new Browser(), attempt = await discordSignIn(into, victim)
    rec('LR-195b', 'a connection finished in another browser than the one that began it cannot be confirmed by anybody, and opens nothing', !claimed.ok && (await options(noaTab)).methods.connections.length === 0 && !session(into) && session(miaTab)?.user?.id === mia.id, `${sprung.location} ${JSON.stringify(claimed)} ${attempt.location}`)
    // The same, but Noa comes back with a code of her own, from an email link: it proves her mailbox, not that she was at Discord.
    const cookiesBefore = [...noaTab.jar]; await clearMail()
    const { createServerClient } = await import('@supabase/ssr')
    const aside = createServerClient(API, ctx.PUB, { cookies: { getAll: () => noaTab.sent('/auth/callback').map(({ name, value }) => ({ name, value })), setAll: (list) => list.forEach((c) => noaTab.store(c.name, c.value, c.options)) } })
    const otp = await aside.auth.signInWithOtp({ email: noa.email, options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` } }), otpLink = (await mailLink(noa.email))?.link
    const ownReturn = otpLink ? (await reallyFetch(otpLink, { redirect: 'manual' })).headers.get('location') : null
    for (const [key, cookie] of cookiesBefore) if (/^sb-127-auth-token[|.]/.test(key)) noaTab.jar.set(key, cookie)
    const swapped = ownReturn ? await land(noaTab, ownReturn) : null, grabbed = await at(noaTab, account, () => methods.finishConnection(true)), third = new Browser(); await discordSignIn(third, victim)
    rec('LR-195e', 'nor with another code of the member who began it, from an email link', !otp.error && /[?&]code=/.test(ownReturn ?? '') && /connection=failed/.test(swapped?.location ?? '') && !grabbed.ok && !session(third) && session(noaTab)?.user?.id === noa.id, `${otp.error?.message ?? 'asked'} ${String(ownReturn).replace(/code=[^&]+/, 'code=…')} ${swapped?.location} ${JSON.stringify(grabbed)}`)
    psql(`update private.sign_in_permits set expires_at = now() - interval '1 minute'`)
    await job.lookAfterAccounts(service)
    const free = connections(noa.id)
    await (await allow(noaTab, noa.email)).confirm()
    const noaDiscord = { id: `9${Date.now()}`, name: 'Noa', email: noa.email }, ready = await land(noaTab, (await go(noaTab, noaDiscord)).to), refusedByMember = await at(noaTab, account, () => methods.finishConnection(false))
    rec('LR-195c', 'what was never confirmed is taken away by the job, and "Not my account" takes it away at once', free === 'email' && /connection=ready/.test(ready.location) && refusedByMember.ok && refusedByMember.method === null && connections(noa.id) === 'email', `${free} ${ready.location}`)
    const bySameAddress = new Browser(), auto = await discordSignIn(bySameAddress, noaDiscord), unverified = new Browser(), autoUnverified = await discordSignIn(unverified, { ...noaDiscord, id: '9' + noaDiscord.id, verified: false })
    rec('LR-195d', 'the same address alone connects nothing: signing in with a Discord account that shares it is refused, confirmed there or not, and no second account appears', !session(bySameAddress) && !session(unverified) && /method_not_connected/.test(auto.location) && connections(noa.id) === 'email' && one(`select count(*)::int n from auth.users where lower(email) = '${noa.email}'`).n === 1, `${auto.location} | ${autoUnverified.location}`)

    // ---- Taking one away --------------------------------------------------------------------------------------------------------------------
    const identity = one(`select id from auth.identities where user_id = '${mia.id}' and provider = 'discord'`).id
    const unlink = await auth(`/user/identities/${identity}`, { method: 'DELETE', token: session(miaTab).access_token })
    const discordOnly = session(withDiscord), taking = await allow(miaTab, mia.email, remove), removed = await taking.confirm(), goodbyeMail = await last(mia.email)
    const never = new Browser(), afterwards = await discordSignIn(never, miaDiscord)
    rec('LR-196a', 'a connection is removed only here and with a code: Auth\'s own removal is refused; afterwards it opens nothing, the other devices are signed out, this one stays, and the address stays',
      unlink.status >= 400 && removed.ok && connections(mia.id) === 'email' && Boolean(goodbyeMail) && (await sees(discordOnly.access_token, mia.id)) === 0 && (await request(miaTab, 'GET', '/api/profile', profile.GET)).status === 200 && session(never)?.user?.id !== mia.id
      && one(`select email from auth.users where id = '${mia.id}'`).email === mia.email, `${unlink.status} ${JSON.stringify(removed)} ${afterwards.location}`)
    const token = rand(16); ctx.addInvitation(`joined-${token}@example.test`, token)
    const onlyDiscord = { id: `6${Date.now()}`, name: 'Only Discord', email: `joined-${token}@example.test` }, joining = new Browser()
    const start = await at(joining, '/auth/signup', () => signing.startOAuth('', form({ provider: 'discord', next: '/', invitation: token, token })))
    const joined = start.redirect?.startsWith('http') ? await request(joining, 'GET', await fromDiscord(start.redirect, onlyDiscord), callback.GET) : start
    const joinedId = session(joining)?.user?.id
    joining.page = joinedId
    reachable.push(onlyDiscord.email); process.env.EMAIL_TEST_RECIPIENTS = reachable.join()
    const only = joinedId ? await at(joining, account, () => methods.sendMethodCode(remove)) : { ok: null }
    const directPassword = joinedId ? await auth('/user', { method: 'PUT', token: session(joining).access_token, body: { password: password() } }) : { status: 0 }
    rec('LR-196b', 'joining with Discord by invitation works as before while linking is on; that only way in cannot be removed, and a password cannot be set without the mailbox', Boolean(joinedId) && only.ok === false && /only way to sign in/.test(only.error) && directPassword.status >= 400, `${joined.location ?? JSON.stringify(joined)} ${only.error} ${directPassword.status}`)
    const nextAddress = `moved-${rand()}@example.test`; await clearMail()
    const wish = joinedId ? await auth('/user', { method: 'PUT', token: session(joining).access_token, body: { email: nextAddress } }) : { status: 0 }, moves = []
    for (const address of [onlyDiscord.email, nextAddress]) { const mailed = (await mailLink(address))?.link; moves.push(mailed ? (await reallyFetch(mailed, { redirect: 'manual' })).status : 0) }
    const movedTo = joinedId ? one(`select email from auth.users where id = '${joinedId}'`).email : null
    rec('LR-196d', 'somebody who joined with Discord alone can change the address of the account while linking is on', wish.status === 200 && movedTo === nextAddress && connections(joinedId) === 'discord,email', `${wish.status} ${moves} ${movedTo === nextAddress} ${joinedId && connections(joinedId)}`)
    turn('linking', false)
    const asBefore = new Browser(); await discordSignIn(asBefore, onlyDiscord)
    rec('LR-196c', 'turned off again, whoever is connected signs in as before', session(asBefore)?.user?.id === joinedId)
    const returnRoute = await request(asBefore, 'GET', '/auth/leaving/return', back.GET)
    rec('LR-192e', 'the way out of the page of a deletion leads Home when there is none', returnRoute.location === '/' && Boolean(session(asBefore)), String(returnRoute.location))
    void server
  } finally {
    await records.close()
    turn('deletion', false); turn('linking', false)
    globalThis.fetch = reallyFetch
    for (const [name, value] of Object.entries(environment)) if (value === undefined) delete process.env[name]; else process.env[name] = value
    await new Promise((closed) => { discord.close(closed); discord.closeAllConnections() })
  }
}
