'use client'

import Image from 'next/image'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import type { OAuthProvider } from '@/lib/auth/registration'
import './oauth-provider-button.css'

const labels = {
  google: 'Continue with Google',
  discord: 'Continue with Discord',
}

/** Google's or Discord's own mark, for the appearance in use. */
export function ProviderMark({ provider }: { provider: OAuthProvider }) {
  return (
    <span className="oauth-provider-mark">
      {provider === 'google' ? (
        <Image className="oauth-google-mark" src="/google.svg" alt="" unoptimized width={20} height={20} />
      ) : (
        <>
          <Image className="oauth-discord-light" src="/discord.svg" alt="" unoptimized width={20} height={15} />
          <Image className="oauth-discord-dark" src="/discord-white.svg" alt="" unoptimized width={20} height={15} />
        </>
      )}
    </span>
  )
}

export function OAuthProviderButton({ provider, disabled }: {
  provider: OAuthProvider
  disabled?: boolean
}) {
  const form = useFormStatus()
  const loading = form.pending && form.data.get('provider') === provider

  return (
    <Button type="submit" name="provider" value={provider} variant="outline"
      className="oauth-provider-button" loading={loading} disabled={disabled || form.pending}>
      {!loading && <ProviderMark provider={provider} />}
      <span>{labels[provider]}</span>
    </Button>
  )
}
