/** The permanent destinations of the PWA's navigation bar, in its order (components/AppNavigation.tsx). */
export const destinations = [
  { route: 'index', href: '/', label: 'Home' },
  { route: 'shows', href: '/shows', label: 'Shows' },
  { route: 'music', href: '/music', label: 'Music' },
  { route: 'profile', href: '/profile', label: 'Profile' },
] as const
