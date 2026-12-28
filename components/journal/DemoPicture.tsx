'use client'

import { useEffect, useRef } from 'react'
import { loadLettering } from '@/components/journal/fonts'
import { serverJournal } from '@/lib/journal/client'
import { photoIdsOf, textOf } from '@/lib/journal/document'
import { penOf } from '@/lib/journal/draw/canvas'
import { drawPicture } from '@/lib/journal/draw/card'
import { loadStamp } from '@/lib/journal/draw/stamp'
import { readPhotos } from '@/lib/journal/open'
import { Pictures } from '@/lib/journal/photos'

// The public demo only: the small picture of a card, drawn here from the card itself. Elsewhere it is saved with the card; the demo's dates move
// forward every week, and a saved picture would keep the old ones.

const made = new Map<string, Promise<HTMLCanvasElement>>()
async function draw(id: string): Promise<HTMLCanvasElement> {
  const card = await serverJournal.card(id), { facts, layout } = card, pictures = new Pictures()
  try {
    for (const [photo, stored] of await readPhotos(card, serverJournal)) pictures.add(photo, stored)
    await Promise.all([loadLettering([JSON.stringify(facts), ...textOf(layout)].join(' ')), loadStamp(facts).catch(() => {}), pictures.show(photoIdsOf(layout))])
    return drawPicture({ layout, facts, photo: pictures.get }, 648)
  } finally { pictures.end() }
}

export default function DemoPicture({ id, label }: { id: string; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let left = false
    const picture = made.get(id) ?? draw(id)
    made.set(id, picture)
    picture.then((drawn) => { if (!left && canvas.current) penOf(canvas.current).drawImage(drawn, 0, 0) }, () => { made.delete(id) })
    return () => { left = true }
  }, [id])
  return <canvas ref={canvas} width={648} height={810} className="jg-picture" role="img" aria-label={label} />
}
