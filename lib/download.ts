// Hands a finished file to the browser as a download.

/** Long enough for the browser to have taken the file: revoking its address at once can cancel the download. */
const KEEP_MS = 30_000

export function downloadFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS)
}
