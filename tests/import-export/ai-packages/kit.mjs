// Writes what an AI gets in a trial: the application's present instructions, schema and example with the invented venues of this folder, and the
// four texts. Never the kit downloaded from the application, which holds the real venues.
//
//   node tests/import-export/ai-packages/kit.mjs <empty folder>
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import '../../helpers/app/load-app-typescript.mjs'
import { CASES } from './grade.mjs'

const { EXAMPLE_MANIFEST, importJsonSchema } = await import('../../../lib/show-import/contract.ts')
const { KIT_FILES, aiImportInstructions } = await import('../../../lib/show-import/instructions.ts')
const folder = process.argv[2]
if (!folder) { console.error('Usage: node kit.mjs <empty folder>'); process.exit(2) }
mkdirSync(path.join(folder, KIT_FILES.example), { recursive: true })
if (readdirSync(folder).length > 1) { console.error('Choose an empty folder.'); process.exit(2) }
writeFileSync(path.join(folder, KIT_FILES.prompt), aiImportInstructions())
writeFileSync(path.join(folder, KIT_FILES.schema), JSON.stringify(importJsonSchema(), null, 2))
writeFileSync(path.join(folder, KIT_FILES.example, 'shows.json'), JSON.stringify(EXAMPLE_MANIFEST, null, 2))
const here = fileURLToPath(new URL('.', import.meta.url))
for (const file of ['venues.json', ...CASES.map((name) => `${name}.md`)]) cpSync(path.join(here, file), path.join(folder, file))
console.log(`Written to ${folder}`)
