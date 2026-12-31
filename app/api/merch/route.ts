import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { validateUrl } from '@/lib/validation'
import { readMerchFields } from '@/lib/merch-fields'
import { parsePagination, uuidParam } from '@/lib/api-schemas'
import { readJsonObject, containsPattern } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

// GET /api/merch — List the signed-in member's own merch items
export const GET = whileOn('merch', memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const artist = searchParams.get('artist')
    const showId = searchParams.get('show_id')
    if (showId && !uuidParam.safeParse(showId).success) {
      return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    }
    const signed = searchParams.get('signed')
    const pagination = parsePagination(searchParams, { defaultLimit: 50, maxLimit: 100 })
    if (!pagination.success) {
      return NextResponse.json({ error: pagination.error }, { status: 400 })
    }
    const { page, limit } = pagination.data

    let query = supabase
      .from('merch_items')
      .select('*', { count: 'exact' })
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .order('id') // one order across pages, also for items added in the same moment

    if (category) {
      query = query.eq('category', category)
    }
    if (artist) {
      query = query.ilike('artist_name', containsPattern(artist))
    }
    if (showId) {
      query = query.eq('show_id', showId)
    }
    if (signed === 'true') {
      query = query.eq('is_signed', true)
    }

    const offset = (page - 1) * limit
    query = query.range(offset, offset + limit - 1)

    const { data: items, error, count } = await query

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load merch' }, { status: 500 })
    }

    // The three enrichment reads depend only on the page of items, so they run together (one round trip of waiting, not three).
    const itemIds = (items || []).map(item => item.id)
    const showIds = [...new Set((items || []).filter(i => i.show_id).map(i => i.show_id))]
    const artistIds = [...new Set((items || []).filter(i => i.artist_id).map(i => i.artist_id))]

    const [imageResult, showResult, artistResult] = await Promise.all([
      itemIds.length > 0
        ? supabase.from('merch_item_images').select('id, merch_item_id, image_url, display_order')
          .in('merch_item_id', itemIds).order('display_order', { ascending: true })
        : null,
      showIds.length > 0 ? supabase.from('shows').select('id, title, date_time, venue, zone:venues(time_zone)').in('id', showIds) : null,
      artistIds.length > 0 ? supabase.from('artists').select('id, artist_name, image_url').in('id', artistIds) : null,
    ])

    // Never "no pictures" for pictures that could not be read: saving such an item would remove them (DR-520).
    if (imageResult?.error) {
      console.error('Image read error:', imageResult.error)
      return NextResponse.json({ error: 'Could not load merch' }, { status: 500 })
    }

    let images: Record<string, Array<{ id: string; image_url: string; display_order: number }>> = {}
    if (imageResult?.data) {
      images = imageResult.data.reduce((acc, img) => {
        if (!acc[img.merch_item_id]) acc[img.merch_item_id] = []
        acc[img.merch_item_id].push(img)
        return acc
      }, {} as typeof images)
    }

    let shows: Record<string, { id: string; title: string; date_time: string; venue: string; zone: { time_zone: string | null } | null }> = {}
    if (showResult?.data) {
      shows = (showResult.data as unknown as Array<(typeof shows)[string]>).reduce((acc, s) => {
        acc[s.id] = s
        return acc
      }, {} as typeof shows)
    }

    let artists: Record<string, { id: string; artist_name: string; image_url: string | null }> = {}
    if (artistResult?.data) {
      artists = artistResult.data.reduce((acc, a) => {
        acc[a.id] = a
        return acc
      }, {} as typeof artists)
    }

    const enrichedItems = (items || []).map(item => ({
      ...item,
      images: images[item.id] || [],
      show: item.show_id ? shows[item.show_id] || null : null,
      artist: item.artist_id ? artists[item.artist_id] || null : null,
    }))

    const total = count || 0
    const totalPages = Math.ceil(total / limit)

    const response = NextResponse.json({
      items: enrichedItems,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))

/**
 * The same request twice at once: both can find the new item without pictures and add them. Whichever adds them last sees both here, and
 * both choose the same ones to keep.
 */
async function keepOneOfEachPicture(supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase'], itemId: string) {
  const { data, error } = await supabase.from('merch_item_images').select('id, image_url, display_order').eq('merch_item_id', itemId).order('id')
  const seen = new Set<string>()
  const extra = (data ?? []).filter(({ image_url, display_order }) => {
    const picture = `${display_order} ${image_url}`
    return seen.has(picture) || !seen.add(picture)
  })
  const removed = extra.length > 0 ? await supabase.from('merch_item_images').delete().in('id', extra.map(({ id }) => id)) : null
  if (error || removed?.error) console.error('Repeated pictures not checked:', error ?? removed?.error)
}

// POST /api/merch — Create a new merch item owned by the signed-in member
export const POST = whileOn('merch', async function (request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    const read = readMerchFields(body)
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })
    const { fields } = read
    const { image_urls } = body

    // Validate image URLs if present
    if (image_urls && Array.isArray(image_urls)) {
      if (image_urls.length > 5) {
        return NextResponse.json({ error: 'Maximum 5 images allowed per item' }, { status: 400 })
      }
      for (const url of image_urls) {
        const urlValidation = validateUrl(url)
        if (!urlValidation.isValid) {
          return NextResponse.json({ error: `Invalid image URL: ${urlValidation.error}` }, { status: 400 })
        }
      }
    }

    // Insert merch item
    const create = createRequest(request, user.id)
    let { data, error } = await once(supabase
      .from('merch_items')
      .insert([{ user_id: user.id, ...fields }])
      .select()
      .single(), create)
    // The same request again: the item is there already, with its pictures unless those are what failed the first time.
    let picturesMissing = Array.isArray(image_urls) && image_urls.length > 0
    const made = madeBefore('merch_items', error, create)
    if (made) {
      const again = await supabase.from('merch_items').select('*, merch_item_images(id)').eq('id', made).single()
      error = again.error
      if (again.data) {
        const { merch_item_images: pictures, ...item } = again.data
        picturesMissing &&= pictures.length === 0
        data = item
      }
    }

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not create merch item' }, { status: 500 })
    }

    // Insert images if provided
    if (picturesMissing) {
      const imageRows = image_urls.map((url: string, index: number) => ({
        merch_item_id: data.id,
        image_url: url,
        display_order: index,
      }))

      const { error: imgError } = await supabase
        .from('merch_item_images')
        .insert(imageRows)

      if (imgError) {
        console.error('Image insert error:', imgError)
        return NextResponse.json({ error: 'The item was added, but its pictures were not. Try again to add them.' }, { status: 500 })
      }
      if (create) await keepOneOfEachPicture(supabase, data.id)
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
