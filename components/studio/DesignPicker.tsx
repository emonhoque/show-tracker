'use client'

import { useEffect, useRef, useState } from 'react'
import { PosterPicture } from '@/components/studio/Drawn'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { POSTERS } from '@/lib/studio/draw/posters'
import { POSTER_DESIGNS, type FestivalDocument, type PosterDesign } from '@/lib/studio/festival'

interface Props { festival: FestivalDocument; onPick: (design: PosterDesign) => void }

/** The member's own festival in every design: in one row beside the poster, and all together in a dialog. Only what is in sight is loaded and drawn. */
export function DesignPicker({ festival, onPick }: Props) {
  const row = useRef<HTMLDivElement>(null), [all, setAll] = useState(false), { design } = festival
  // The chosen one stands in the row where it can be seen, also after it was chosen among all.
  useEffect(() => {
    const here = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (here && row.current) { const { offsetLeft, offsetWidth } = here, { scrollLeft, clientWidth } = row.current; if (offsetLeft < scrollLeft || offsetLeft + offsetWidth > scrollLeft + clientWidth) row.current.scrollLeft = offsetLeft - (clientWidth - offsetWidth) / 2 }
  }, [design])
  const designs = (pick: (one: PosterDesign) => void) => POSTER_DESIGNS.map((one) => <button key={one} type="button" aria-pressed={design === one} onClick={() => pick(one)}><PosterPicture festival={{ ...festival, design: one }} decorative /><span>{POSTERS[one].name}</span></button>)
  return (
    <section>
      <div className="st-pick"><h2 id="st-design">Poster</h2><button type="button" aria-label={`All ${POSTER_DESIGNS.length} posters`} onClick={() => setAll(true)}>All {POSTER_DESIGNS.length}</button></div>
      <div ref={row} className="st-designs" data-kind="row" data-of="posters" role="group" aria-labelledby="st-design">{designs(onPick)}</div>
      <Dialog open={all} onOpenChange={setAll}>
        <DialogContent size="complex" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Posters</DialogTitle></DialogHeader>
          <DialogBody><div className="st-designs" data-kind="posters" role="group" aria-label="Posters">{all && designs((one) => { onPick(one); setAll(false) })}</div></DialogBody>
        </DialogContent>
      </Dialog>
    </section>
  )
}
