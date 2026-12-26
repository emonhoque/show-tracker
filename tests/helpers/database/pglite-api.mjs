// A deliberately small SQL adapter for application query-path tests. This is NOT PostgREST or GoTrue; its reads are translated by Demo Mode's.
// supabase-js builds real requests; PostgreSQL enforces the migration-derived grants, columns and RLS.
import { createClient } from '@supabase/supabase-js'
import { setImmediate } from 'node:timers/promises'
import { INTROSPECT_SQL } from '../../../demo/database.mjs'
import { Translator } from '../../../lib/demo/postgrest.ts'

export function pgliteApi(db, { cap = 2 } = {}) {
  let pending = Promise.resolve()
  /** Made with the first read, from the tables and foreign keys the migrations created. */
  let translator = null
  const requests = []
  const ident = (s) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Unsupported test identifier: ${s}`)
    return `"${s}"`
  }
  const client = (role, userId, headers = {}) => createClient('http://localhost:54321', 'synthetic', { global: { headers, fetch: (input, init = {}) => {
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
        translator ??= new Translator((await db.query(INTROSPECT_SQL)).rows[0].schema)
        return await db.transaction(async (tx) => {
          await tx.exec(`set local role ${ident(role)}`)
          await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [userId ?? '', JSON.stringify(headers)])
          let rows, count
          if (url.pathname.includes('/rpc/')) {
            // PostgREST's shapes: a set of rows, one composite object, or a bare scalar. jsonb arguments are serialized.
            const args = JSON.parse(init.body)
            const [fn] = (await tx.query(`select p.proretset, t.typtype, p.proargnames, p.proargtypes::oid[]::regtype[]::text[] as argtypes
              from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [table])).rows
            if (!fn) return Response.json({ code: 'PGRST202', message: `Could not find the function public.${table}`, details: null, hint: null }, { status: 404 })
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
            // Reads go through Demo Mode's translator, which is checked against the real PostgREST: joins nested to any depth, with their filters.
            url.searchParams.set('limit', String(Math.min(cap, Number(url.searchParams.get('limit') ?? cap))))
            const read = translator.translate('GET', url, new Headers({ prefer: 'count=exact' }), undefined)
            const [answer] = (await tx.query(read.sql, read.params)).rows
            rows = answer?.body ?? []; count = Number(answer?.total ?? 0)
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
