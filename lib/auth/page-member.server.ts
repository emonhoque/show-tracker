import 'server-only'
import { headers } from 'next/headers'
import { PAGE_MEMBER_HEADER } from '@/lib/page-member'

export const PAGE_NOT_NAMED = 'This page is out of date. Reload it and try again.'

/**
 * Whether the page that asks says it was made for this member (lib/page-member.ts). For everything that changes the account itself: the proxy
 * lets a request without a name pass, and "signed in a moment ago" is no protection, because the next member of a shared browser just was.
 */
export const pageNames = async (member: string): Promise<boolean> => (await headers()).get(PAGE_MEMBER_HEADER) === member
