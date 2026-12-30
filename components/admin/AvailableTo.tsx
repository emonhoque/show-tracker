import Link from '@/components/PressLink'
import { Button } from '@/components/ui/button'
import { IdentityList, IdentityRow } from '@/components/ui/identity-row'
import type { AvailableTo as Available } from '@/lib/feature-admin.server'
import { audienceText, type AvailableFeature } from '@/lib/feature-access'

/** On a feature's own page: who has it, in words, and the way to where that is changed (V2.3.6). There is no second switch. */
export function AvailableTo({ feature, available }: { feature: AvailableFeature; available: Available | null }) {
  const text = !available ? 'Could not be read. Reload the page.'
    : available.audience === 'nobody' ? 'Nobody' : audienceText({ audience: available.audience, selected: Array.from({ length: available.selected }) as never, requirements: [], part_of: null })
  return (
    <IdentityList className="admin-directory">
      <IdentityRow title="Available to" meta={text}
        actions={<Button asChild variant="outline"><Link href={`/profile/settings/admin/access?feature=${feature}`}>Change<span className="sr-only"> in Access Management</span></Link></Button>} />
    </IdentityList>
  )
}
