/**
 * The network an address belongs to, for a limit on what one place may ask for. A line at home often has 65,536 IPv6 networks of its own, so the first
 * three groups count, written in full; of IPv4 the whole address. What is no address counts as one place.
 */
export function networkOf(address: string): string {
  const text = address.trim().toLowerCase()
  if (!text.includes(':')) return text
  if (text.includes('.')) return text.slice(text.lastIndexOf(':') + 1) // IPv4 written as IPv6
  const [head, tail] = text.split('::').map((part) => part.split(':').filter(Boolean))
  const groups = tail ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head
  return groups.slice(0, 3).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}
