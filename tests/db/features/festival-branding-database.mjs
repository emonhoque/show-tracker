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
  await step('Stage names: a rename on one day is made on every day of the edition; ids, times, plans, reminders and the other stages stay, and the days say who changed them', async () => {
    await fill(one1, 1, [['Kestrel', 'Harbor Stage'], ['Fern', 'Main Stage']]); await fill(two, 2, [['Moss', 'Harbor Stage'], ['Juniper', 'Main Stage'], ['Doors talk', null]])
    await colours({ 'Harbor Stage': BLUE })
    const before = await items(two), planned = before.find((item) => item.label === 'Moss').id
    await member(ADA, () => q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [ADA, planned]))
    const audits = async () => Number((await one("select count(*) n from private.audit_changes where entity_type = 'timetable' and entity_id = $1", [two])).n)
    const audited = await audits()
    await rename(BEN, one1, [{ from: 'Harbor Stage', to: 'Harbor' }])
    const after = await items(two)
    const plans = await q('select 1 from public.companion_set_picks where user_id = $1 and item_id = $2', [ADA, planned])
    const edited = (await one('select edited_by from public.show_schedule_edits where show_id = $1', [two])).edited_by
    return (JSON.stringify(after) === JSON.stringify(before.map((item) => ({ ...item, stage: item.stage === 'Harbor Stage' ? 'Harbor' : item.stage })))
      && plans.length === 1 && edited === BEN && await audits() === audited + 1 && await colours() === same({ Harbor: BLUE })) || { after, plans, edited, colours: await colours() }
  })
  await step('Stage names: a stage only another day has can be renamed, and a stage that is on some days only stays so', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Grove']]); await colours({ Grove: GREEN })
    await rename(BEN, one1, [{ from: 'Grove', to: 'The Grove' }])
    return ((await items(one1)).map((item) => item.stage).join() === 'Pier' && (await items(two)).map((item) => item.stage).join() === 'The Grove'
      && await colours() === same({ 'The Grove': GREEN })) || [await items(one1), await items(two), await colours()]
  })
  await step('Stage names: another year keeps its names and colours, a gap of three days is one edition and of four is two, as in the app', async () => {
    const lastYear = (await one(`insert into public.shows (title, date_time, time_local, venue, city, series_id) values ('Field Day 2026', '2026-07-03T19:00:00Z', '15:00', 'Field', 'Boston', $1) returning id`, [festival])).id
    await db.query(`insert into public.show_schedule_items (show_id, kind, label, stage, starts_at) values ($1, 'set', 'Old', 'Harbor Stage', '2026-07-03T19:00:00Z')`, [lastYear])
    await fill(one1, 1, [['Kestrel', 'Harbor Stage']]); await fill(two, 2, [['Moss', 'Harbor Stage']]); await colours({ 'Harbor Stage': BLUE })
    await rename(BEN, one1, [{ from: 'Harbor Stage', to: 'Harbor' }])
    const kept = (await items(lastYear))[0].stage, map = await colours()
    // The app's rule and the database's, on starts around midnight in New York.
    const starts = ['2026-07-03T19:00:00Z', '2027-07-01T19:00:00Z', '2027-07-02T19:00:00Z', '2027-07-06T03:30:00Z', '2027-07-09T04:30:00Z', '2027-07-12T02:00:00Z']
    const added = []
    for (const at of starts.slice(3)) added.push((await one(`insert into public.shows (title, date_time, time_local, venue, city, series_id) values ('Extra', $1, '20:00', 'Field', 'Boston', $2) returning id`, [at, festival])).id)
    const { festivalEditions } = await import('../../../lib/show-lifecycle.ts')
    const days = await q('select id, date_time from public.shows where series_id = $1', [festival])
    const wrong = []
    for (const run of festivalEditions(days.map((day) => ({ id: day.id, date_time: new Date(day.date_time).toISOString() })))) {
      for (const day of run) {
        const found = (await member(BEN, () => one('select private.festival_edition($1) as days', [day.id]))).days
        if ([...found].sort().join() !== run.map((d) => d.id).sort().join()) wrong.push([day, found])
      }
    }
    await db.query('delete from public.shows where id = any($1::uuid[])', [[...added, lastYear]])
    return (kept === 'Harbor Stage' && map === same({ Harbor: BLUE, 'Harbor Stage': BLUE }) && days.length === 6 && wrong.length === 0) || { kept, map, wrong }
  })
  await step('Stage names: another stage\'s name is refused on every day until combining is confirmed, and nothing of the save stays', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Grove'], ['Juniper', 'Pier']]); await colours({ Pier: BLUE, Grove: GREEN })
    const before = [await items(one1), await items(two), await colours()]
    const refused = await failure(() => rename(BEN, one1, [{ from: 'Pier', to: 'Grove' }]))
    const twoToOne = await failure(() => rename(BEN, one1, [{ from: 'Pier', to: 'Quay' }, { from: 'Grove', to: 'Quay' }]))
    const untouched = JSON.stringify([await items(one1), await items(two), await colours()]) === JSON.stringify(before)
    await rename(BEN, one1, [{ from: 'Pier', to: 'Grove', join: true }])
    const all = [...await items(one1), ...await items(two)]
    return (refused?.code === 'PT409' && /"Grove" is already a stage/.test(refused.message) && twoToOne?.code === 'PT409' && untouched
      && all.length === 3 && all.every((item) => item.stage === 'Grove') && all.map((item) => item.id).join() === [...before[0], ...before[1]].map((item) => item.id).join()
      && await colours() === same({ Grove: GREEN })) || { refused, twoToOne, untouched, all, colours: await colours() }
  })
  await step('Stage names: when the day itself cannot be saved, no day is renamed', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Juniper', 'Pier']]); await colours({ Pier: BLUE })
    const failed = await failure(() => member(BEN, () => q('select public.save_show_schedule_renamed($1, $2::jsonb, $3::uuid[], $4::jsonb)',
      [one1, JSON.stringify([{ ...entry(1, 'Kestrel', 'Quay', 19), starts_at: '2027-09-01T00:00:00Z', ends_at: null }]), [], JSON.stringify([{ from: 'Pier', to: 'Quay' }])])))
    return (failed?.code === '22023' && (await items(two))[0].stage === 'Pier' && await colours() === same({ Pier: BLUE })) || { failed, two: await items(two) }
  })
  await step('Stage colours: a stage that joins another one leaves that one its own colour, and gives it one when it had none', async () => {
    await fill(two, 2, []); await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Main Stage']])
    await colours({ Pier: BLUE, 'Main Stage': RED })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Main Stage', join: true }])
    const own = await colours()
    await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Main Stage']]); await colours({ Pier: BLUE })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Main Stage', join: true }])
    return (own === same({ 'Main Stage': RED }) && await colours() === same({ 'Main Stage': BLUE })) || { own, given: await colours() }
  })
  await step('Stage colours: two stages can trade names on every day, and a leftover colour of a stage nobody has does not win', async () => {
    await fill(two, 2, [['Juniper', 'Grove'], ['Fern', 'Pier']]); await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Grove']])
    await colours({ Pier: BLUE, Grove: GREEN })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Grove' }, { from: 'Grove', to: 'Pier' }])
    const traded = await colours(), there = (await items(two)).map((item) => item.stage).join()
    await colours({ Pier: BLUE, Grove: GREEN, Old: RED })
    await rename(BEN, one1, [{ from: 'Pier', to: 'Old' }])
    return (there === 'Pier,Grove' && traded === same({ Pier: GREEN, Grove: BLUE }) && await colours() === same({ Grove: GREEN, Old: BLUE })) || { traded, last: await colours() }
  })
  await step('Stage colours: a rename that did not happen changes nothing, whatever is sent', async () => {
    await fill(two, 2, [])
    await fill(one1, 1, [['Kestrel', 'Pier'], ['Moss', 'Grove']]); await colours({ Pier: BLUE, Grove: GREEN, Kept: RED })
    const before = await colours()
    await rename(BEN, one1, [{ from: 'Kept', to: 'Grove' }, { from: 'Grove', to: 'Grove' }], (stage) => stage)
    const refused = await failure(() => rename(BEN, one1, [{ from: 'Pier' }], (stage) => stage))
    const direct = await member(BEN, () => q(`update public.festival_branding set stage_colors = '{}' where series_id = $1 returning 1`, [festival]))
    return (await colours() === before && refused?.code === '22023' && direct.length === 0) || { now: await colours(), refused: refused?.code }
  })
  await step('Stage colours: a full map keeps what it has and the timetable is saved all the same', async () => {
    const full = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [at ? `Stage ${at}` : 'Pier', BLUE]))
    // Another year still has the old name, so the new one would be the forty-first.
    const lastYear = (await one(`insert into public.shows (title, date_time, time_local, venue, city, series_id) values ('Field Day 2026', '2026-07-03T19:00:00Z', '15:00', 'Field', 'Boston', $1) returning id`, [festival])).id
    await db.query(`insert into public.show_schedule_items (show_id, kind, label, stage, starts_at) values ($1, 'set', 'Old', 'Pier', '2026-07-03T19:00:00Z')`, [lastYear])
    await colours(full)
    await rename(BEN, one1, [{ from: 'Pier', to: 'Pier Stage' }])
    await db.query('delete from public.shows where id = $1', [lastYear])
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
  // MIG-148: what an editor holds is saved only while the stages it had loaded are still true.
  const editor = async (show) => ({ show, rows: await items(show), stages: [...new Set([...await items(one1), ...await items(two)].map((item) => item.stage).filter(Boolean))] })
  const stored = (item) => ({ ...item, starts_at: new Date(item.starts_at).toISOString(), ends_at: item.ends_at && new Date(item.ends_at).toISOString() })
  const saveOpened = (who, opened, { change = (rows) => rows, renames = [], known = true } = {}) => member(who, () => q('select public.save_show_schedule_opened($1, $2::jsonb, $3::uuid[], $4::jsonb, $5::jsonb) as kept',
    [opened.show, JSON.stringify(change(opened.rows.map(stored))), known ? opened.rows.map((item) => item.id) : [], JSON.stringify(renames),
      JSON.stringify({ items: opened.rows.map(({ id: item, stage }) => ({ id: item, stage })), stages: opened.stages })]))
  const stagesAre = async (...want) => [...await items(one1), ...await items(two)].map((item) => item.stage).join() === want.join()
  const later = (rows) => rows.map((item) => ({ ...item, ends_at: new Date(Date.parse(item.ends_at) + 5 * 60_000).toISOString() }))
  const to = (from, name) => ({ renames: [{ from, to: name }], change: (rows) => rows.map((item) => ({ ...item, stage: item.stage === from ? name : item.stage })) })
  const isStale = (error) => error?.code === 'PT409' && /Nothing was saved\. Reload it/.test(error.message)
  await step('Opened schedule: an editor of another day that was open during a rename is refused, the new name and every time stay, and after reloading it saves', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Pier'], ['Fern', 'Grove']]); await colours({ Pier: BLUE, Grove: GREEN })
    const old = await editor(two)
    await saveOpened(BEN, await editor(one1), to('Pier', 'Quay'))
    const before = [await items(one1), await items(two), await colours()]
    const refused = await failure(() => saveOpened(ADA, old, { change: later }))
    const untouched = JSON.stringify([await items(one1), await items(two), await colours()]) === JSON.stringify(before)
    await saveOpened(ADA, await editor(two), { change: later })
    return (isStale(refused) && untouched && await stagesAre('Quay', 'Quay', 'Grove') && (await items(two))[0].ends_at.getTime() === before[1][0].ends_at.getTime() + 300_000
      && await colours() === same({ Quay: BLUE, Grove: GREEN })) || { refused, untouched, now: await items(two), colours: await colours() }
  })
  await step('Opened schedule: the same day, traded names and combined stages are noticed as well', async () => {
    const results = []
    for (const change of [to('Pier', 'Quay'),
      { renames: [{ from: 'Pier', to: 'Grove' }, { from: 'Grove', to: 'Pier' }], change: (rows) => rows.map((item) => ({ ...item, stage: item.stage === 'Pier' ? 'Grove' : 'Pier' })) },
      { renames: [{ from: 'Pier', to: 'Grove', join: true }], change: (rows) => rows.map((item) => ({ ...item, stage: 'Grove' })) }]) {
      for (const show of [one1, two]) {
        await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Pier'], ['Fern', 'Grove']])
        const old = await editor(show)
        await saveOpened(BEN, await editor(one1), change)
        const before = JSON.stringify([await items(one1), await items(two)])
        results.push(isStale(await failure(() => saveOpened(ADA, old))) && JSON.stringify([await items(one1), await items(two)]) === before)
      }
    }
    return results.every(Boolean) || results
  })
  await step('Opened schedule: an old name is not brought back by a new set on it, nor by an old rename, on a day that never had it', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Fern', 'Grove']])
    const old = await editor(two)
    await saveOpened(BEN, await editor(one1), to('Pier', 'Quay'))
    const added = await failure(() => saveOpened(ADA, old, { change: (rows) => [...rows, entry(2, 'Moss', 'Pier', 22)] }))
    const renamed = await failure(() => saveOpened(ADA, old, { renames: [{ from: 'Pier', to: 'Pontoon' }] }))
    const imported = await failure(() => saveOpened(ADA, old, { change: () => [entry(2, 'Moss', 'Pier', 22)], known: false }))
    await saveOpened(ADA, old, { change: (rows) => [...rows, entry(2, 'Moss', 'Lawn', 22)] })
    return ([added, renamed, imported].every(isStale) && await stagesAre('Quay', 'Grove', 'Lawn')) || { added, renamed, imported, now: await items(two) }
  })
  await step('Opened schedule: two members who edit different days, or one day without its stages, are not in each other\'s way; a rename takes the other\'s new set along', async () => {
    await fill(one1, 1, [['Kestrel', 'Pier']]); await fill(two, 2, [['Moss', 'Pier']])
    const [ada, ben, adaToo] = [await editor(two), await editor(one1), await editor(two)]
    await saveOpened(ADA, ada, { change: (rows) => [...later(rows), entry(2, 'Fern', 'Pier', 21)] })
    await saveOpened(ADA, adaToo, { change: later })
    await saveOpened(BEN, ben, to('Pier', 'Quay'))
    return (await stagesAre('Quay', 'Quay', 'Quay') && (await items(two)).map((item) => item.label).join() === 'Moss,Fern') || { one: await items(one1), two: await items(two) }
  })
  await step('Opened schedule: rights and checks are those of the saves behind it; nobody signed out and no stranger gets in', async () => {
    const opened = await editor(one1)
    const stranger = await failure(() => saveOpened(id(77), opened))
    const taken = await failure(() => saveOpened(BEN, { ...opened, stages: opened.stages }, { renames: [{ from: 'Quay', to: 'Quay' }], change: (rows) => rows.map((item) => ({ ...item, label: '' })) }))
    const malformed = await failure(() => member(BEN, () => q(`select public.save_show_schedule_opened($1, '[]', '{}', '[]', '{"items": []}')`, [one1])))
    const granted = await one(`select has_function_privilege('authenticated', f, 'execute') as member, has_function_privilege('anon', f, 'execute') as anon, has_function_privilege('service_role', f, 'execute') as service,
      (select prosecdef from pg_proc where oid = f) as definer from (select 'public.save_show_schedule_opened(uuid,jsonb,uuid[],jsonb,jsonb)'::regprocedure as f) x`)
    return (stranger?.code === '42501' && taken?.code === '22023' && malformed?.code === '22023' && JSON.stringify(granted) === JSON.stringify({ member: true, anon: false, service: false, definer: false }))
      || { stranger: stranger?.code, taken: taken?.code, malformed: malformed?.code, granted }
  })
  await step('Festival branding: removing the festival group removes its branding', async () => {
    await db.query('delete from public.show_series where id = $1', [festival])
    return (await q('select 1 from public.festival_branding where series_id = $1', [festival])).length === 0
  })
}
