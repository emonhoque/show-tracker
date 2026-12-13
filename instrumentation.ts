// Runs once when a server instance starts. Demo Mode (TD-01b) only: refuse every outbound request from the server
// (lib/demo/network-guard.ts). Ordinary deployments do nothing here.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { isDemoMode } = await import('./lib/supabase/project-guard')
  if (!isDemoMode()) return
  const { installDemoNetworkGuard } = await import('./lib/demo/network-guard')
  installDemoNetworkGuard()
}
