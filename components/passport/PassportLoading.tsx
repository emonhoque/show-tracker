import './booklet.css'

/** The closed booklet's place, held while its stamps are read and its lettering loads, so nothing moves when it arrives. */
export function BookletShape() {
  return <div className="pb-shape" aria-hidden="true" />
}

export function PassportLoading() {
  return (
    <div className="pb" role="status">
      <span className="sr-only">Loading your Passport</span>
      <div className="pb-top" aria-hidden="true" />
      <div className="pb-table"><BookletShape /></div>
    </div>
  )
}
