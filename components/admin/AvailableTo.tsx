import Link from '@/components/PressLink'
import { Button } from '@/components/ui/button'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import { audienceWords, type AvailableFeature, type AvailableToRow } from '@/lib/feature-access'

/** On a feature's own page: who has it, in words, and the way to where that is changed (V2.3.6). There is no second switch. */
export function AvailableTo({ feature, available }: { feature: AvailableFeature; available: AvailableToRow | null }) {
  const text = !available ? 'Could not load. Reload the page to try again.' : audienceWords(available)
  return (
    <IdentityList className="admin-directory">
      <IdentityRow title="Availability" meta={text}
        actions={<Button asChild variant="outline"><Link href={`/profile/settings/admin/access?feature=${feature}`}>Change<span className="sr-only"> in Access Management</span></Link></Button>} />
    </IdentityList>
  )
}
