// Showdown (FT-0394, MIG-151): a member's answers are kept per category in their own preferences row, private
// to them, in a checked shape; nothing given starts a category again; nobody else, not even an administrator, can read them. Synthetic data
// only; real roles through PostgREST are in `npm run test:auth`.
import { dbSession } from '../../helpers/database/db-session.mjs'

const id = (n) => `f3940000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1), CAL = id(2)
const key = (n) => `show:${id(1000 + n)}`

export async function showdownChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec(`create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
    created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADA, 'Ada Admin'], [BEN, 'Ben Member'], [CAL, 'Cal Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_sd'], [CAL, 'cal_sd']]) await member(user, () => one('select public.set_my_username($1)', [username]))

  const save = (user, category, state) => member(user, () => one('select public.set_my_showdown($1, $2::jsonb) v', [category, state === null ? null : JSON.stringify(state)])).then((row) => row.v)
  const stored = async (user) => (await one('select showdown v from public.member_preferences where user_id = $1', [user]))?.v
  const state = { a: [[key(1), key(2), 'f'], [key(3), key(1), 't'], [`set:${id(5)}:${id(6)}+${id(9)}`, `set:${id(7)}:${id(8)}`, 's']], r: 1, l: 10, s: 7, p: 'all' }

  await step('Showdown: a member saves the answers of a category and gets them back', async () => JSON.stringify(await save(BEN, 'concerts', state)) === JSON.stringify(await stored(BEN).then((v) => v.concerts)))
  await step('Showdown: each category is kept on its own; saving one leaves the others', async () => {
    await save(BEN, 'sets', { ...state, p: 2025 })
    const value = await stored(BEN)
    return (value.concerts.a.length === 3 && value.sets.p === 2025) || value
  })
  await step('Showdown: nothing given starts that category again and keeps the others', async () => {
    await save(BEN, 'sets', null)
    const value = await stored(BEN)
    return (!('sets' in value) && value.concerts.a.length === 3) || value
  })
  const refused = async (category, value) => {
    const error = await failure(() => save(BEN, category, value))
    return error?.code === '22023' || `${error?.code ?? 'saved'} ${error?.message ?? ''}`
  }
  await step('Showdown: an unknown category is refused', () => refused('songs', state))
  await step('Showdown: a malformed answer is refused (unknown outcome, the same item twice, a key that names nothing)', async () =>
    (await refused('concerts', { ...state, a: [[key(1), key(2), 'x']] })) === true
    && (await refused('concerts', { ...state, a: [[key(1), key(1), 'f']] })) === true
    && (await refused('concerts', { ...state, a: [['artist:nobody', key(1), 'f']] })) === true)
  await step('Showdown: more than 150 answers, a round longer than 50, a round start past the answers or an extra field are refused', async () =>
    (await refused('concerts', { ...state, a: Array.from({ length: 151 }, (_, i) => [key(i), key(i + 1), 'f']) })) === true
    && (await refused('concerts', { ...state, l: 51 })) === true
    && (await refused('concerts', { ...state, r: 4 })) === true
    && (await refused('concerts', { ...state, ranking: [key(1)] })) === true)
  await step('Showdown: the answers are private: another member and an administrator read nothing of them', async () =>
    (await member(CAL, () => q('select showdown from public.member_preferences where user_id = $1', [BEN]))).length === 0
    && (await member(ADA, () => q('select showdown from public.member_preferences where user_id = $1', [BEN]))).length === 0)
  await step('Showdown: a member cannot write another member\'s answers', async () => {
    const changed = await member(CAL, () => q(`update public.member_preferences set showdown = '{}' where user_id = $1 returning 1`, [BEN]))
    return (changed.length === 0 && (await stored(BEN)).concerts.a.length === 3) || changed
  })
  await step('Showdown: a caller that is not signed in cannot save', async () => !!(await failure(() => db.exec('set role anon').then(() => q('select public.set_my_showdown($1, null)', ['concerts'])).finally(() => db.exec('reset role')))))
  await step('Showdown: the stored value is bounded by the table itself too', async () => {
    const big = await failure(() => db.query(`update public.member_preferences set showdown = jsonb_build_object('concerts', repeat('x', 130000)) where user_id = $1`, [BEN]))
    return !!big
  })
  await step('Showdown: joining two accounts keeps the kept account\'s answers and takes over a category it has none for', async () => {
    await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
    await save(CAL, 'concerts', { ...state, s: 99 })
    await save(CAL, 'festivals', { ...state, s: 5 })
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [CAL])
    const plan = (await one('select private.preview_consolidation($1, $2, false, false) r', [BEN, CAL])).r
    await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r', [BEN, CAL, ADA, 'signed_in_to_both', plan.digest, plan.confirm_with ?? 'keep ben_sd retire cal_sd'])
    const value = await stored(BEN)
    return (value.concerts.s === 7 && value.festivals.s === 5) || value
  })
  await step('Showdown: the function is SECURITY INVOKER with a fixed search path, for signed-in members only', async () => {
    const [row] = await q(`select p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') member
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_my_showdown'`)
    return (row && !row.prosecdef && String(row.proconfig).includes('search_path=""') && !row.anon && row.member) || row
  })
}
