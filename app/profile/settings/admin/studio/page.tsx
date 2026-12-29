import { redirect } from 'next/navigation'

/** Studio's switch moved to Access Management (V2.3.6), which checks who opens it. The address stays for bookmarks. */
export default function Page() {
  redirect('/profile/settings/admin/access?feature=studio')
}
