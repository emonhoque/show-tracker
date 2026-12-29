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
  // MIG-146: a member renames a stage on one day, and its colour goes along.
  const day = async (n) => (await one(`insert into public.shows (title, date_time, time_local, venue, city, series_id) values ($1, $2, '15:00', 'Field', 'Boston', $3) returning id`,
    [`Field Day ${n}`, `2027-07-0${n}T19:00:00Z`, festival])).id
  const one1 = await day(1), two = await day(2)
  const items = (show) => q('select id, kind, label, stage, starts_at, ends_at from public.show_schedule_items where show_id = $1 order by starts_at, label', [show])
  const entry = (n, label, stage, hour) => ({ kind: 'set', label, stage, starts_at: `2027-07-0${n}T${hour}:00:00Z`, ends_at: `2027-07-0${n}T${hour}:45:00Z` })
  const fill = async (show, n, sets) => {
    const known = (await items(show)).map((item) => item.id)
    return member(BEN, () => q('select public.save_show_schedule($1, $2::jsonb, $3::uuid[])', [show, JSON.stringify(sets.map(([label, stage], at) => entry(n, label, stage, 19 + at))), known]))
  }
  const colours = async (map) => { if (map) await db.query('update public.festival_branding set stage_colors = $2::jsonb where series_id = $1', [festival, JSON.stringify(map)]); return JSON.stringify(Object.fromEntries(Object.entries((await row()).stage_colors).sort())) }
  const rename = async (who, show, renames, stageOf = (stage) => renames.find((r) => r.from === stage)?.to ?? stage) => {
    const rows = await items(show)
    return member(who, () => q('select public.save_show_schedule_renamed($1, $2::jsonb, $3::uuid[], $4::jsonb) as kept', [show,
      JSON.stringify(rows.map((item) => ({ ...item, stage: stageOf(item.stage), starts_at: item.starts_at.toISOString?.() ?? item.starts_at, ends_at: item.ends_at.toISOString?.() ?? item.ends_at }))), rows.map((item) => item.id), JSON.stringify(renames)]))
  }
  const BLUE = '#1c7ed6', RED = '#e03e52', GREEN = '#2f9e6f'
  const same = (map) => JSON.stringify(Object.fromEntries(Object.entries(map).sort()))
  await step('Stage colours: a member renames a stage and its colour, its sets, their ids and times stay', async () => {
    await fill(one1, 1, [['Kestrel', 'Harbor Stage'], ['Juniper', 'Harbor Stage'], ['Moss', 'Main Stage']])
    await colours({ 'Harbor Stage': BLUE, 'Main Stage': RED })
    const before = await items(one1)
    await rename(BEN, one1, [{ from: 'Harbor Stage', to: 'Harbor' }])
    const after = await items(one1)
    return (await colours() === same({ Harbor: BLUE, 'Main Stage': RED })
      && JSON.stringify(after) === JSON.stringify(before.map((item) => ({ ...item, stage: item.stage === 'Harbor Stage' ? 'Harbor' : item.stage })))) || { colours: await colours(), after }
  })
  await step('Stage colours: another day that keeps the old name keeps its colour, and only when that day follows does the old name leave', async () => {
    await fill(one1, 1, [['Kestrel', 'Harbor Stage']]); await fill(two, 2, [['Moss', 'Harbor Stage']])
    await colours({ 'Harbor Stage': BLUE })
    await rename(BEN, one1, [{ from: 'Harbor Stage', to: 'Harbor' }])
    const first = await colours(), second = (await items(two))[0].stage
    await rename(BEN, two, [{ from: 'Harbor Stage', to: 'Harbor' }])
    return (first === same({ Harbor: BLUE, 'Harbor Stage': BLUE }) && second === 'Harbor Stage' && await colours() === same({ Harbor: BLUE })) || { first, second, last: await colours() }
  })
  await step('Stage colours: a stage that joins another one leaves that one its own colour, and gives it one when it had none', async () => {
    await fill(two, 2, []); await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Main Stage']])
    await colours({ Pier: BLUE, 'Main Stage': RED })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Main Stage' }])
    const own = await colours()
    await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Main Stage']]); await colours({ Pier: BLUE })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Main Stage' }])
    return (own === same({ 'Main Stage': RED }) && await colours() === same({ 'Main Stage': BLUE })) || { own, given: await colours() }
  })
  await step('Stage colours: a stage of another day is never recoloured by a rename to its name', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Grove']])
    await colours({ Pier: BLUE, Grove: GREEN })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Grove' }])
    return await colours() === same({ Grove: GREEN }) || await colours()
  })
  await step('Stage colours: two stages can trade names, and a leftover colour of a stage nobody has does not win', async () => {
    await fill(two, 2, []); await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Grove']])
    await colours({ Pier: BLUE, Grove: GREEN })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Grove' }, { from: 'Grove', to: 'Pier' }])
    const traded = await colours()
    await colours({ Pier: BLUE, Grove: GREEN, Old: RED })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Old' }])
    return (traded === same({ Pier: GREEN, Grove: BLUE }) && await colours() === same({ Grove: GREEN, Old: BLUE })) || { traded, last: await colours() }
  })
  await step('Stage colours: a rename that did not happen changes nothing, whatever is sent', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Grove']]); await colours({ Pier: BLUE, Grove: GREEN, Kept: RED })
    const before = await colours()
    await rename(BEN, one1, [{ from: 'Kept', to: 'Grove' }, { from: 'Pier', to: 'Nowhere' }, { from: 'Grove', to: 'Grove' }], (stage) => stage)
    const refused = await failure(() => rename(BEN, one1, [{ from: 'Pier' }], (stage) => stage))
    const direct = await member(BEN, () => q(`update public.festival_branding set stage_colors = '{}' where series_id = $1 returning 1`, [festival]))
    return (await colours() === before && refused?.code === '22023' && direct.length === 0) || { now: await colours(), refused: refused?.code }
  })
  await step('Stage colours: a full map keeps what it has and the timetable is saved all the same', async () => {
    const full = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [at ? `Stage ${at}` : 'Pier', BLUE]))
    await fill(two, 2, [['Moss', 'Pier']]); await colours(full)
    await rename(BEN, one1, [{ from: 'Pier', to: 'Pier Stage' }])
    return (await colours() === same(full) && (await items(one1)).some((item) => item.stage === 'Pier Stage')) || (await items(one1))
  })
  await step('Stage colours: a day in the recycling bin cannot be renamed, and the stages of one still keep their colour for its return', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Pier']]); await colours({ Pier: BLUE })
    await member(ADA, () => q('select public.recycle_shows($1::uuid[])', [[two]]))
    const saved = await failure(() => rename(BEN, two, [{ from: 'Pier', to: 'Quay' }]))
    const direct = (await member(BEN, () => one(`select private.carry_stage_colors($1, array['Pier'], '[{"from":"Pier","to":"Quay"}]') as moved`, [two]))).moved
    const untouched = await colours()
    await rename(BEN, one1, [{ from: 'Pier', to: 'Harbor' }])
    const kept = await colours()
    await member(ADA, () => q('select public.restore_recycled_shows($1::uuid[])', [[two]]))
    return (saved?.code === 'P0002' && direct === false && untouched === same({ Pier: BLUE }) && kept === same({ Harbor: BLUE, Pier: BLUE })
      && (await items(two))[0].stage === 'Pier') || { saved: saved?.code, direct, untouched, kept }
  })
  await step('Stage colours: a show outside a festival, and a stranger, are answered as before', async () => {
    const alone = (await one(`insert into public.shows (title, date_time, time_local, venue, city) values ('Alone', '2027-07-05T19:00:00Z', '15:00', 'Hall', 'Boston') returning id`)).id
    await fill(alone, 5, [['Kestrel', 'Room 1']])
    await rename(BEN, alone, [{ from: 'Room 1', to: 'Room 2' }])
    const stranger = await failure(() => rename(id(77), alone, [{ from: 'Room 2', to: 'Room 3' }]))
    return ((await items(alone))[0].stage === 'Room 2' && stranger?.code === '42501') || { stranger: stranger?.code }
  })
  await step('Festival branding: removing the festival group removes its branding', async () => {
    await db.query('delete from public.show_series where id = $1', [festival])
    return (await q('select 1 from public.festival_branding where series_id = $1', [festival])).length === 0
  })
}
