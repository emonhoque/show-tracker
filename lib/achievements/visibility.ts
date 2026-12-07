// What may be shown (MAINT-12 Group H). Enforced on the server as well (award_badges, member_badges in MIG-040): this
// module keeps every application surface consistent with it and is never the only line of defence.
import { FINANCIAL_KEYS, RETIRED_KEYS, keyStatus } from '@/lib/achievements/catalogue'

export { FINANCIAL_KEYS, RETIRED_KEYS }

/** A registry key that may appear on any surface: active, or a superseded version shown under its concept. */
export const isRegistryVisible = (key: string) => {
  const status = keyStatus(key)
  return (status === 'active' || status === 'superseded') && !FINANCIAL_KEYS.has(key)
}

/** Retired, financial and unknown keys: never shown, counted, celebrated or projected. */
export const isPrivateKey = (key: string) => {
  const status = keyStatus(key)
  return status === 'retired' || status === 'unknown' || FINANCIAL_KEYS.has(key)
}
