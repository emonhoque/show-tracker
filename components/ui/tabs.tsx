"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { cn } from "@/lib/utils"
import { segmentClasses, segmentedListClasses } from "@/components/ui/segmented-control"

/**
 * In-page tabs (Radix: roving tabindex, arrow keys, aria-selected) share the
 * segmented-control look so Upcoming/Past, artist scopes and similar view
 * switches read as one family. Route navigation uses link tabs instead
 * (see ProfileTabs); they are a different semantic and style.
 */
function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(segmentedListClasses, className)}
      {...props}
    />
  )
}

function TabsTrigger({
  className,
  onPointerDown,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(segmentClasses, "data-[state=active]:bg-accent data-[state=active]:text-selected-foreground data-[state=active]:hover:text-selected-foreground", className)}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        // Radix focuses the tab on a press, which browsers show like a keyboard's focus. Focused here first, it shows no ring.
        if (event.pointerType === "mouse") event.currentTarget.focus({ focusVisible: false } as FocusOptions)
      }}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
