"use client"

import * as React from "react"
import { Disc3, Layers, MapPin, Music2, User } from "lucide-react"

import { GeneratedShowArt } from "@/components/artwork/GeneratedShowArt"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import "./identity-row.css"

export type IdentityKind = "artist" | "member" | "venue" | "show" | "group" | "release"

const FALLBACK_ICONS = {
  artist: Music2,
  member: User,
  venue: MapPin,
  show: Music2,
  group: Layers,
  release: Disc3,
} as const

/**
 * Identity thumbnail for compact rows: round for artists and members,
 * square for venues and releases (MAINT-21), portrait-proportioned for shows and event groups.
 * Falls back to an entity icon when artwork is absent or fails to load; a show with the generated-art attributes (FT-0211) falls
 * back to its generated artwork instead, so every show without a poster looks the same everywhere.
 */
function IdentityThumb({
  src,
  kind = "artist",
  size = 40,
  className,
  generated,
}: {
  src?: string | null
  kind?: IdentityKind
  size?: number
  className?: string
  /** The show's id, title, venue and city: draws its generated artwork where there is no usable poster (kind "show" only). */
  generated?: { id?: string | null; title: string; venue?: string | null; city?: string | null }
}) {
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null)
  const Icon = FALLBACK_ICONS[kind]
  const validSrc = src && failedUrl !== src ? src : null
  const height = kind === "show" || kind === "group" ? Math.round(size * 1.25) : size

  return (
    <span
      data-slot="identity-thumb"
      data-kind={kind}
      data-placeholder={!validSrc && !(generated && kind === "show") ? "" : undefined}
      style={{ width: size, height }}
      className={cn("identity-thumb", className)}
      aria-hidden="true"
    >
      {validSrc ? (
        // eslint-disable-next-line @next/next/no-img-element -- external or blob artwork URLs with local onError fallback
        <img
          src={validSrc}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedUrl(validSrc)}
        />
      ) : generated && kind === "show" ? (
        <GeneratedShowArt decorative {...generated} />
      ) : (
        <Icon className="size-4" />
      )}
    </span>
  )
}

function IdentityList({
  className,
  ...props
}: React.ComponentProps<"ul">) {
  return <ul data-slot="identity-list" className={cn("identity-rows", className)} {...props} />
}

function IdentityRow({
  as = "li",
  thumb,
  title,
  meta,
  actions,
  className,
}: {
  as?: "li" | "div"
  thumb?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const Tag = as
  return (
    <Tag data-slot="identity-row" className={cn("identity-row", className)}>
      {thumb}
      <div className="identity-row-text">
        <p className="identity-row-title">{title}</p>
        {meta && <p className="identity-row-meta">{meta}</p>}
      </div>
      {actions && <div className="identity-row-actions">{actions}</div>}
    </Tag>
  )
}

/**
 * A chosen entity rendered inside a labelled, bordered row box with a 44px
 * action button (such as "Change" or "Clear").
 */
function SelectedIdentity({
  label,
  required,
  thumb,
  title,
  meta,
  action = "Change",
  actionLabel,
  actionRef,
  disabled = false,
  onAction,
}: {
  label: string
  required?: boolean
  thumb?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  action?: string
  actionLabel?: string
  actionRef?: React.Ref<HTMLButtonElement>
  disabled?: boolean
  onAction: () => void
}) {
  const labelId = React.useId()
  return (
    <div className="grid gap-1.5" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="text-sm font-medium leading-none">
        {label}
        {required && (
          <span className="ms-0.5 text-danger" aria-hidden="true">
            *
          </span>
        )}
      </span>
      <ul className="identity-selected">
        <IdentityRow
          thumb={thumb}
          title={title}
          meta={meta}
          actions={
            <Button
              ref={actionRef}
              type="button"
              variant="outline"
              disabled={disabled}
              aria-label={actionLabel ?? `${action} ${label.toLowerCase()}`}
              onClick={onAction}
            >
              {action}
            </Button>
          }
        />
      </ul>
    </div>
  )
}

export { IdentityList, IdentityRow, IdentityThumb, SelectedIdentity }
