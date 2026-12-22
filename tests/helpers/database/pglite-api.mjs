// A deliberately small SQL adapter for application query-path tests. This is NOT PostgREST or GoTrue.
// supabase-js builds real requests; PostgreSQL enforces the migration-derived grants, columns and RLS.
import { createClient } from '@supabase/supabase-js'
import { setImmediate } from 'node:timers/promises'

export function pgliteApi(db, { cap = 2 } = {}) {
  let pending = Promise.resolve()
  const requests = []
  const ident = (s) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unsupported test identifier: ${s}`)
    return `"${s}"`
  }
  const client = (role, userId) => createClient('http://localhost:54321', 'synthetic', { global: { fetch: (input, init = {}) => {
    const task = pending.then(async () => {
      const url = new URL(input)
      const table = url.pathname.split('/').at(-1)
      const method = init.method ?? 'GET'
      requests.push({ role, table, method, params: url.searchParams })
      const params = []
      const bind = (v) => { params.push(v); return `$${params.length}` }
      // One PGlite transaction per request. PGlite holds its transaction lock until the callback ends, so a direct
      // query on the same connection waits instead of inheriting this request's role, settings or open transaction
      // (B-86: the intermittent "permission denied for table show_lineup").
      try {
        return await db.transaction(async (tx) => {
          await tx.exec(`set local role ${ident(role)}`)
          await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ''])
          let rows, count
          if (url.pathname.includes('/rpc/')) {
            // PostgREST's shapes: a set of rows, one composite object, or a bare scalar. jsonb arguments are serialized.
            const args = JSON.parse(init.body)
            const [fn] = (await tx.query(`select p.proretset, t.typtype, p.proargnames, p.proargtypes::oid[]::regtype[]::text[] as argtypes
              from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [table])).rows
            const typeOf = (name) => fn?.argtypes[fn.proargnames.indexOf(name)]
            const call = `public.${ident(table)}(${Object.entries(args).map(([k, v]) => `${ident(k)} => ${bind(v !== null && typeOf(k) === 'jsonb' ? JSON.stringify(v) : v)}`).join(',')})`
            // 'p' pseudo type (record) is a "returns table" function; 'c' a composite row; anything else a scalar.
            const scalar = !fn.proretset && fn.typtype !== 'c'
            const all = (await tx.query(scalar ? `select ${call} as r` : `select * from ${call}`, params)).rows
            if (scalar) { return Response.json(all[0].r) }
            if (!fn.proretset) { return Response.json(all[0] ?? null) }
            const offset = Number(url.searchParams.get('offset') ?? 0)
            const limit = Math.min(cap, Number(url.searchParams.get('limit') ?? cap))
            const order = url.searchParams.get('order')?.split(',').map((s) => s.split('.')[0]) ?? []
            all.sort((a, b) => order.reduce((r, c) => r || String(a[c]).localeCompare(String(b[c])), 0))
            rows = all.slice(offset, offset + limit); count = all.length
          } else if (method === 'POST') {
            const row = JSON.parse(init.body)
            await tx.query(`insert into public.${ident(table)} (${Object.keys(row).map(ident).join(',')}) values (${Object.values(row).map((v) => bind(v && typeof v === 'object' ? JSON.stringify(v) : v)).join(',')})`, params)
            return new Response(null, { status: 201 })
          } else {
            const filters = (alias, embedded) => {
              const result = []
              for (const [field, value] of url.searchParams) {
                if (['select', 'order', 'limit', 'offset'].includes(field)) continue
                const [relation, column] = field.split('.')
                if (column ? relation !== embedded : embedded) continue
                const col = `${alias}.${ident(column ?? relation)}`
                const [, negation, op, arg] = /^(not\.)?(\w+)\.(.*)$/.exec(value)
                let clause
                if (op === 'in') clause = `${col} in (${arg.slice(1, -1).split(',').map((v) => bind(v.replace(/^"|"$/g, ''))).join(',')})`
                else if (op === 'is' && arg === 'null') clause = `${col} is null`
                else if (['eq', 'lt', 'gte'].includes(op)) clause = `${col} ${{ eq: '=', lt: '<', gte: '>=' }[op]} ${bind(arg)}`
                else throw new Error(`Unsupported test operator: ${op}`)
                result.push(negation ? `not (${clause})` : clause)
              }
              return result
            }
            const selection = url.searchParams.get('select') ?? '*'
            const where = filters('t', null)
            const projection = selection.split(/,(?![^()]*\))/).map((field) => {
              if (field.startsWith('rsvps')) {
                const inner = filters('r', 'rsvps')
                const predicate = ['r.show_id = t.id', ...inner].join(' and ')
                if (field.includes('!inner')) where.push(`exists (select 1 from public.rsvps r where ${predicate})`)
                const cols = field.match(/\((.*)\)/)[1].split(',')
                return `(select coalesce(jsonb_agg(jsonb_build_object(${cols.flatMap((c) => [`'${c}'`, `r.${ident(c)}`]).join(',')})), '[]') from public.rsvps r where ${predicate}) as rsvps`
              }
              if (field.startsWith('artists(')) return `(select jsonb_build_object('spotify_id', a.spotify_id, 'image_url', a.image_url) from public.artists a where a.id = t.artist_id) as artists`
              if (field.startsWith('series:show_series(')) {
                const cols = field.match(/\((.*)\)/)[1].split(',')
                return `(select to_jsonb(s) from (select ${cols.map(ident).join(',')} from public.show_series where id = t.series_id) s) as series`
              }
              // FT-0368: the place of the show's venue record (lib/place-label.ts VENUE_PLACE_EMBED).
              if (field.startsWith('venue_place:venues(')) {
                const cols = field.match(/\((.*)\)/)[1].split(',')
                return `(select to_jsonb(v) from (select ${cols.map(ident).join(',')} from public.venues where id = t.venue_id) v) as venue_place`
              }
              if (field === 'venue_zone:venues(time_zone)') {
                return `(select to_jsonb(v) from (select time_zone from public.venues where id = t.venue_id) v) as venue_zone`
              }
              const related = /^(show_ticket_status|show_ticket_private)\((.+)\)$/.exec(field)
              if (related) {
                const [, relation, columns] = related
                const where = ['r.show_id = t.id', ...filters('r', relation)].join(' and ')
                return `(select coalesce(jsonb_agg(to_jsonb(tickets)), '[]') from (
                  select ${columns.split(',').map(ident).join(',')} from public.${ident(relation)} r where ${where}
                ) tickets) as ${ident(relation)}`
              }
              return field === '*' ? 't.*' : `t.${ident(field)}`
            }).join(',')
            const predicate = where.length ? `where ${where.join(' and ')}` : ''
            count = Number((await tx.query(`select count(*) as n from (
              select ${projection} from public.${ident(table)} t ${predicate}
            ) selected`, params)).rows[0].n)
            const order = url.searchParams.get('order')?.split(',').map((s) => {
              const [column, direction, nulls] = s.split('.')
              return `t.${ident(column)} ${direction === 'desc' ? 'desc' : 'asc'} ${nulls === 'nullsfirst' ? 'nulls first' : 'nulls last'}`
            }).join(',')
            const limit = Math.min(cap, Number(url.searchParams.get('limit') ?? cap))
            const offset = Number(url.searchParams.get('offset') ?? 0)
            rows = (await tx.query(`select ${projection} from public.${ident(table)} t ${predicate} ${order ? `order by ${order}` : ''} limit ${bind(limit)} offset ${bind(offset)}`, params)).rows
          }
          const single = new Headers(init.headers).get('accept')?.includes('vnd.pgrst.object')
          return Response.json(single ? rows[0] ?? null : rows, { headers: { 'Content-Range': `0-${Math.max(0, rows.length - 1)}/${count}` } })
        })
      } catch (error) {
        return Response.json({ code: error.code, message: error.message, details: null, hint: null }, { status: 400 })
      }
    })
    pending = task.catch(() => {})
    return task
  } } })
  const idle = async () => {
    let queued
    do {
      queued = pending
      await queued
      // A finished response can enqueue the next page after the transport promise resolves.
      await setImmediate()
    } while (queued !== pending)
  }
  return { client, requests, idle }
}
