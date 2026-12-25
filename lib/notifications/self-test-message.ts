/** What "Send a test" says about what actually happened (DR-492). Client-safe: counts only, never a device address. */
export function selfTestMessage(result: { devices?: number; delivered?: number; removed?: number; failed?: number }): { text: string; tone: 'success' | 'error' } {
  const { devices = 0, delivered = 0, removed = 0, failed = 0 } = result
  const of = (count: number) => `${count} ${count === 1 ? 'device' : 'devices'}`
  const dropped = removed ? ` ${of(removed)} no longer accepted notifications and ${removed === 1 ? 'was' : 'were'} removed.` : ''
  if (delivered && delivered === devices) return { text: delivered === 1 ? 'A test notification is on its way to your device.' : `A test notification is on its way to your ${of(delivered)}.`, tone: 'success' }
  if (delivered) return { text: `The test is on its way to ${delivered} of ${of(devices)}.${dropped}${failed ? ` ${of(failed)} could not be reached.` : ''}`, tone: failed ? 'error' : 'success' }
  if (removed && !failed) return { text: `The test reached no device.${dropped} Turn notifications on again on the device you want to hear from.`, tone: 'error' }
  return { text: `The test could not be delivered. Try again in a few minutes.${dropped}`, tone: 'error' }
}
