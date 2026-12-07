// The control that last opened a dropdown menu. A dialog opened from one of its items returns focus there, because
// the item is gone by the time the dialog closes (components/ui/dropdown-menu.tsx records, dialog.tsx reads).
let openedBy: HTMLElement | null = null

export const rememberMenuTrigger = (trigger: HTMLElement) => {
  openedBy = trigger
}

export const lastMenuTrigger = () => openedBy
