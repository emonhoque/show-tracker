/*
 * The whole merchandise collection, for a page that filters, searches and sorts it in the browser (DR-503: only the newest 50
 * were read, while the totals counted all). The first answer is used as it is when it already holds everything.
 */

export interface MerchListAnswer<Item> {
  items?: Item[]
  pagination?: { hasNext?: boolean }
}

const PAGE = 100
/** A bound far above any collection, so a broken answer cannot keep the page asking. */
const MOST_PAGES = 100

export async function wholeMerchCollection<Item extends { id: string }>(first: MerchListAnswer<Item>, request: typeof fetch = fetch): Promise<Item[]> {
  if (!first.pagination?.hasNext) return first.items ?? []
  const all = new Map<string, Item>()
  for (let page = 1; page <= MOST_PAGES; page++) {
    const response = await request(`/api/merch?limit=${PAGE}&page=${page}`)
    if (!response.ok) throw new Error('Your collection could not be loaded.')
    const answer = await response.json() as MerchListAnswer<Item>
    for (const item of answer.items ?? []) all.set(item.id, item)
    if (!answer.pagination?.hasNext) break
  }
  return [...all.values()]
}
