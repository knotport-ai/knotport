import React, { useEffect, useState } from 'react'
import { ExternalLink, Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneGitBranch } from '@/components/icons/duotone-icons'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { refreshBotGitHub, useBotGitHub, useGitHubAwait } from '@/lib/bot-github-state'
import {
  addGitHubAccount,
  closeGitHubInstall,
  followGitHubInstall,
  type GitHubInstallRecord,
  gitHubSetupOwner,
  markGitHubTurnedOn,
  minimizeGitHubInstall
} from '@/lib/bot-github-install-record'
import { readBots, updateBot } from '@/lib/bot-catalog'
import { botGitHubCalls } from '@/lib/bot-connector-host-calls'
import { cancelConnectorConnect, useResumeAfterConnect } from '@/lib/connector-connect-state'
import { BotHostSignInButton } from '../BotHostSignInButton'
import { useBotHostLabel } from '../use-bot-host-label'
import type { Bot } from '../../../../../shared/bot-types'
import {
  type ConnectorGitHubInstallation,
  gitHubLinkedAccounts
} from '../../../../../shared/connector-bot-github-contract'
import { signedOutHere } from '../bot-host-copy'
import { BOT_SLACK_DESKTOP_ERRORS } from '../../../../../shared/connector-bot-slack-contract'
import { botErrorMessage } from '../bot-presentation'

import {
  KnotportCloudSignInDialogBody,
  KnotportCloudSignInGate,
  knotportCloudSignInReason
} from '../knotport-cloud-sign-in'
import { ConnectWaiting, ConnectorSetupHeader, connectorSetupFor } from '../connector-connect-parts'
import { useConfirmConnectorSignOut } from '../connector-sign-out-confirm'
import { botGitHubErrorMessage, gitHubPushesAs } from './bot-github-copy'
import { GitHubTryItPreview } from './GitHubTryItPreview'

import { GitHubSetupCorner, GitHubSignedInLine } from './github-setup-header'
import { botGitHubSetupStep } from './github-setup-step'
import {
  GitHubFinishInBrowser,
  GitHubInstalledRepositories,
  useGitHubInstallTrip
} from './github-install-trip'
import { LinkedPeople } from './BotGitHubLinkedPeople'

const GITHUB = { id: 'github', Icon: GitHubIcon } as const

function BotGitHubSetupFlow({
  bot,
  record,
  title,
  onClose
}: {
  bot: Bot
  record: GitHubInstallRecord
  /** The dialog's title while setting up; done says the bot is on GitHub. */
  title: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const view = useBotGitHub(bot.hostId)
  // The sign-in this setup starts was for turning the bot on: once it links where Knotport is installed,
  // the bot turns on with no second click. A link from any other surface or setup doesn't count.
  const signIn = useResumeAfterConnect(bot.hostId, 'github', {
    owner: gitHubSetupOwner(record.bot),
    onStepAside: minimizeGitHubInstall,
    onLinked: () => {
      if (step.kind === 'turn-on' && bot.github === null) {
        void turnOn()
      }
    }
  })
  const connect = signIn.connect
  const githubAwait = useGitHubAwait(bot.hostId)
  const awaiting = githubAwait === 'checking'
  const [saving, setSaving] = useState(false)
  // A bot already on GitHub is done, unless a fresh sign-in needs its identity shown first.
  const on = record.turnedOn || (bot.github !== null && connect.status === 'idle')
  const step = botGitHubSetupStep(view, connect, on)
  const hostName = useBotHostLabel(bot.hostId)
  const confirmSignOut = useConfirmConnectorSignOut()
  const trip = useGitHubInstallTrip(record)

  // An organization owner approves whenever they get to it, so follow the state while this step shows.
  const installing = step.kind === 'install'
  useEffect(() => {
    if (installing) {
      followGitHubInstall()
    }
  }, [installing])

  const turnOn = async (): Promise<void> => {
    setSaving(true)
    try {
      await updateBot(bot, { github: {} })
      markGitHubTurnedOn()
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const cancelButton = (
    <Button variant="outline" onClick={onClose}>
      {t('bots.github.setup.cancel', 'Cancel')}
    </Button>
  )
  const intlLocale = useIntlLocale()
  const logins = view.status === 'ready' ? gitHubLinkedAccounts(view.github) : []
  // Only the login shown, on a cloud that links several; an older one unlinks its one link.
  const userId = view.status === 'ready' && view.github.accounts ? logins[0]?.userId : undefined
  const signedIn = (login: string): React.JSX.Element => (
    <GitHubSignedInLine
      who={
        logins.length > 1
          ? new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(
              logins.map((entry) => `@${entry.login}`)
            )
          : `@${login}`
      }
      // Several linked logins are each the owner, so none is "not you".
      onNotYou={
        logins.length > 1
          ? null
          : () =>
              void (async () => {
                const hostBots = readBots().filter((entry) => entry.hostId === bot.hostId)
                if (await confirmSignOut(hostBots, { source: 'github', login })) {
                  await signIn.anotherAccount(
                    () => botGitHubCalls(bot.hostId).unlink({ userId }),
                    bot
                  )
                }
              })()
      }
    />
  )
  // GitHub's install page picks the account or organization and its repositories; the list follows.
  const installed = (step: {
    kind: 'turn-on' | 'done'
    installations: ConnectorGitHubInstallation[]
    installUrl: string
  }): React.JSX.Element => (
    <GitHubInstalledRepositories
      installations={step.installations}
      installUrl={step.installUrl}
      trip={trip}
      compact={step.kind === 'done'}
    />
  )

  // This computer's sign-in lapsed while open: the same ask, then setup again. A server's failed
  // step signs in that server instead.
  if (step.kind === 'failed' && signedOutHere(step, hostName)) {
    return (
      <KnotportCloudSignInDialogBody
        title={title}
        reason={knotportCloudSignInReason('github')}
        onCancel={onClose}
        onSignedIn={() => refreshBotGitHub(bot.hostId)}
        // A trip to GitHub still followed keeps its Minimize; otherwise Cancel is the way out.
        corner={record.waiting ? <GitHubSetupCorner minimize onEnd={onClose} /> : undefined}
      />
    )
  }
  const signedInStep = step.kind === 'install' || step.kind === 'turn-on' || step.kind === 'done'
  const header = (
    <ConnectorSetupHeader
      connector={GITHUB}
      title={
        step.kind === 'done'
          ? t('bots.github.setup.isOn', '{{name}} is on GitHub', { name: bot.name })
          : signedInStep
            ? title
            : t('bots.github.setup.connectTitle', 'Connect GitHub')
      }
      intro={connectorSetupFor(bot, hostName)}
      line={signedInStep ? signedIn(step.login) : undefined}
      done={step.kind === 'done'}
      bare
      corner={
        <GitHubSetupCorner
          minimize={
            step.kind === 'connect' ||
            step.kind === 'waiting' ||
            step.kind === 'install' ||
            // Still following a trip to GitHub (Knotport's browser or the system one): × must not drop it.
            record.waiting ||
            awaiting
          }
          onEnd={onClose}
        />
      }
    />
  )
  const body = ((): React.JSX.Element => {
    switch (step.kind) {
      case 'checking':
        return (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('bots.github.setup.checking', 'Checking GitHub…')}
          </p>
        )
      case 'failed':
        return (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {botGitHubErrorMessage(step.code, hostName)}
            </p>
            <DialogFooter>
              {step.code === 'github_off' ? (
                <Button variant="outline" onClick={onClose}>
                  {t('bots.github.setup.close', 'Close')}
                </Button>
              ) : (
                cancelButton
              )}
              {step.code === BOT_SLACK_DESKTOP_ERRORS.signedOut ? (
                <BotHostSignInButton bot={bot} onClose={onClose} />
              ) : step.code === 'github_off' ? null : (
                <Button onClick={() => void refreshBotGitHub(bot.hostId)}>
                  {t('bots.github.setup.retry', 'Try again')}
                </Button>
              )}
            </DialogFooter>
          </div>
        )
      case 'connect':
        // Progressive disclosure: only what connecting needs; how to ask waits for Done.
        return (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm">
                {t(
                  'bots.github.connect.pickRepositories',
                  'Sign in and choose which repositories {{name}} can work in.',
                  { name: bot.name }
                )}
              </p>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="size-3.5 shrink-0" />
                {t(
                  'bots.github.connect.readsOnly',
                  'Knotport only reads your GitHub username and id.'
                )}
              </p>
            </div>
            {step.error ? (
              <p role="alert" className="text-sm text-destructive">
                {botGitHubErrorMessage(step.error, hostName)}
              </p>
            ) : null}
            <DialogFooter>
              {cancelButton}
              <Button onClick={() => void signIn.start({ bot })}>
                {t('bots.github.connect.button', 'Connect GitHub')}
                <ExternalLink />
              </Button>
            </DialogFooter>
          </div>
        )
      case 'waiting':
        return (
          <ConnectWaiting
            label={t('bots.github.connect.waiting', 'Finish signing in to GitHub in your browser…')}
            onCancel={() => cancelConnectorConnect(bot.hostId, 'github')}
          />
        )
      case 'install':
        return (
          <div className="space-y-2">
            {trip.inSystemBrowser ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  {step.requested
                    ? t(
                        'bots.github.connect.requested',
                        'An owner of the organization has been asked to approve the Knotport app.'
                      )
                    : t(
                        'bots.github.connect.notInstalled',
                        'The Knotport app is not on any of your repositories yet.'
                      )}
                </p>
                <GitHubFinishInBrowser trip={trip} url={step.installUrl} />
                <DialogFooter>
                  {cancelButton}
                  <Button
                    variant={step.requested ? 'outline' : 'default'}
                    onClick={() => trip.open(step.installUrl, [])}
                  >
                    {t('bots.github.setup.installApp', 'Install app')}
                    <ExternalLink />
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <EmptyState
                size="page"
                kind="first-use"
                picture={<DuotoneGitBranch size={44} />}
                title={t('emptyState.github.noRepositories', 'No repositories yet')}
                description={
                  step.requested
                    ? t(
                        'bots.github.connect.requested',
                        'An owner of the organization has been asked to approve the Knotport app.'
                      )
                    : t(
                        'emptyState.github.installDescription',
                        'Install the Knotport app on GitHub to pick repositories.'
                      )
                }
                primaryAction={{
                  label: t('bots.github.setup.installApp', 'Install app'),
                  icon: <ExternalLink className="size-3.5" aria-hidden />,
                  onClick: () => trip.open(step.installUrl, [])
                }}
                secondaryAction={{
                  label: t('emptyState.retry', 'Try again'),
                  retry: true,
                  busy: awaiting,
                  onClick: () => void refreshBotGitHub(bot.hostId)
                }}
                surfaceVar="var(--dialog-surface)"
                className="px-2 py-4"
              />
            )}
          </div>
        )
      case 'turn-on':
        return (
          <div className="space-y-4">
            {installed(step)}
            <section>
              <LinkedPeople bot={bot} />
            </section>
            <DialogFooter>
              {cancelButton}
              <Button disabled={saving} onClick={() => void turnOn()}>
                {t('bots.github.setup.add', 'Add')}
              </Button>
            </DialogFooter>
          </div>
        )
      case 'done':
        // Who can ask is edited later in the GitHub connector's settings (BotGitHubCard), not here.
        return (
          <div className="space-y-4">
            <div className="space-y-2">
              <GitHubTryItPreview bot={bot} login={step.login} userId={step.userId} />
              <p className="text-xs text-muted-foreground">{gitHubPushesAs(bot, hostName)}</p>
            </div>
            {installed(step)}
            {step.error ? (
              <p role="alert" className="text-sm text-destructive">
                {botGitHubErrorMessage(step.error, hostName)}
              </p>
            ) : null}
            <DialogFooter>
              {step.error ? (
                <Button variant="outline" onClick={() => addGitHubAccount(bot)}>
                  {t('bots.github.setup.retry', 'Try again')}
                </Button>
              ) : null}
              <Button onClick={onClose}>{t('bots.github.setup.finish', 'Done')}</Button>
            </DialogFooter>
          </div>
        )
    }
  })()
  return (
    <>
      {header}
      {body}
    </>
  )
}

/** "Add connector → GitHub": one browser trip signs in and installs the Knotport app, then the bot is turned on.
 *  Rendered from the saved record: minimizing closes it, overlay and all, and Expand builds it again. */
export function BotGitHubSetupDialog({
  bot,
  record
}: {
  bot: Bot
  record: GitHubInstallRecord
}): React.JSX.Element {
  const t = useTranslate()
  const open = record.surface === 'dialog'
  const title = record.wasOn
    ? t('bots.github.setup.titleOn', '{{name}} in GitHub', { name: bot.name })
    : t('bots.github.setup.addTitle', 'Add {{name}}', { name: bot.name })
  return (
    // Escape and a click outside minimize to the pill; Cancel, Done, the pill's ✕ and the corner × end setup.
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : minimizeGitHubInstall())}>
      {/* It ends on who signed in and who gets access: a trust decision. */}
      <DialogContent
        steadyTop
        surface="security"
        size="form"
        showCloseButton={false}
        className="sm:max-w-[440px]"
        // Focus lands on the dialog, not a button, so a mouse-opened dialog shows no focus ring.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
      >
        {open ? (
          <div className="flex min-w-0 flex-col gap-4">
            <KnotportCloudSignInGate
              hostId={bot.hostId}
              title={title}
              reason={knotportCloudSignInReason('github')}
              onCancel={closeGitHubInstall}
              resume={() => refreshBotGitHub(bot.hostId)}
              corner={
                record.waiting ? (
                  <GitHubSetupCorner minimize onEnd={closeGitHubInstall} />
                ) : undefined
              }
            >
              <BotGitHubSetupFlow
                bot={bot}
                record={record}
                title={title}
                onClose={closeGitHubInstall}
              />
            </KnotportCloudSignInGate>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
