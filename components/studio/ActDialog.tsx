'use client'

import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { actsOn, daysOf, moveAct, putOnDay, shiftAct, TIERS, type Act, type FestivalDocument, type Tier } from '@/lib/studio/festival'

const SIZES = TIERS.map((label, i) => ({ value: String(i), label: i === 0 ? 'Headliner' : label }))

/** One artist on the bill: how large, on which day, and before or after whom. */
export function ActDialog({ festival, act, onChange, onRemove, onClose }: { festival: FestivalDocument; act: Act; onChange: (next: FestivalDocument) => void; onRemove: () => void; onClose: () => void }) {
  const { name, tier, day } = act, near = actsOn(festival, day).filter((one) => one.tier === tier), at = near.indexOf(act), days = daysOf(festival)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form">
        <DialogHeader><DialogTitle>{name}</DialogTitle><DialogDescription>{near.length > 1 ? `Number ${at + 1} of ${near.length} at this size` : 'The only one at this size'}</DialogDescription></DialogHeader>
        <DialogBody>
          <section className="st-field"><h3>Size on the bill</h3><SegmentedControl options={SIZES} value={String(tier)} onValueChange={(next) => onChange(moveAct(festival, name, Number(next) as Tier, null))} label="Size on the bill" className="w-full" /></section>
          {festival.days > 1 && <section className="st-field"><h3>Day</h3><SegmentedControl options={days.map((one, i) => ({ value: String(i), label: one.slice(0, 3), ariaLabel: one }))} value={String(day)} onValueChange={(next) => onChange(putOnDay(festival, name, Number(next)))} label="Day" className="w-full" /></section>}
          {near.length > 1 && (
            <section className="st-field"><h3>Place</h3><div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={at === 0} onClick={() => onChange(shiftAct(festival, name, -1))}><ArrowLeft aria-hidden="true" />Earlier</Button>
              <Button variant="outline" className="flex-1" disabled={at === near.length - 1} onClick={() => onChange(shiftAct(festival, name, 1))}>Later<ArrowRight aria-hidden="true" /></Button>
            </div></section>
          )}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onRemove}><Trash2 aria-hidden="true" />Take off the bill</Button><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
