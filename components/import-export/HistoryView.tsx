'use client'

import { useCallback, useState } from 'react'
import { Download, History, PackageOpen, Upload } from 'lucide-react'
import { AdminRecordsLoading } from '@/components/AdminWorkspace'
import Link from '@/components/PressLink'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import { EmptyState, ErrorState } from '@/components/ui/state-panel'
import { formatAdminTimestamp } from '@/lib/admin-time'
import { loadHistory, type Transfer } from '@/lib/data-transfer/client'
import { transferSummary } from '@/lib/data-transfer/history'
import { useLoad } from '@/lib/hooks/use-load'
import { settingsHref } from '@/lib/settings-sections'

const ICONS = { import: Upload, export: Download, package: PackageOpen }

export function HistoryView() {
  const { load, reload, setData } = useLoad(useCallback((signal: AbortSignal) => loadHistory(undefined, signal), []))
  const [older, setOlder] = useState<'' | 'loading' | 'failed'>('')
  if (load.phase === 'error') return <ErrorState title="The history could not be read" description="Check your connection and try again." onRetry={reload} />
  if (load.phase === 'loading') return <AdminRecordsLoading label="Loading the history" />
  const { transfers, more } = load.data
  if (transfers.length === 0) return <EmptyState icon={History} title="No imports or exports yet" />
  const loadOlder = async () => {
    setOlder('loading')
    try {
      const page = await loadHistory(transfers.at(-1))
      setData((current) => ({ transfers: [...current.transfers, ...page.transfers], more: page.more }))
      setOlder('')
    } catch { setOlder('failed') }
  }
  return (
    <div className="transfer-history">
      <div className="transfer-entries">{transfers.map((transfer) => <Entry key={transfer.id} transfer={transfer} />)}</div>
      {older === 'failed' && <Alert tone="danger">Older entries could not be loaded.</Alert>}
      {more && <Button variant="outline" className="justify-self-center" loading={older === 'loading'} onClick={loadOlder}>Load older entries</Button>}
    </div>
  )
}

function Entry({ transfer }: { transfer: Transfer }) {
  const Icon = ICONS[transfer.direction]
  const { title, details } = transferSummary(transfer)
  return (
    <Disclosure icon={<Icon />} title={title} summary={[formatAdminTimestamp(transfer.at), transfer.by, transfer.file_name].filter(Boolean).join(' · ')}>
      <div className="transfer-entry">
        {details.map((line) => <p key={line}>{line}</p>)}
        {transfer.direction !== 'export' && <Button variant="outline" size="sm" asChild><Link href={`${settingsHref('audit-log')}?import=${transfer.id}`}>Open the changes in the audit log</Link></Button>}
      </div>
    </Disclosure>
  )
}
