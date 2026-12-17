import React, { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { botTarget } from '@/lib/bot-hosts'
import { toast } from 'sonner'
import { readBotGitHub } from '@/lib/bot-github-state'
import { addGitHubAccess, openGitHubInstall } from '@/lib/bot-github-install-record'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import type { BotConnectorId } from './AddConnectorDialog'
import { openGitHubInstallPage } from './github/github-install-page'
import { translate } from '@/i18n/i18n'
import { refreshGoogle, type GoogleHostView } from './google/google-connect-client'
import { startGoogleSetupInChat } from './google/setup-cards/google-setup-run-store'
import { botErrorMessage } from './bot-presentation'
import { handOffConnectorSetup } from './connector-setup-handoff'
import { useOwnedSlackSetup } from './slack/slack-setup-request'
import type { Bot } from '../../../../shared/bot-types'
import { googleBotConnectState } from '../../../../shared/google/google-bot-connect-state'

const BotLinearSetupDialog = lazy(() =>
  import('./linear/BotLinearSetupDialog').then((module) => ({
    default: module.BotLinearSetupDialog
  }))
)
const GoogleAccountsDialog = lazy(() =>
  import('./google/GoogleAccountsChoice').then((module) => ({
    default: module.GoogleAccountsDialog
  }))
)
export function googleSetupRoute(
  view: GoogleHostView
): 'retry' | 'accounts' | 'create' | 'sign-in' {
  if (view.status !== 'ready') {
    return 'retry'
  }
  const { client, accounts } = view.google
  const { host } = googleBotConnectState({ allowed: false, client, accounts })
  if (host === 'connected') {
    return 'accounts'
  }
  return host === 'no-app' ? 'create' : 'sign-in'
}

/** Each account connector's own setup, as Add connector opens it; `start` opens one. `workspace`:
 *  the org or workspace asked for, e.g. by a chat card. */
export function useConnectorSetup(bot: Bot): {
  start: (connector: BotConnectorId, options?: { workspace?: string }) => void
  dialogs: React.JSX.Element
} {
  const [setupOpen, setSetupOpen] = useState<BotConnectorId | 'google-accounts' | null>(null)
  const openSlackSetup = useOwnedSlackSetup(bot)
  const start = (connector: BotConnectorId, options: { workspace?: string } = {}): void => {
    const github = connector === 'github' ? readBotGitHub(bot.hostId) : null
    if (github && github.status !== 'ready') {
      return
    }
    if (handOffConnectorSetup(bot, connector)) {
      return
    }
    if (connector === 'google') {
      const retry = (): void => {
        void refreshGoogle(botTarget(bot))
          .then(async (view) => {
            const route = googleSetupRoute(view)
            if (route === 'retry') {
              toast.error(
                view.status === 'update-server'
                  ? translate('bots.google.updateServer', 'Update this server to connect Google.')
                  : view.status === 'failed'
                    ? view.error
                    : translate('bots.google.readFailed', 'Could not read Google status.'),
                {
                  action: { label: translate('bots.google.retryRead', 'Try again'), onClick: retry }
                }
              )
              return
            }
            if (route === 'accounts') {
              setSetupOpen('google-accounts')
              return
            }
            await startGoogleSetupInChat(
              bot,
              'add-connector',
              route === 'sign-in' ? { signInOnly: true } : undefined
            )
          })
          .catch((error: unknown) => toast.error(botErrorMessage(error)))
      }
      retry()
      return
    }
    // Another org: a GitHub sign-in reads what the login picked reaches, and GitHub's install page
    // opens only for an org it can't. A paired web client can't start a sign-in: the page alone.
    if (bot.github && github?.status === 'ready') {
      const installPage = () => void openGitHubInstallPage(bot, github.github.installUrl)
      if (isPairedWebClientWindow()) {
        installPage()
      } else {
        addGitHubAccess(bot, options.workspace, installPage)
      }
      return
    }
    // Its own always-mounted dialog: minimized to the pill, it outlives this bot's page.
    if (connector === 'github') {
      openGitHubInstall(bot)
      return
    }
    if (connector === 'slack') {
      openSlackSetup()
      return
    }
    setSetupOpen(connector)
  }
  const dialogs = (
    <Suspense fallback={null}>
      {setupOpen === 'linear' ? (
        <BotLinearSetupDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'linear' : null)}
        />
      ) : null}
      {setupOpen === 'google-accounts' ? (
        <GoogleAccountsDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'google-accounts' : null)}
        />
      ) : null}
    </Suspense>
  )
  return { start, dialogs }
}
