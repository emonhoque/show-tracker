'use client'

import { useState, type ReactNode } from 'react'
import { AdminPageViews, AdminWorkspaceLayout } from '@/components/AdminWorkspace'
import { BulkImport } from '@/components/show-import/BulkImport'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useFileDrag } from '@/components/ui/file-drop'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useUnsavedGuard } from '@/lib/hooks/use-unsaved-guard'
import { importExportHref, importExportViews, type ImportExportView } from '@/lib/settings-sections'
import { ExportView } from './ExportView'
import { HistoryView } from './HistoryView'
import { ImportView } from './ImportView'
import './import-export.css'

const LABELS: Record<ImportExportView, string> = { ai: 'AI Importer', import: 'Import', export: 'Export', history: 'History' }
type Open = false | 'review' | 'import'

/**
 * Settings, Import & Export (V2.2.5, DEC-939). Four views with an address of their own. A view that was opened stays mounted, so a review in
 * one of them is still there after a look at another; the history is read anew each time.
 */
export default function ImportExport({ start }: { start: ImportExportView }) {
  const [view, setView] = useState(start)
  const [opened, setOpened] = useState<ReadonlySet<ImportExportView>>(new Set([start]))
  const [ai, setAi] = useState<Open>(false)
  const [file, setFile] = useState<Open>(false)
  const { pending, leave, stay } = useUnsavedGuard(ai !== false || file !== false)
  // A file dropped beside the drop area must not open in the browser and take a review with it.
  useFileDrag()
  const running = ai === 'import' || file === 'import'
  const show = (next: ImportExportView) => {
    setView(next)
    setOpened((current) => new Set(current).add(next))
    window.history.replaceState(null, '', importExportHref(next))
  }
  const panel = (id: ImportExportView, content: ReactNode) => opened.has(id) && <div key={id} hidden={view !== id}>{content}</div>
  return (
    <AdminWorkspaceLayout section="bulk-import" title="Import & Export">
      <AdminPageViews>
        <SegmentedControl label="View" className="transfer-views" value={view} onValueChange={show} options={importExportViews.map((value) => ({ value, label: LABELS[value] }))} />
      </AdminPageViews>
      {panel('ai', <BulkImport onOpenChange={setAi} />)}
      {panel('import', <ImportView onOpenChange={setFile} onView={show} />)}
      {panel('export', <ExportView />)}
      {view === 'history' && <HistoryView />}
      <ConfirmDialog open={pending} onOpenChange={(next) => { if (!next) stay() }}
        title={running ? 'Leave while the import runs?' : 'Leave this review?'}
        description={running ? 'The import may still finish. The history shows whether it was saved.' : 'The file and every decision you made for it are dropped. Nothing has been imported.'}
        cancelLabel={running ? 'Stay here' : 'Keep reviewing'} confirmLabel="Leave" tone="destructive" onConfirm={leave} />
    </AdminWorkspaceLayout>
  )
}
