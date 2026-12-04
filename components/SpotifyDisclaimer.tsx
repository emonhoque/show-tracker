'use client'

import { ExternalLink, Music } from 'lucide-react'
import { Alert } from '@/components/ui/alert'

interface SpotifyDisclaimerProps {
  feature?: string
}

export function SpotifyDisclaimer({ feature = 'this feature' }: SpotifyDisclaimerProps) {
  return (
    <Alert tone="warning" className="p-5">
      <div className="space-y-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold">
            <Music aria-hidden="true" className="size-4" />
            Spotify Integration Not Configured
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            To use {feature}, you need to configure your Spotify API credentials.
          </p>
        </div>

        <div className="space-y-2 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Setup Instructions:</p>
          <ol className="ml-2 list-inside list-decimal space-y-1">
            <li>
              Go to the{' '}
              <a
                href="https://developer.spotify.com/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                Spotify Developer Dashboard
                <ExternalLink aria-hidden="true" className="size-3" />
              </a>
            </li>
            <li>Create a new app or use an existing one</li>
            <li>Copy your Client ID and Client Secret</li>
            <li>Add them to your <code className="rounded-chip bg-muted px-1 text-xs">.env.local</code> file:</li>
          </ol>

          <div className="rounded-control bg-muted p-3 font-mono text-xs text-foreground">
            <div>SPOTIFY_CLIENT_ID=your_client_id_here</div>
            <div>SPOTIFY_CLIENT_SECRET=your_client_secret_here</div>
          </div>

          <p className="text-xs">After adding the credentials, restart your development server.</p>
        </div>
      </div>
    </Alert>
  )
}
