// The choices a member keeps with the account (MIG-129): which music service and maps app come first (FT-0286) and the posters of each
// Recap (FT-0400). Their own row only, known values only, one choice at a time. All data is synthetic.
import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `ea000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2)

export async function memberChoicesChecks(db, ok) {
  const { one, member, failure } = dbSession(db)
  const same = (title, got, wanted) => ok(title, JSON.stringify(got) === JSON.stringify(wanted), JSON.stringify(got))
  await seedMembers(db, [{ id: ADA, email: 'mc-ada@example.test', name: 'Ada Choice' }, { id: BEN, email: 'mc-ben@example.test', name: 'Ben Choice' }], [])
  const link = (kind, service, who = ADA) => member(who, () => one('select public.set_my_link_service($1, $2) r', [kind, service])).then((row) => row.r)
  const posters = (recap, choice, who = ADA) => member(who, () => one('select public.set_my_recap_posters($1, $2) r', [recap, choice === null ? null : JSON.stringify(choice)])).then((row) => row.r)
  const code = async (run) => (await failure(run))?.code ?? 'saved'
  const row = (who) => member(who, () => one('select music_service m, maps_service g, recap_posters p, show_expenses_by_default s from public.member_preferences where user_id = $1', [who]))

  await link('music', 'apple_music')
  await link('maps', 'apple')
  same('two choices stand beside each other and touch no other preference', await row(ADA), { m: 'apple_music', g: 'apple', p: {}, s: false })
  same('an unknown kind, a service of the other kind and an empty one are refused', [await code(() => link('calendar', 'apple')), await code(() => link('music', 'google')), await code(() => link('maps', null))], ['22023', '22023', '22023'])

  const wall = { order: [id(10), id(11)], left: [id(12)], all: false }
  await posters('2026', wall)
  await posters('all', { ...wall, all: true })
  same('each Recap keeps its own posters', Object.keys((await row(ADA)).p).sort(), ['2026', 'all'])
  same('forgetting one leaves the other', [await posters('2026', null), Object.keys((await row(ADA)).p)], [null, ['all']])
  same('what is no choice of posters is refused', [
    await code(() => posters('26', wall)), await code(() => posters('2026', {})), await code(() => posters('2026', { ...wall, order: [] })), await code(() => posters('2026', { ...wall, order: ['x'] })),
    await code(() => posters('2026', { ...wall, note: 'x' })), await code(() => posters('2026', { ...wall, all: 'yes' })), await code(() => posters('2026', { ...wall, left: Array.from({ length: 61 }, (_, n) => id(n + 100)) })),
  ], Array(7).fill('22023'))
  await posters('2025', wall, BEN)
  same('another member reads and changes only their own', [(await member(BEN, () => one('select count(*)::int c from public.member_preferences'))).c, Object.keys((await row(ADA)).p)], [1, ['all']])
}
