// Splits a list of files into groups whose command line stays under a length Windows accepts (a process command line is limited
// to about 32,000 characters, and `npm run lint -- <files>` adds the shell and npm around them). Order is kept, nothing is dropped.
export function lintBatches(files, limit = 6000) {
  const batches = []
  let current = []
  let length = 0
  for (const file of files) {
    const cost = file.length + 3
    if (current.length && length + cost > limit) { batches.push(current); current = []; length = 0 }
    current.push(file)
    length += cost
  }
  if (current.length) batches.push(current)
  return batches
}
