import { redirect } from 'next/navigation'

// The bucket list lives in Profile, beside Goals. Its earlier address keeps working for saved links and earlier notifications.
export default function Page() {
  redirect('/profile/goals/bucket-list')
}
