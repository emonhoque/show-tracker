import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { validateUrl } from '@/lib/validation'
import { readMerchFields } from '@/lib/merch-fields'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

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

    const read = readMerchFields(body)
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })
    const { fields } = read
    const { image_urls } = body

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
      .update(fields)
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
