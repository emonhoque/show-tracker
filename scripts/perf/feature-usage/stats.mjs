// Small statistics for the benchmark: medians with their spread, and a difference only where the runs carry it.
export const quantile = (values, q) => { const s = [...values].sort((a, b) => a - b); if (!s.length) return null; const at = (s.length - 1) * q, low = Math.floor(at); return s[low] + (s[Math.min(low + 1, s.length - 1)] - s[low]) * (at - low) }
export const median = (values) => quantile(values, 0.5)
export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length
export const spread = (values) => ({ median: median(values), p25: quantile(values, 0.25), p75: quantile(values, 0.75), p95: quantile(values, 0.95), runs: values.length })
/** Always the same numbers for the same seed, so that a report can be made again from the same results. */
export const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
/** The median of paired changes in percent, with a 95 percent interval from 2,000 redrawn samples. */
export function change(base, other, seed = 7) {
  const ratios = base.map((value, index) => (other[index] / value - 1) * 100), next = random(seed)
  const redrawn = Array.from({ length: 2000 }, () => median(ratios.map(() => ratios[Math.floor(next() * ratios.length)])))
  return { percent: median(ratios), low: quantile(redrawn, 0.025), high: quantile(redrawn, 0.975) }
}
