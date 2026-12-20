// An app the bot signed in to through Composio, as a row of its connectors. Composio holds the
// sign-in and anyone who can ask the bot can use the app, so the row has no people of its own.
import React from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import type { Bot } from '../../../../../shared/bot-types'
import type { ComposioConnection } from '../../../../../shared/composio/composio-apps'
import {
  composioAppLine,
  composioAppName
} from '../../../../../shared/composio/composio-curated-apps'
import { BotToolLogo } from '../apps/BotToolAppRow'
import { BotConnectorRowFrame, type BotConnectorFix } from '../BotConnectorRow'
import { ConnectorFacts } from '../BotConnectorManagement'
import { botConnectorRowKey, openBotConnectorPage } from '../bot-connector-page'
import type { BotConnectorTitle } from '../bot-connector-titles'
import type { ComposioProblem } from '../bot-connector-entries'
import { botToolErrorMessage } from '../bot-tools-client'
import { ComposioAppLogo } from './ComposioAppLogo'
import { composioSlugLine } from '../../../../../shared/bots/bot-app-lines'
import {
  useComposioBot,
  checkComposioLimit,
  connectComposioApp,
  disconnectComposioApp,
  openBotToolsSettings,
  rereadComposioBot
} from './composio-client'

/** A Composio problem's line and its one fix: a new key in Tools, or reading the sign-ins again. */
export type ComposioProviderProblem = Exclude<ComposioProblem, null> | 'limit'

function useComposioProblemFace(
  bot: Bot,
  problem: ComposioProviderProblem
): { status: string; fix: BotConnectorFix } {
  const t = useTranslate()
  const limit = useComposioBot(bot).status?.limit
  if (problem === 'limit') {
    return {
      status:
        limit?.retryAt === null
          ? t('bots.composio.planLimit', 'Composio’s plan limit reached')
          : t('bots.composio.rateLimit', 'Composio is limiting calls for now'),
      fix: {
        label: t('bots.composio.checkLimit', 'Check again'),
        onClick: () => void checkComposioLimit(bot)
      }
    }
  }
  return problem === 'key'
    ? {
        status: t('bots.composio.keyRejected', 'Key not accepted'),
        fix: {
          label: t('bots.composio.fixKey', 'Fix key'),
          onClick: () => openBotToolsSettings(bot.id)
        }
      }
    : {
        status: t('bots.composio.signInsUnreadShort', 'Couldn’t read sign-ins'),
        fix: {
          label: t('bots.composio.checkAgain', 'Check again'),
          onClick: () => rereadComposioBot(bot)
        }
      }
}

/** Composio is in trouble before any of the bot's sign-ins were read: one row to fix it. */
export function BotComposioProblemRow({
  bot,
  problem,
  title,
  affected
}: {
  bot: Bot
  problem: ComposioProviderProblem
  /** The row's title from the bot's connector list; see botConnectorTitles. */
  title?: BotConnectorTitle
  affected?: readonly { label: string; rowKey: string }[]
}): React.JSX.Element {
  const t = useTranslate()
  const face = useComposioProblemFace(bot, problem)
  return (
    <BotConnectorRowFrame
      icon={null}
      logo={<BotToolLogo name="composio" />}
      name={title ?? t('bots.composio.toolName', 'Composio apps')}
      description={null}
      status={{ label: face.status, tone: 'attention' }}
      fix={face.fix}
      detail={{
        connection:
          problem === 'limit' ? (
            face.status
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              {problem === 'key'
                ? t(
                    'bots.composio.keyRejectedRow',
                    'All of {{bot}}’s Composio apps are paused until the key is replaced. Your connections are kept at Composio.',
                    { bot: bot.name }
                  )
                : t(
                    'bots.composio.signInsUnreadNote',
                    'Knotport couldn’t ask Composio which apps {{bot}} uses.',
                    {
                      bot: bot.name
                    }
                  )}
            </p>
          ),
        access: affected?.length ? (
          <>
            <h4 className="text-xs font-medium">
              {t('bots.connector.composio.affectedApps', 'Affected apps')}
            </h4>
            <ul className="grid justify-items-start">
              {affected.map(({ label, rowKey }) => (
                <li key={rowKey}>
                  <Button variant="link" size="xs" onClick={() => openBotConnectorPage(rowKey)}>
                    {label}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : undefined
      }}
    >
      {null}
    </BotConnectorRowFrame>
  )
}

export function BotComposioAppRow({
  bot,
  connection,
  problem,
  title,
  defaultOpen
}: {
  bot: Bot
  connection: ComposioConnection
  /** A provider-level issue shown once in the connector list. */
  problem: ComposioProviderProblem | null
  /** The row's title from the bot's connector list; see botConnectorTitles. */
  title?: BotConnectorTitle
  defaultOpen?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const name = composioAppName(connection.app, connection.name)
  const uses = composioSlugLine(connection.app, composioAppLine(connection.app, []), t)
  const working = connection.status === 'active'
  const run = (action: () => Promise<unknown>): void =>
    void action().catch((error: unknown) => toast.error(botToolErrorMessage(error)))
  const signIn = (): void => run(() => connectComposioApp(bot, connection.app))
  const disconnect = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('bots.composio.disconnectTitle', 'Disconnect {{app}}?', { app: name }),
      description: t(
        'bots.connector.composio.disconnectScope',
        'Disconnecting revokes {{bot}}’s {{app}} sign-in at Composio. Sign-ins for other bots stay connected.',
        { bot: bot.name, app: name }
      ),
      confirmLabel: t('bots.composio.disconnect', 'Disconnect'),
      confirmVariant: 'destructive'
    })
    if (confirmed) {
      run(() => disconnectComposioApp(bot, connection.id))
    }
  }
  const via = t('bots.composio.viaComposio', 'via Composio')
  return (
    <BotConnectorRowFrame
      icon={null}
      logo={<ComposioAppLogo slug={connection.app} size="lg" />}
      name={title ?? name}
      defaultOpen={defaultOpen}
      description={
        working
          ? connection.label
            ? `${connection.label} · ${via}`
            : via
          : t('bots.composio.signedOut', 'Signed out · {{via}}', { via })
      }
      status={null}
      fix={
        problem || working ? null : { label: t('bots.composio.signIn', 'Sign in'), onClick: signIn }
      }
      actions={{
        link:
          working && !problem
            ? { label: t('bots.composio.signInAgainMenu', 'Sign in again'), onClick: signIn }
            : null,
        remove: {
          label: t('bots.composio.disconnectNamed', 'Disconnect {{app}}', { app: name }),
          onSelect: () => void disconnect()
        }
      }}
      detail={{
        status: problem
          ? {
              tone: 'warning',
              label: t('bots.connector.composio.providerIssue', 'Provider needs attention')
            }
          : working
            ? null
            : {
                tone: 'attention',
                label: t('bots.contextAccess.status.disconnected', 'Disconnected')
              },
        connection: (
          <>
            <ConnectorFacts
              rows={[
                ...(connection.label
                  ? [{ label: t('bots.google.bot.account', 'Account'), value: connection.label }]
                  : []),
                {
                  label: t('bots.composio.signInLabel', 'Sign-in'),
                  value: t('bots.composio.signInHeld', 'Held by Composio')
                }
              ]}
            />
            {problem ? (
              <Button
                variant="link"
                size="xs"
                className="justify-self-start"
                onClick={() => openBotConnectorPage(botConnectorRowKey(bot, 'composio'))}
              >
                {t('bots.composio.toolName', 'Composio apps')}
              </Button>
            ) : null}
          </>
        ),
        access: (
          <ConnectorFacts
            rows={[
              ...(uses ? [{ label: t('bots.composio.uses', 'Uses'), value: uses }] : []),
              {
                label: t('bots.composio.people', 'People'),
                value: t('bots.composio.peopleNote', 'Anyone who can ask {{bot}} can use it', {
                  bot: bot.name
                })
              }
            ]}
          />
        ),
        actions: (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.connector.composio.disconnectScope',
              'Disconnecting revokes {{bot}}’s {{app}} sign-in at Composio. Sign-ins for other bots stay connected.',
              { bot: bot.name, app: name }
            )}
          </p>
        )
      }}
    >
      {null}
    </BotConnectorRowFrame>
  )
}
