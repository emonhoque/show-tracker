// A node:test reporter that writes "<seconds>\t<file>" for every test file, so a CI run can show where the time went. The numbers
// refresh scripts/lib/test-weights.json (tests/README.md, "Test groups"). A file with a failing test gets a third column, "fail";
// `node scripts/test.mjs` reads it to name the files to rerun.
export default async function* fileSeconds(source) {
  const seconds = new Map()
  const failed = new Set()
  for await (const event of source) {
    if ((event.type === 'test:pass' || event.type === 'test:fail') && event.data.nesting === 0 && event.data.file) {
      seconds.set(event.data.file, (seconds.get(event.data.file) ?? 0) + event.data.details.duration_ms / 1000)
      if (event.type === 'test:fail') failed.add(event.data.file)
    }
  }
  yield [...seconds].map(([file, total]) => `${total.toFixed(1)}\t${file}${failed.has(file) ? '\tfail' : ''}`).join('\n') + '\n'
}
