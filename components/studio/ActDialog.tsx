'use client'

import { ArrowLeft, ArrowRight, Plus, Trash2, X } from 'lucide-react'
import { useRail } from '@/components/journal/Rail'
import { ArtistSearch } from '@/components/studio/ArtistSearch'
import { Button, IconButton } from '@/components/ui/button'
import { ChipGroup } from '@/components/ui/chip'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { actName, actsOn, daysOf, FESTIVAL_LIMITS, joinActs, labelAct, moveAct, playWith, playWithout, putOnDay, shiftAct, TIERS, type Act, type FestivalDocument, type Found, type Tier } from '@/lib/studio/festival'

const SIZES = TIERS.map((label, i) => ({ value: String(i), label: i === 0 ? 'Headliner' : label }))

interface Props { festival: FestivalDocument; act: Act; seen: ReadonlyArray<Found & { times: number }>; wanted: readonly Found[]; onChange: (next: FestivalDocument) => void; onRemove: () => void; onClose: () => void }

/** One entry of the bill: how large, on which day, before or after whom, who plays it, and what the set is called. */
export function ActDialog({ festival, act, seen, wanted, onChange, onRemove, onClose }: Props) {
  const { id, artists, label = '', tier, day } = act, today = actsOn(festival, day), near = today.filter((one) => one.tier === tier), at = near.indexOf(act), days = daysOf(festival)
  const room = FESTIVAL_LIMITS.together - artists.length, others = today.filter((one) => one.id !== id && one.artists.length <= room), { hold } = useRail(others.length)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="form">
        <DialogHeader><DialogTitle>{actName(act)}</DialogTitle><DialogDescription>{near.length > 1 ? `Number ${at + 1} of ${near.length} at this size` : 'The only one at this size'}</DialogDescription></DialogHeader>
        <DialogBody>
          <section className="st-field"><h3>Size on the bill</h3><SegmentedControl options={SIZES} value={String(tier)} onValueChange={(next) => onChange(moveAct(festival, id, Number(next) as Tier, null))} label="Size on the bill" className="w-full" /></section>
          {festival.days > 1 && <section className="st-field"><h3>Day</h3><SegmentedControl options={days.map((one, i) => ({ value: String(i), label: one.slice(0, 3), ariaLabel: one }))} value={String(day)} onValueChange={(next) => onChange(putOnDay(festival, id, Number(next)))} label="Day" className="w-full" /></section>}
          {near.length > 1 && (
            <section className="st-field"><h3>Place</h3><div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={at === 0} onClick={() => onChange(shiftAct(festival, id, -1))}><ArrowLeft aria-hidden="true" />Earlier</Button>
              <Button variant="outline" className="flex-1" disabled={at === near.length - 1} onClick={() => onChange(shiftAct(festival, id, 1))}>Later<ArrowRight aria-hidden="true" /></Button>
            </div></section>
          )}
          <section className="st-field">
            <h3 id="st-set-label">Set label</h3>
            <Input aria-labelledby="st-set-label" value={label} maxLength={FESTIVAL_LIMITS.label} placeholder="Sunrise Set" autoComplete="off" onChange={(event) => onChange(labelAct(festival, id, event.target.value))} />
          </section>
          <section className="st-field">
            <h3>Back to back</h3>
            {artists.length > 1 && (
              <ul className="st-together">
                {artists.map(({ name }, i) => <li key={`${i}${name}`}><span>{name}</span><IconButton label={`Take ${name} out of this set`} onClick={() => onChange(playWithout(festival, id, i))}><X aria-hidden="true" /></IconButton></li>)}
              </ul>
            )}
            <ArtistSearch festival={festival} seen={seen} wanted={wanted} full={room < 1} label="Add an artist to this set" placeholder="Plays with" onAdd={(found) => onChange(playWith(festival, id, found))}>
              {others.length > 0 && (
                <div>
                  <p className="st-count mb-2">Or join with a set from this lineup</p>
                  <ChipGroup ref={hold} label="Join with a set from this lineup" scroll>{others.map((one) => <button key={one.id} type="button" className="st-idea" onClick={() => onChange(joinActs(festival, id, one.id))}><Plus aria-hidden="true" />{actName(one)}</button>)}</ChipGroup>
                </div>
              )}
            </ArtistSearch>
          </section>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onRemove}><Trash2 aria-hidden="true" />Take off the bill</Button><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
