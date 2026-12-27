// @protected-copy
import React, { useState } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { GoogleIcon } from '@/components/icons/GoogleIcon'
import { ErrorDetailsBlock } from '@/components/ui/ErrorDetailsBlock'
import { redactSecretLike } from '../../../../../shared/crash-reporting/crash-report-redaction'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BotConnectorRowFrame } from '../BotConnectorRow'
import { ConnectorFacts } from '../BotConnectorManagement'
import type { BotConnectorTitle } from '../bot-connector-titles'
import { botErrorMessage } from '../bot-presentation'
import {
  startGoogleSetupInChat,
  stopGoogleSetup,
  useGoogleSetupRun
} from './setup-cards/google-setup-run-store'
import { googleSetupRunActive } from '../../../../../shared/google/google-setup-run'
import { botTarget } from '@/lib/bot-hosts'
import { googleAccountApp } from '../../../../../shared/google/google-account-app'
import { googleReadinessFixer, googleSignInChoices } from './google-account-readiness'
import { googleFixLabel, googleReadinessFace, googleServiceLabel } from './google-copy'
import { useBotHostLabel } from '../use-bot-host-label'
import { refreshGoogle, useGoogleHost } from './google-connect-client'
import { setBotGoogle } from './set-bot-google'
import { Button } from '@/components/ui/button'
import {
  botGoogleConnectState,
  botGoogleSettingUp
} from '../../../../../shared/google/google-bot-connect-state'
import type { GoogleAccountView } from '../../../../../shared/google/google-connect-types'
import { GoogleAccountsPopover } from './GoogleAccountsChoice'
import { GoogleSignInWaiting } from './GoogleSignInWaiting'
import { useGoogleSignIn, useGoogleSignInOpens } from './use-google-sign-in'
import { GoogleAddServiceDialog } from './GoogleAddServiceDialog'

/**
 * Settings › Bots › Connectors › Google, once Google is added to the bot (Add a connector). It lets
 * the bot use the owner's Google on this computer; Remove takes it off the bot.
 */
export function BotGoogleCard({
  bot,
  title,
  defaultOpen
}: {
  bot: Bot
  /** The row's title from the bot's connector list; see botConnectorTitles. */
  title?: BotConnectorTitle
  defaultOpen?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const view = useGoogleHost(botTarget(bot))
  const confirm = useConfirmationDialog()
  const host = useBotHostLabel(bot.hostId)
  const signIn = useGoogleSignIn(botTarget(bot), bot)
  const signInOpens = useGoogleSignInOpens(botTarget(bot))
  const setupRun = useGoogleSetupRun(bot)
  const [choosing, setChoosing] = useState(false)
  const [addingFor, setAddingFor] = useState<GoogleAccountView | null>(null)
  if (bot.google && (view.status === 'failed' || view.status === 'update-server')) {
    const retry = (): void => {
      void refreshGoogle(botTarget(bot))
    }
    return (
      <BotConnectorRowFrame
        icon={null}
        logo={<BotAppBrandLogo app={{ id: 'google', Icon: GoogleIcon }} />}
        name={title ?? t('bots.google.title', 'Google')}
        description={bot.googleAccounts?.join(', ')}
        status={{
          label:
            view.status === 'update-server'
              ? t('bots.google.updateServer', 'Update this server to connect Google.')
              : t('bots.google.readFailed', 'Could not read Google status.'),
          tone: 'attention'
        }}
        fix={{ label: t('bots.google.retryRead', 'Try again'), onClick: retry }}
        detail={{}}
      >
        {view.status === 'failed' && view.error ? (
          <ErrorDetailsBlock
            detailText={redactSecretLike(view.error)}
            surface="inner"
            maxHeightClassName="max-h-28"
          />
        ) : null}
      </BotConnectorRowFrame>
    )
  }
  if (view.status !== 'ready' || bot.google !== true) {
    return null
  }
  // The accounts on this computer the bot may use; a signed-out one stays chosen.
  const state = botGoogleConnectState(bot, view.google)
  const { accounts } = state
  const settingUp = botGoogleSettingUp(state, setupRun)
  const connected = accounts.length > 0
  const chooseExisting = !connected && view.google.accounts.length > 0
  const affected = accounts.find((account) =>
    account.services.some((service) => service.state !== 'ready')
  )
  const issue = affected?.services.find((service) => service.state !== 'ready')
  const face = issue && googleReadinessFace(issue)
  const app = affected && googleAccountApp(affected, view.google.client)
  const fixService =
    affected && issue && face?.fix && (face.fix !== 'copy-for-admin' || app?.clientId)
      ? {
          label: googleFixLabel(face.fix),
          opensRow: true,
          onClick: () =>
            googleReadinessFixer({
              target: botTarget(bot),
              account: affected,
              clientId: app?.clientId ?? null,
              projectId: app?.projectId ?? null,
              onAllowAgain: (choices) => void signIn.connect(choices, affected.email)
            })(issue)
        }
      : null
  const signedOut = accounts.find((account) => account.status !== 'connected')
  const reconnect = (account: GoogleAccountView): void =>
    void signIn.connect(googleSignInChoices(account), account.email)
  const ready = [
    ...new Set(
      accounts.flatMap((account) =>
        account.services
          .filter((entry) => entry.state === 'ready' && entry.service !== 'contacts')
          .map((entry) => googleServiceLabel(entry.service))
      )
    )
  ]
  // Added, but nobody is signed in on this computer: the bot sets Google up in its own chat.
  const setUp = (): void => {
    void startGoogleSetupInChat(
      bot,
      'settings',
      view.google.client ? { signInOnly: true } : undefined
    ).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
  const stop = (): void => {
    if (!setupRun) {
      return
    }
    void stopGoogleSetup(bot, setupRun.id).catch((error: unknown) =>
      toast.error(botErrorMessage(error))
    )
  }
  const remove = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('bots.google.bot.removeTitle', 'Remove Google from {{name}}?', {
        name: bot.name
      }),
      description: host
        ? t(
            'bots.google.bot.removeNoteOnHost',
            '{{name}} can no longer use your Gmail, Calendar and Drive. Google stays connected on {{host}}.',
            { name: bot.name, host }
          )
        : t(
            'bots.google.bot.removeNote',
            '{{name}} can no longer use your Gmail, Calendar and Drive. Google stays connected on this computer.',
            { name: bot.name }
          ),
      confirmLabel: t('bots.linear.connection.removeConfirm', 'Remove'),
      confirmVariant: 'destructive'
    })
    if (confirmed) {
      await setBotGoogle(bot, false).catch((error: unknown) => toast.error(botErrorMessage(error)))
    }
  }
  const accountsLabel = t('bots.connector.google.chosenAccounts', 'Accounts chosen for this bot')
  const removalNote = t(
    'bots.connector.google.removalScope',
    'Removing Google here clears this bot’s account choices. The accounts stay signed in on the host, and Context access is managed separately.'
  )
  const signInNotice =
    signIn.state.kind === 'waiting' ? (
      <GoogleSignInWaiting state={signIn.state} onCancel={signIn.cancel} />
    ) : signIn.state.kind === 'failed' ? (
      <p role="alert" className="text-sm text-destructive">
        {signIn.state.error}
      </p>
    ) : null
  return (
    <BotConnectorRowFrame
      icon={null}
      logo={<BotAppBrandLogo app={{ id: 'google', Icon: GoogleIcon }} />}
      name={title ?? 'Google'}
      defaultOpen={defaultOpen}
      description={
        connected ? (
          <>
            {accounts.map((account) => account.email).join(', ')}
            {ready.length ? (
              <span className="block @min-[480px]/settings-view:inline">
                <span className="hidden @min-[480px]/settings-view:inline"> · </span>
                {ready.join(' · ')}
              </span>
            ) : null}
          </>
        ) : host ? (
          t('bots.google.bot.signedOutOnHost', 'Not connected on {{host}}', { host })
        ) : (
          t('bots.google.bot.signedOut', 'Not connected on this computer')
        )
      }
      status={
        settingUp
          ? { label: t('bots.google.bot.settingUp', 'Setting up'), tone: 'neutral' }
          : signedOut
            ? { label: t('bots.google.row.signedOut', 'Signed out by Google'), tone: 'attention' }
            : face && issue
              ? { label: `${googleServiceLabel(issue.service)} · ${face.label}`, tone: 'attention' }
              : connected
                ? null
                : {
                    label: t('bots.contextAccess.status.disconnected', 'Disconnected'),
                    tone: 'neutral'
                  }
      }
      fix={
        settingUp
          ? null
          : chooseExisting
            ? {
                label: t('bots.google.bot.chooseAccounts', 'Choose accounts…'),
                opensRow: true,
                listOnly: true,
                onClick: () => setChoosing(true)
              }
            : !connected
              ? { label: t('bots.google.connect', 'Connect Google'), onClick: setUp }
              : signedOut
                ? {
                    label: t('bots.google.reconnect', 'Reconnect'),
                    onClick: () => reconnect(signedOut),
                    // The sign-in's waiting and Cancel show in the row's panel.
                    opensRow: true
                  }
                : fixService
      }
      actions={{
        ...(connected || chooseExisting
          ? {
              accounts: {
                label: t('bots.connector.google.manageAccounts', 'Manage accounts…'),
                // After the menu has closed, so its focus return can't close the popover.
                onClick: () => requestAnimationFrame(() => setChoosing(true))
              }
            }
          : {}),
        ...(googleSetupRunActive(setupRun)
          ? { stop: { label: t('bots.googleSetup.stop', 'Stop setup'), onClick: stop } }
          : {}),
        remove: {
          label: t('bots.google.bot.remove', 'Remove Google…'),
          onSelect: () => void remove()
        }
      }}
      menuPopover={{
        open: choosing,
        onOpenChange: setChoosing,
        content: choosing ? (
          <GoogleAccountsPopover
            bot={bot}
            onClose={() => setChoosing(false)}
            onRemove={() => void remove()}
          />
        ) : null
      }}
      detail={{
        connection: (
          <>
            <ConnectorFacts
              rows={[
                {
                  label: accountsLabel,
                  value: accounts.length
                    ? accounts.map((account) => (
                        <span key={account.email} className="block">
                          {account.email}
                          {account.status !== 'connected' && account !== signedOut ? (
                            <Button
                              variant="link"
                              size="inlineText"
                              className="ml-1"
                              onClick={() => reconnect(account)}
                            >
                              {t('bots.google.reconnect', 'Reconnect')}
                            </Button>
                          ) : null}
                        </span>
                      ))
                    : t('bots.connector.google.noAccounts', 'No accounts selected')
                }
              ]}
            />
            {signInNotice}
          </>
        ),
        access: (
          <>
            <ConnectorFacts
              rows={[
                {
                  label: t('bots.connector.google.services', 'Authorized Google services'),
                  value: ready.length
                    ? new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(ready)
                    : t('bots.google.bot.nothingYet', 'Nothing yet. Connect Google first.')
                },
                {
                  label: t('bots.contextAccess.heading', 'Context access'),
                  value: t(
                    'bots.connector.google.contextScope',
                    'Personal Gmail access follows the separate Context access policy in the connector list.'
                  )
                },
                {
                  label: t('bots.google.bot.who', 'Who can use it'),
                  value: t(
                    'bots.google.bot.whoNote',
                    'Anyone who can ask {{name}} can have it read and send your email, calendar and files.',
                    { name: bot.name }
                  )
                }
              ]}
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {t(
                'bots.connector.google.serviceScope',
                'Account selection controls which accounts this bot uses. Google sign-in controls the services available on each account, including the Files grant for Drive, Docs and Sheets.'
              )}
            </p>
            {signInOpens
              ? accounts
                  .filter((account) => account.status === 'connected')
                  .map((account) => (
                    <Button
                      key={account.email}
                      variant="outline"
                      size="xs"
                      className="h-auto min-h-6 max-w-full justify-self-start text-left whitespace-normal [overflow-wrap:anywhere]"
                      onClick={() => setAddingFor(account)}
                    >
                      {t('bots.connector.google.addServiceFor', 'Add a service for {{email}}…', {
                        email: account.email
                      })}
                    </Button>
                  ))
              : null}
          </>
        ),
        actions: <p className="text-xs leading-5 text-muted-foreground">{removalNote}</p>
      }}
    >
      {addingFor ? (
        <GoogleAddServiceDialog
          open
          onOpenChange={(next) => {
            if (!next) {
              setAddingFor(null)
            }
          }}
          have={googleSignInChoices(addingFor)}
          projectId={googleAccountApp(addingFor, view.google.client)?.projectId ?? undefined}
          account={addingFor.email}
          onSignIn={(choices) => {
            setAddingFor(null)
            void signIn.connect(choices, addingFor.email)
          }}
        />
      ) : null}
    </BotConnectorRowFrame>
  )
}
