import './value-change.css'

/**
 * What stands there now and what would. Both are named and stand under each other, so they are told apart without color, on a phone too.
 * Without a present value there is only the new one.
 */
export function ValueChange({ from, to }: { from?: string | null; to: string }) {
  if (!from) return <span className="transfer-new wrap-anywhere">{to}</span>
  return (
    <span className="transfer-change">
      <span className="transfer-side">Before</span>{' '}
      <span className="transfer-old wrap-anywhere">{from}</span>{' '}
      <span className="transfer-side">After</span>{' '}
      <span className="transfer-new wrap-anywhere">{to}</span>
    </span>
  )
}
