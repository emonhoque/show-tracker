'use client'

import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'
import type { ExploreDemoKey } from '@/lib/explore/catalog'

// The interactive demonstrations (WS-L). Each is loaded only on the guide that names it, so no other page carries its code. A
// demonstration keeps its own temporary state in the browser, calls no route and writes nothing; Reset demo puts it back.
const loading = () => <p className="explore-demo-loading" role="status">Loading the demonstration…</p>
const DEMOS: Record<ExploreDemoKey, ComponentType> = {
  going: dynamic(() => import('./demos/GoingDemo').then((module) => module.GoingDemo), { ssr: false, loading }),
  goals: dynamic(() => import('./demos/GoalsDemo').then((module) => module.GoalsDemo), { ssr: false, loading }),
  'bucket-list': dynamic(() => import('./demos/BucketListDemo').then((module) => module.BucketListDemo), { ssr: false, loading }),
  notifications: dynamic(() => import('./demos/NotificationsDemo').then((module) => module.NotificationsDemo), { ssr: false, loading }),
}

export function ExploreDemo({ demo }: { demo: ExploreDemoKey }) {
  const Demo = DEMOS[demo]
  return Demo ? <section className="explore-demo" aria-label="Try it"><h2>Try it</h2><Demo /></section> : null
}
