// A node:test reporter that writes "<seconds>\t<file>" for every test file, so a CI run can show where the time went. The numbers
// refresh scripts/lib/test-weights.json (tests/README.md, "Test groups").
export default async function* fileSeconds(source) {
  const seconds = new Map()
  for await (const event of source) {
    if ((event.type === 'test:pass' || event.type === 'test:fail') && event.data.nesting === 0 && event.data.file) {
      seconds.set(event.data.file, (seconds.get(event.data.file) ?? 0) + event.data.details.duration_ms / 1000)
    }
  }
  yield [...seconds].map(([file, total]) => `${total.toFixed(1)}\t${file}`).join('\n') + '\n'
}
