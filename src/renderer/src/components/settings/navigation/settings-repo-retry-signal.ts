// A stopped WSL distro's repo stays "checking"; re-ask soon, and whenever the window comes back.
export const UNREAD_HOOKS_RETRY_MS = 10_000

export function onceOnRetrySignal(retry: () => void): () => void {
  let fired = false
  const fire = (): void => {
    if (!fired && document.visibilityState !== 'hidden') {
      fired = true
      dispose()
      retry()
    }
  }
  const timer = setTimeout(fire, UNREAD_HOOKS_RETRY_MS)
  window.addEventListener('focus', fire)
  document.addEventListener('visibilitychange', fire)
  function dispose(): void {
    clearTimeout(timer)
    window.removeEventListener('focus', fire)
    document.removeEventListener('visibilitychange', fire)
  }
  return dispose
}
