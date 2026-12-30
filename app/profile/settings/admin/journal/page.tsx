import { redirect } from 'next/navigation'

/** The Journal's settings are part of Studio's (V2.3.6), whose page checks who opens it. The address stays for bookmarks. */
export default function Page() {
  redirect('/profile/settings/admin/studio')
}
