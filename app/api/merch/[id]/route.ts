import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import {
  validateMerchName,
  validateArtistName,
  validateMerchCategory,
  validateMerchCondition,
  validatePurchaseSource,
  validateMerchVariant,
  validateMerchNotes,
  validateQuantity,
  validateUrl,
} from '@/lib/validation'
import { parsePriceToMinor } from '@/lib/merch'
import { readJsonObject, optionalUuid } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// GET /api/merch/[id] — Get a single merch item owned by the signed-in member
export const GET = whileOn('merch', memberGet(async ({ supabase }, request: NextRequest,
  { params }: { params: Promise<{ id: string }> }) => {
  try {
    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid item ID' }, { status: 400 })
    const id = parsedId.data

    // RLS scopes this to the signed-in member's own items (merch_items_select_own).
    const { data: item, error } = await supabase
      .from('merch_items')
      .select('*')
      .eq('id', id)
      .single()

    if (error || !item) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }

    // Fetch images
    const { data: images, error: imagesError } = await supabase
      .from('merch_item_images')
      .select('*')
      .eq('merch_item_id', id)
      .order('display_order', { ascending: true })
    // Never "no pictures" for pictures that could not be read: saving such an item would remove them (DR-520).
    if (imagesError) {
      console.error('Image read error:', imagesError)
      return NextResponse.json({ error: 'Could not load merch item' }, { status: 500 })
    }

    // Fetch linked show
    let show = null
    if (item.show_id) {
      const { data: showData } = await supabase
        .from('shows')
        .select('id, title, date_time, venue, zone:venues(time_zone)')
        .eq('id', item.show_id)
        .single()
      show = showData
    }

    // Fetch linked artist
    let artist = null
    if (item.artist_id) {
      const { data: artistData } = await supabase
        .from('artists')
        .select('id, artist_name, image_url')
        .eq('id', item.artist_id)
        .single()
      artist = artistData
    }

    return NextResponse.json({
      ...item,
      images: images || [],
      show,
      artist,
    })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))

// PUT /api/merch/[id] — Update a merch item owned by the signed-in member
export const PUT = whileOn('merch', async function (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid item ID' }, { status: 400 })
    const id = parsedId.data
    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })

    const {
      artist_name,
      artist_id,
      show_id,
      name,
      category,
      variant,
      quantity,
      condition,
      purchase_date,
      purchase_price,
      purchase_source,
      is_signed,
      is_limited_edition,
      is_custom,
      notes,
      image_urls,
    } = body

    // Optional identifiers: blank means none; anything else must be a UUID (a bad one is a 400, not a database error).
    const linkedArtist = optionalUuid(artist_id)
    if (!linkedArtist.ok) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const linkedShow = optionalUuid(show_id)
    if (!linkedShow.ok) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    // Validate required fields
    const nameValidation = validateMerchName(name)
    if (!nameValidation.isValid) {
      return NextResponse.json({ error: nameValidation.error }, { status: 400 })
    }

    const artistNameValidation = validateArtistName(artist_name)
    if (!artistNameValidation.isValid) {
      return NextResponse.json({ error: artistNameValidation.error }, { status: 400 })
    }

    const categoryValidation = validateMerchCategory(category)
    if (!categoryValidation.isValid) {
      return NextResponse.json({ error: categoryValidation.error }, { status: 400 })
    }

    const conditionValidation = validateMerchCondition(condition || 'new')
    if (!conditionValidation.isValid) {
      return NextResponse.json({ error: conditionValidation.error }, { status: 400 })
    }

    const sourceValidation = validatePurchaseSource(purchase_source || '')
    if (!sourceValidation.isValid) {
      return NextResponse.json({ error: sourceValidation.error }, { status: 400 })
    }

    const variantValidation = validateMerchVariant(variant || '')
    if (!variantValidation.isValid) {
      return NextResponse.json({ error: variantValidation.error }, { status: 400 })
    }

    const notesValidation = validateMerchNotes(notes || '')
    if (!notesValidation.isValid) {
      return NextResponse.json({ error: notesValidation.error }, { status: 400 })
    }

    const qty = quantity ? parseInt(quantity, 10) : 1
    const qtyValidation = validateQuantity(qty)
    if (!qtyValidation.isValid) {
      return NextResponse.json({ error: qtyValidation.error }, { status: 400 })
    }

    let priceMinor: number | null = null
    if (purchase_price) {
      priceMinor = parsePriceToMinor(String(purchase_price))
    }

    // Everything about the pictures that can be refused is refused before the first write (DR-520). A picture the item already has
    // was accepted when it was added; only new addresses are checked.
    const pictures = Array.isArray(image_urls) ? image_urls as string[] : null
    let picturesBefore: Array<{ id: string; image_url: string }> = []
    if (pictures) {
      if (pictures.length > 5) {
        return NextResponse.json({ error: 'Maximum 5 images allowed per item' }, { status: 400 })
      }
      const { data: stored, error: readError } = await supabase
        .from('merch_item_images')
        .select('id, image_url')
        .eq('merch_item_id', id)
        .order('display_order', { ascending: true })
      if (readError) {
        console.error('Image read error:', readError)
        return NextResponse.json({ error: 'Could not update merch item' }, { status: 500 })
      }
      picturesBefore = stored ?? []
      const kept = new Set(picturesBefore.map((picture) => picture.image_url))
      for (const url of pictures) {
        if (kept.has(url)) continue
        const urlValidation = typeof url === 'string' && url ? validateUrl(url) : { isValid: false, error: 'Enter a valid URL' }
        if (!urlValidation.isValid) {
          return NextResponse.json({ error: `Invalid image URL: ${urlValidation.error}` }, { status: 400 })
        }
      }
    }
    const picturesChange = pictures !== null
      && (pictures.length !== picturesBefore.length || pictures.some((url, index) => url !== picturesBefore[index].image_url))

    // Update the item — RLS (merch_items_update_own) restricts this to rows
    // the signed-in member owns.
    const { data, error } = await supabase
      .from('merch_items')
      .update({
        artist_name: artistNameValidation.sanitizedValue,
        artist_id: linkedArtist.value,
        show_id: linkedShow.value,
        name: nameValidation.sanitizedValue,
        category: categoryValidation.sanitizedValue,
        variant: variantValidation.sanitizedValue || null,
        quantity: qty,
        condition: conditionValidation.sanitizedValue,
        purchase_date: purchase_date || null,
        purchase_price_minor: priceMinor,
        purchase_source: sourceValidation.sanitizedValue || null,
        is_signed: is_signed === true,
        is_limited_edition: is_limited_edition === true,
        is_custom: is_custom === true,
        notes: notesValidation.sanitizedValue || null,
      })
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not update merch item' }, { status: 500 })
    }

    if (!data) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }

    // The new pictures are written before the old ones go, so a failed write never leaves the item without pictures (DR-520).
    // Saving again after either answer puts everything right.
    if (picturesChange && pictures) {
      if (pictures.length > 0) {
        const { error: writeError } = await supabase
          .from('merch_item_images')
          .insert(pictures.map((url, index) => ({ merch_item_id: id, image_url: url, display_order: index })))
        if (writeError) {
          console.error('Image insert error:', writeError)
          return NextResponse.json({ error: 'The details were saved, but not the change to your pictures. Try saving again.' }, { status: 500 })
        }
      }
      if (picturesBefore.length > 0) {
        const { error: removeError } = await supabase
          .from('merch_item_images')
          .delete()
          .in('id', picturesBefore.map((picture) => picture.id))
        if (removeError) {
          console.error('Image delete error:', removeError)
          return NextResponse.json({ error: 'The details were saved, but the old pictures could not be removed. Try saving again.' }, { status: 500 })
        }
      }
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

// DELETE /api/merch/[id] — Delete a merch item owned by the signed-in member
export const DELETE = whileOn('merch', async function (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid item ID' }, { status: 400 })
    const id = parsedId.data

    // Images will be cascade deleted. RLS (merch_items_delete_own) restricts
    // this to rows the signed-in member owns.
    const { data, error } = await supabase
      .from('merch_items')
      .delete()
      .eq('id', id)
      .select('id')

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not delete merch item' }, { status: 500 })
    }
    // RLS removes nothing for another member's item. Say so instead of reporting a deletion.
    if (!data || data.length === 0) {
      return NextResponse.json({ error: 'Merch item not found' }, { status: 404 })
    }

    return NextResponse.json({ message: 'Item deleted' })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
