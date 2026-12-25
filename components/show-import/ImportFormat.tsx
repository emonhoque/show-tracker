'use client'

import { useState } from 'react'
import { Check, ClipboardCopy, Download, FileArchive, FileJson } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCopy } from '@/lib/hooks/use-copy'
import { EXAMPLE_MANIFEST, IMPORT_LIMITS, IMPORT_SCHEMA_VERSION, importJsonSchema } from '@/lib/show-import/contract'
import { IMPORT_REFERENCE, aiImportInstructions } from '@/lib/show-import/instructions'
import { downloadFile } from '@/lib/download'
import { exampleZip } from '@/lib/show-import/client'

const downloadJson = (name: string, value: unknown, type: string) => downloadFile(new Blob([JSON.stringify(value, null, 2) + '\n'], { type }), name)

/** The import format: downloads, the AI instructions and the field reference. All generated from the one contract. */
export function ImportFormat() {
  const copy = useCopy()
  const [copied, setCopied] = useState(false)
  const [building, setBuilding] = useState(false)

  const copyInstructions = async () => {
    setCopied(await copy(aiImportInstructions(), 'Instructions'))
    setTimeout(() => setCopied(false), 4000)
  }

  const downloadExample = async () => {
    setBuilding(true)
    try {
      downloadFile(new Blob([(await exampleZip()) as BlobPart], { type: 'application/zip' }), 'show-import-example.zip')
    } finally {
      setBuilding(false)
    }
  }

  return (
    <section className="import-format" aria-labelledby="import-format-heading">
      <h2 id="import-format-heading" className="import-section-title">Import format (version {IMPORT_SCHEMA_VERSION})</h2>
      <p className="import-muted">
        A package is a ZIP with <code>shows.json</code> at its root and poster images in a <code>posters/</code> folder, or
        a <code>shows.json</code> file alone when there are no posters. Up to {IMPORT_LIMITS.shows} shows and{' '}
        {IMPORT_LIMITS.posterFiles} posters (JPEG, PNG or WebP) per package.
      </p>
      <div className="import-actions">
        <Button variant="outline" size="sm" onClick={copyInstructions}>
          {copied ? <Check aria-hidden="true" /> : <ClipboardCopy aria-hidden="true" />}
          {copied ? 'Instructions copied' : 'Copy AI import instructions'}
        </Button>
        <Button variant="outline" size="sm" loading={building} onClick={downloadExample}>
          <FileArchive aria-hidden="true" />Example package
        </Button>
        <Button variant="outline" size="sm" onClick={() => downloadJson('shows.json', EXAMPLE_MANIFEST, 'application/json')}>
          <FileJson aria-hidden="true" />Example shows.json
        </Button>
        <Button variant="outline" size="sm" onClick={() => downloadJson('show-import.schema.json', importJsonSchema(), 'application/schema+json')}>
          <Download aria-hidden="true" />JSON Schema
        </Button>
        <Button variant="outline" size="sm" asChild>
          <a href="/api/show-import/admin/venues" download="show-tracker-venues.json"><Download aria-hidden="true" />Venue directory (JSON)</a>
        </Button>
      </div>
      <details className="import-reference">
        <summary>Field reference</summary>
        <div className="import-table-wrap">
          <table className="import-table">
            <thead><tr><th scope="col">Field</th><th scope="col">Required</th><th scope="col">Meaning</th></tr></thead>
            <tbody>
              {IMPORT_REFERENCE.map((row) => (
                <tr key={row.field}><th scope="row"><code>{row.field}</code></th><td>{row.required}</td><td>{row.meaning}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
