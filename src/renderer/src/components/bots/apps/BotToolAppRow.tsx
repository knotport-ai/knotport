// An app the bot has as a tool, as a row of its connectors. Knotport holds the sign-in of an app added
// now, whichever agent the bot runs; an older one's is held by the bot's agent's CLI.
import React, { useState } from 'react'
import { Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botAgentLabel } from '../bot-presentation'
import { botToolTitle, isBotUrlTool } from '../../../../../shared/bots/bot-tool-labels'
import { botToolErrorMessage, removeBotTool } from '../bot-tools-client'
import { useBotToolSignInAction } from '../bot-tool-sign-in-action'
import { retryBotToolCheck } from '../bot-tools-revision'
import { BotConnectorRowFrame, type BotConnectorFix } from '../BotConnectorRow'
import { ConnectorFacts } from '../BotConnectorManagement'
import { AddBotToolDialog } from '../AddBotToolDialog'
import { useBotComputerLabel } from '../use-bot-host-label'
import type { BotConnectorTitle } from '../bot-connector-titles'
import { BotToolFinishSignIn } from '../BotToolFinishSignIn'
import { BotToolKeyEntry, useBotToolKeyFix } from '../BotToolKeyEntry'
import { BotAppBrandLogo } from './BotAppBrandLogo'
import { BotAppLogo } from './BotAppRow'
import type { BotToolApp } from './bot-tool-apps'
import { botAppLogoSource } from './bot-app-logo-source'
import { botMcpAppLine } from '../../../../../shared/bots/bot-app-lines'
import { botToolAppSignsIn } from '../../../../../shared/bots/bot-connector-entries'
import type { BotOwnTool } from '../../../../../shared/bot-tools'

function serverHostname(tool: BotOwnTool): string | null {
  if (!isBotUrlTool(tool)) {
    return null
  }
  try {
    return new URL(tool.detail).hostname
  } catch {
    return null
  }
}

/** A tool's or app's tile: its brand or Composio logo when one is known, else the generic tool icon. */
export function BotToolLogo({
  name,
  detail,
  size = 'md'
}: {
  /** The tool's name on the bot, or an app's name or slug. */
  name: string
  /** The tool's server URL, whose host can name the app. */
  detail?: string
  /** lg: a server page's header. */
  size?: 'sm' | 'md' | 'lg'
}): React.JSX.Element {
  const source = botAppLogoSource(name, detail)
  if (source?.kind === 'brand') {
    return <BotAppBrandLogo app={{ id: source.id }} size={size} />
  }
  if (source?.kind === 'composio') {
    return <BotAppLogo slug={source.slug} size={size} />
  }
  return (
    <BotAppLogo
      plain
      size={size}
      icon={<Wrench className={size === 'sm' ? 'size-3' : size === 'lg' ? 'size-5' : 'size-4'} />}
    />
  )
}

export function BotToolAppRow({
  bot,
  entry,
  title,
  defaultOpen
}: {
  bot: Bot
  entry: BotToolApp
  /** The row's title from the bot's connector list; see botConnectorTitles. */
  title?: BotConnectorTitle
  defaultOpen?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const { tool, app, problem } = entry
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const name = app?.name ?? botToolTitle(tool.name)
  const remote = isBotUrlTool(tool)
  const hostname = serverHostname(tool)
  const computer = useBotComputerLabel(bot.hostId)
  const transport = remote
    ? t('bots.connector.mcp.http', 'HTTP URL')
    : t('bots.connector.mcp.command', 'Start command (stdio)')
  const line = hostname ?? transport
  const run = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void action()
      .catch((error: unknown) => toast.error(botToolErrorMessage(error)))
      .finally(() => setBusy(false))
  }
  const remove = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('bots.toolApp.removeTitle', 'Remove {{app}}?', { app: name }),
      description: t(
        'bots.toolApp.removeNote',
        '{{bot}} can no longer use {{app}}. You can add it again any time.',
        { bot: bot.name, app: name }
      ),
      confirmLabel: t('bots.connector.mcp.removeServer', 'Remove server'),
      confirmVariant: 'destructive'
    })
    if (confirmed) {
      run(() => removeBotTool(bot, tool.name))
    }
  }
  const checkAgain: BotConnectorFix = {
    label: t('bots.toolApp.checkAgain', 'Check again'),
    onClick: retryBotToolCheck,
    disabled: busy
  }
  const owned = tool.signIn
  const signsIn = botToolAppSignsIn(entry)
  const signInAction = useBotToolSignInAction(bot, tool, problem)
  const { started } = signInAction
  const keyFix = useBotToolKeyFix(tool, busy)
  const face: { line: string; fix: BotConnectorFix | null } = keyFix
    ? keyFix
    : signInAction.line
      ? {
          line: signInAction.line,
          fix: signInAction.action && {
            label: signInAction.action.label,
            onClick: signInAction.action.run,
            disabled: busy || signInAction.action.busy,
            opensRow: true
          }
        }
      : problem?.kind === 'failed'
        ? { line: t('bots.toolApp.wontStart', 'Won’t start'), fix: checkAgain }
        : problem?.kind === 'unconfirmed' && problem.detail
          ? { line: t('bots.toolApp.unconfirmed', 'Not confirmed'), fix: checkAgain }
          : {
              line:
                !problem && signsIn && app?.signIn === 'browser'
                  ? t('bots.toolApp.signedIn', 'Signed in')
                  : line,
              fix: null
            }
  const health =
    face.fix || problem?.kind === 'unconfirmed' || (owned && owned.state !== 'signed-in')
      ? {
          label:
            face.line === line
              ? t('bots.connector.mcp.healthUnknown', 'Health unconfirmed')
              : face.line,
          tone: face.fix ? ('attention' as const) : ('neutral' as const)
        }
      : null
  return (
    <BotConnectorRowFrame
      icon={null}
      logo={<BotToolLogo name={tool.name} detail={tool.detail} />}
      name={title ?? name}
      description={
        health ? face.line : `${face.line} · ${t('bots.connectors.connectedGroup', 'Connected')}`
      }
      status={health?.label === face.line ? null : health}
      fix={face.fix}
      defaultOpen={defaultOpen === true || started}
      actions={{
        link:
          (owned ? owned.state !== 'signed-in' : problem?.kind === 'sign-in') || !signsIn
            ? null
            : {
                label: t('bots.toolApp.signInAgain', 'Sign in again'),
                onClick: signInAction.signIn
              },
        remove: {
          label: t('bots.connector.mcp.removeServer', 'Remove server'),
          onSelect: () => void remove(),
          disabled: busy
        }
      }}
      detail={{
        status: health,
        connection: (
          <ConnectorFacts
            rows={[
              { label: t('bots.connector.mcp.transport', 'Transport'), value: transport },
              ...(hostname
                ? [{ label: t('bots.connector.mcp.serverHost', 'Server host'), value: hostname }]
                : []),
              {
                label: t('bots.connector.mcp.executionHost', 'Runs on'),
                value: computer ?? t('bots.connector.management.thisComputer', 'This computer')
              },
              {
                label: t('bots.connector.mcp.configuration', 'Configuration'),
                value: t('bots.connector.mcp.botConfiguration', 'Configured for this bot')
              },
              ...(!signsIn
                ? []
                : [
                    {
                      label: t('bots.toolApp.signInLabel', 'Sign-in'),
                      value: owned
                        ? t('bots.connector.management.heldByKnotport', 'Held by Knotport')
                        : problem?.kind === 'sign-in'
                          ? t('bots.toolApp.signInMissing', '{{agent}} isn’t signed in', {
                              agent: botAgentLabel(bot.agent)
                            })
                          : t('bots.toolApp.signInHeld', 'Held by {{agent}}', {
                              agent: botAgentLabel(bot.agent)
                            })
                    }
                  ])
            ]}
          />
        ),
        access: (
          <ConnectorFacts
            rows={[
              ...(app
                ? [{ label: t('bots.toolApp.uses', 'Uses'), value: botMcpAppLine(app, t) }]
                : []),
              {
                label: t('bots.toolApp.people', 'People'),
                value: t('bots.toolApp.peopleNote', 'Anyone who can ask {{bot}} can use it', {
                  bot: bot.name
                })
              }
            ]}
          />
        ),
        actions: (
          <Button
            variant="outline"
            size="xs"
            className="justify-self-start"
            onClick={() => setEditing(true)}
          >
            {t('bots.connector.mcp.editServer', 'Edit server')}
          </Button>
        )
      }}
    >
      {editing ? (
        <AddBotToolDialog bot={bot} name={tool.name} open={editing} onOpenChange={setEditing} />
      ) : null}
      {keyFix?.entering ? (
        <BotToolKeyEntry bot={bot} name={tool.name} onClose={keyFix.close} />
      ) : null}
      {signInAction.pasteBack ? <BotToolFinishSignIn bot={bot} name={tool.name} openAgain /> : null}
    </BotConnectorRowFrame>
  )
}
