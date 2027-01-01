import { Suspense } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'

const LazyBotWorkersIntroCardBody = lazyWithRetry(
  () =>
    import('./BotWorkersIntroCardBody').then((module) => ({
      default: module.BotWorkersIntroCardBody
    })),
  { reloadKey: 'bot-workers-intro-card-body' }
)

/** Once, after a bot first handed work to a worker: what happened, and where to change it. */
export function BotWorkersIntroCard(): React.JSX.Element | null {
  const due = useAppStore((state) => state.settings?.botWorkersIntro === 'due')
  const inSettings = useAppStore((state) => state.activeView === 'settings')
  const botsEnabled = useBotsEnabled()
  // The computer the bots run on has a window of its own, which tells its owner.
  if (!due || !botsEnabled || inSettings || isPairedWebClientWindow()) {
    return null
  }
  const { updateSettings, openSettingsTarget, openSettingsPage } = useAppStore.getState()
  const told = (): void => void updateSettings({ botWorkersIntro: 'told' })
  return (
    <Suspense fallback={null}>
      <LazyBotWorkersIntroCardBody
        onDismiss={told}
        onOpenSettings={() => {
          told()
          openSettingsTarget({ pane: 'bots', repoId: null })
          openSettingsPage()
        }}
      />
    </Suspense>
  )
}
