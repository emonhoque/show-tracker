'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { RailSteps, useRail } from '@/components/journal/Rail'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

interface Props<One extends string> {
  /** What the choice is called on the page, and what one looks through in the dialog. */
  title: string
  every: string
  kind: 'posters' | 'tickets'
  designs: readonly One[]
  chosen: One
  nameOf: (design: One) => string
  onPick: (design: One) => void
  /** The member's own piece in this design. */
  children: (design: One) => ReactNode
}

/** The member's own festival or ticket in every design: in one row on the page, and all together in a dialog. Only what is in sight is loaded and drawn. */
export function DesignPicker<One extends string>({ title, every, kind, designs, chosen, nameOf, onPick, children }: Props<One>) {
  const { hold, row, ...rail } = useRail(designs), [all, setAll] = useState(false)
  // The chosen one stands in the row where it can be seen, also after it was chosen among all.
  useEffect(() => {
    const here = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!row || !here) return
    const { offsetLeft, offsetWidth } = here, { scrollLeft, clientWidth } = row
    if (offsetLeft < scrollLeft || offsetLeft + offsetWidth > scrollLeft + clientWidth) row.scrollTo({ left: offsetLeft - (clientWidth - offsetWidth) / 2, behavior: 'instant' })
  }, [row, chosen])
  const buttons = (pick: (design: One) => void) => designs.map((design) => <button key={design} type="button" aria-pressed={chosen === design} onClick={() => pick(design)}>{children(design)}<span>{nameOf(design)}</span></button>)
  return (
    <section>
      <div className="st-pick"><h2 id="st-design">{title}</h2><button type="button" aria-label={`All ${designs.length} ${every.toLowerCase()}`} onClick={() => setAll(true)}>All {designs.length}</button><RailSteps rail={rail} of={every} /></div>
      <div ref={hold} className="st-designs" data-kind="row" data-of={kind} role="group" aria-labelledby="st-design">{buttons(onPick)}</div>
      <Dialog open={all} onOpenChange={setAll}>
        <DialogContent size="complex" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{every}</DialogTitle></DialogHeader>
          <DialogBody><div className="st-designs" data-kind={kind} role="group" aria-label={every}>{all && buttons((design) => { onPick(design); setAll(false) })}</div></DialogBody>
        </DialogContent>
      </Dialog>
    </section>
  )
}
