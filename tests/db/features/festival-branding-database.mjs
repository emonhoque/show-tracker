// Festival branding (FT-0174 extension, MIG-145): a festival's logo, banner and stage colours sit beside its
// accent, only administrators change them, members read them, pictures come only from the trusted store and colours are #rrggbb. Synthetic
// data only; real roles through PostgREST are in `npm run test:auth`.
import { dbSession } from '../../helpers/database/db-session.mjs'

const id = (n) => `f1740000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), BEN = id(1)
const TRUSTED = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/festival-logo.png'

export async function festivalBrandingChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec(`create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
    created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADA, 'Ada Admin'], [BEN, 'Ben Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  await member(BEN, () => one('select public.set_my_username($1)', ['ben_fb']))
  const festival = (await one(`insert into public.show_series (name, type) values ('Field Day', 'festival') returning id`)).id
  const row = () => one('select accent, logo_url, banner_url, stage_colors from public.festival_branding where series_id = $1', [festival])

  await step('Festival branding: an existing accent-only row reads with no pictures and no stage colours', async () => {
    await member(ADA, () => q('insert into public.festival_branding (series_id, accent) values ($1, $2)', [festival, '#2f9e6f']))
    const value = await row()
    return (value.accent === '#2f9e6f' && value.logo_url === null && value.banner_url === null && JSON.stringify(value.stage_colors) === '{}') || value
  })
  await step('Festival branding: an administrator sets a logo, a banner and stage colours, and the accent stays', async () => {
    await member(ADA, () => q('update public.festival_branding set logo_url = $2, banner_url = $3, stage_colors = $4::jsonb where series_id = $1',
      [festival, TRUSTED, TRUSTED.replace('logo', 'banner'), JSON.stringify({ 'Main Stage': '#e03e52', 'The Grove': '#1C7ED6' })]))
    const value = await row()
    return (value.accent === '#2f9e6f' && value.logo_url === TRUSTED && value.stage_colors['The Grove'] === '#1C7ED6') || value
  })
  await step('Festival branding: a member reads every part of it', async () => {
    const [value] = await member(BEN, () => q('select logo_url, stage_colors from public.festival_branding where series_id = $1', [festival]))
    return (value?.logo_url === TRUSTED && value.stage_colors['Main Stage'] === '#e03e52') || value
  })
  await step('Festival branding: a member cannot change a logo, a banner or a stage colour', async () => {
    const changed = await member(BEN, () => q(`update public.festival_branding set logo_url = null, stage_colors = '{}' where series_id = $1 returning 1`, [festival]))
    const value = await row()
    return (changed.length === 0 && value.logo_url === TRUSTED) || { changed, value }
  })
  const refused = async (column, value, constraint) => {
    const error = await failure(() => member(ADA, () => q(`update public.festival_branding set ${column} = $2 where series_id = $1`, [festival, value])))
    return (error?.code === '23514' && error.message.includes(constraint)) || `${error?.code ?? 'saved'} ${error?.message ?? ''}`
  }
  await step('Festival branding: a logo or banner from anywhere but the trusted store is refused', async () =>
    (await refused('logo_url', 'https://example.com/logo.png', 'festival_branding_logo_trusted')) === true
    && (await refused('banner_url', 'http://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.png', 'festival_branding_banner_trusted')) === true
    && (await refused('banner_url', `${TRUSTED}?x=${'a'.repeat(2048)}`, 'festival_branding_banner_trusted')) === true)
  await step('Festival branding: stage colours must be an object of #rrggbb strings, of a bounded size', async () =>
    (await refused('stage_colors', JSON.stringify({ Main: 'red' }), 'festival_branding_stage_colors_shape')) === true
    && (await refused('stage_colors', JSON.stringify({ Main: '#12345' }), 'festival_branding_stage_colors_shape')) === true
    && (await refused('stage_colors', JSON.stringify({ Main: 7 }), 'festival_branding_stage_colors_shape')) === true
    && (await refused('stage_colors', JSON.stringify(['#123456']), 'festival_branding_stage_colors_shape')) === true
    && (await refused('stage_colors', JSON.stringify(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`Stage number ${i}`, '#123456']))), 'festival_branding_stage_colors_shape')) === true)
  await step('Festival branding: an administrator can set a row with stage colours and no accent', async () => {
    await member(ADA, () => q(`update public.festival_branding set accent = null, logo_url = null, banner_url = null where series_id = $1`, [festival]))
    const value = await row()
    return (value.accent === null && value.stage_colors['Main Stage'] === '#e03e52') || value
  })
  await step('Festival branding: removing the festival group removes its branding', async () => {
    await db.query('delete from public.show_series where id = $1', [festival])
    return (await q('select 1 from public.festival_branding where series_id = $1', [festival])).length === 0
  })
}
