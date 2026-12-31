import {
  validateMerchName,
  validateArtistName,
  validateMerchCategory,
  validateMerchCondition,
  validatePurchaseSource,
  validateMerchVariant,
  validateMerchNotes,
  validateQuantity,
} from './validation'
import { parsePriceToMinor } from './merch'
import { optionalUuid } from './request-input'

/** What adding and editing an item accept, checked the same way. The pictures are checked by each route, which differ there. */
export function readMerchFields(body: Record<string, unknown>) {
  const refused = (error: string | undefined) => ({ ok: false as const, error })
  const text = (value: unknown) => (value || '') as string

  // Optional identifiers: blank means none; anything else must be a UUID (a bad one is a 400, not a database error).
  const artist = optionalUuid(body.artist_id)
  if (!artist.ok) return refused('Invalid artist ID')
  const show = optionalUuid(body.show_id)
  if (!show.ok) return refused('Invalid show ID')

  const name = validateMerchName(body.name as string)
  if (!name.isValid) return refused(name.error)
  const artistName = validateArtistName(body.artist_name as string)
  if (!artistName.isValid) return refused(artistName.error)
  const category = validateMerchCategory(body.category as string)
  if (!category.isValid) return refused(category.error)
  const condition = validateMerchCondition(text(body.condition) || 'new')
  if (!condition.isValid) return refused(condition.error)
  const source = validatePurchaseSource(text(body.purchase_source))
  if (!source.isValid) return refused(source.error)
  const variant = validateMerchVariant(text(body.variant))
  if (!variant.isValid) return refused(variant.error)
  const notes = validateMerchNotes(text(body.notes))
  if (!notes.isValid) return refused(notes.error)
  const quantity = body.quantity ? parseInt(body.quantity as string, 10) : 1
  const counted = validateQuantity(quantity)
  if (!counted.isValid) return refused(counted.error)

  return {
    ok: true as const,
    fields: {
      artist_name: artistName.sanitizedValue,
      artist_id: artist.value,
      show_id: show.value,
      name: name.sanitizedValue,
      category: category.sanitizedValue,
      variant: variant.sanitizedValue || null,
      quantity,
      condition: condition.sanitizedValue,
      purchase_date: body.purchase_date || null,
      purchase_price_minor: body.purchase_price ? parsePriceToMinor(String(body.purchase_price)) : null,
      purchase_source: source.sanitizedValue || null,
      is_signed: body.is_signed === true,
      is_limited_edition: body.is_limited_edition === true,
      is_custom: body.is_custom === true,
      notes: notes.sanitizedValue || null,
    },
  }
}
