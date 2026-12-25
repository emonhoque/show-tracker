'use client'

import dynamic from 'next/dynamic'

/** Rendered for new members only, so everyone else's Home never loads the list or the notification card. */
export const NewMemberStart = dynamic(() => import('./GettingStarted').then((module) => module.GettingStarted))
