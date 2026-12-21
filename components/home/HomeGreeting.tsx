/**
 * V2.1.6: a casual "Hey" over the member's first name. The time-of-day line ("Good evening") read as too formal for the app, and a
 * constant greeting needs no clock, so it renders the same on the server and in the browser with nothing to swap after hydration.
 */
export function HomeGreeting({ name }: { name: string | null }) {
  return (
    <h1 className="home-greeting">
      <span className="home-greeting-lead">{name ? 'Hey' : 'Welcome back'}</span>
      {name && <><span className="sr-only">, </span><span className="home-greeting-name">{name}</span></>}
    </h1>
  )
}
