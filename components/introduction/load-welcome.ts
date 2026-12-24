/** Shown once in an account's life, so its code comes only when this session is the one to show it. */
export const loadWelcome = () => import('@/components/introduction/WelcomeIntroduction').then((module) => module.WelcomeIntroduction)

/** On the last step of setting up, while the new member types: the code only a first Home needs, so that Home and the welcome do not wait for it. */
export function prepareFirstHome() {
  for (const code of [loadWelcome(), import('@/components/home/GettingStarted')]) code.catch(() => {}) // Home asks again
}
