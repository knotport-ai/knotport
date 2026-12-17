import { PreviewSchedule } from './use-live-schedule'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { KNOTPORT_COLUMNS } from '../board/task-board-fixture-knotport'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { Toaster } from '@/components/ui/sonner'
import { useAppStore } from '@/store'
import { installRouteSchedule } from '../board/task-board-route-fixture-data'
import { updateTaskBoardPreferences } from '../board/task-board-preferences'

function Workspace() {
  const layout = useAppChromeLayout()
  const floatingWorkspace = useFloatingWorkspacePanel()
  return (
    <div className="app-layout fixed inset-0">
      <ConfirmationDialogProvider>
        <LinkRoutingPreferenceDialogProvider>
          <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
        </LinkRoutingPreferenceDialogProvider>
      </ConfirmationDialogProvider>
      <Toaster closeButton />
    </div>
  )
}

// Full workspace chrome with the same synthetic provider reads as the board route.
export const workspace = defineFixture({
  setup() {
    installRouteSchedule({
      reposAtMs: 0,
      openAtMs: 0,
      doneAtMs: 0,
      cached: true,
      answerPrDetails: true
    })
    const preflight = { git: { installed: true }, gh: { installed: true, authenticated: true } }
    Reflect.set(window.api.preflight, 'check', async () => preflight)
    useAppStore.setState({ preflightStatus: preflight })
    useAppStore.setState(({ settings }) =>
      settings
        ? { settings: { ...settings, experimentalAppRail: true, showTasksButton: true } }
        : {}
    )
    const { source } = KNOTPORT_COLUMNS.todo[0].item
    if (source.provider === 'knotport' && source.kind === 'item') {
      const item = { ...source.item, lastActivityAt: Date.now() - 45 * 3600000 }
      stubBots([source.bot], undefined, {
        results: {
          'bots.items.owner.list': {
            items: [item],
            counts: { planned: 1 },
            seenEventId: item.lastEventId
          },
          'bots.items.owner.show': { item, events: [] }
        }
      })
    }
    useAppStore.setState(({ repos }) => ({
      repos: repos.map((repo) =>
        repo.id === 'route-relay'
          ? { ...repo, repoIcon: { type: 'lucide' as const, name: 'Globe' } }
          : repo
      )
    }))
    updateTaskBoardPreferences({ view: 'quadrant' })
  },
  render: () => (
    <PreviewSchedule value={true}>
      <Workspace />
    </PreviewSchedule>
  )
})
