import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { Toaster } from '@/components/ui/sonner'

export function ChatWorkspaceFixture() {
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
