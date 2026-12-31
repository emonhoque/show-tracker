'use client'

import { Button } from '@/components/ui/button'

export const ReloadButton = () => <Button type="button" variant="outline" className="w-full" onClick={() => window.location.reload()}>Try again</Button>
