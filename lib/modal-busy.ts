/**
 * Whether the page is busy with something the member must not be interrupted in: an open modal dialog (any Radix
 * dialog or alert dialog, or a native `<dialog open>`) or a form with unsaved changes. Shell-level notices wait while
 * it is true: the achievement celebration (MAINT-12 §10) and the one-time introduction (MAINT-16).
 */
export function isModalBusy(doc: Document = document): boolean {
  return !!doc.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], dialog[open]') ||
    doc.documentElement.dataset.unsavedChanges === 'true'
}
