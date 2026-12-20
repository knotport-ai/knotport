import {
  BotAppleConnectorRow,
  useAppleConnectorEntries
} from '@/components/bots/apple/BotAppleConnectorRow'
import { appleReady } from '../../../../../shared/bots/apple-events'
import { cn } from '@/lib/class-names'
import React from 'react'
import { SettingsGroupHeader } from '../section-layout/SettingsGroup'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { ComposioIcon } from '@/components/icons/ComposioIcon'
import { Server, Plus } from 'lucide-react'
import { AddConnectorButton } from '@/components/bots/AddConnectorButton'
import { BotAppBrandLogo } from '@/components/bots/apps/BotAppBrandLogo'
import { BotToolAppRow } from '@/components/bots/apps/BotToolAppRow'
import {
  type BotConnectorEntry,
  useBotConnectorInventory
} from '@/components/bots/bot-connector-entries'
import { ACCOUNT_CONNECTORS, useBotConnectorAvailable } from '@/components/bots/bot-connectors'
import {
  BotComposioAppRow,
  BotComposioProblemRow
} from '@/components/bots/composio/BotComposioAppRow'
import { useWebhooksConnector } from '@/components/bots/webhooks/use-webhooks-connector'
import { Button } from '@/components/ui/button'
import { BotGitHubCard } from '@/components/bots/github/BotGitHubCard'
import { BotGoogleCard } from '@/components/bots/google/BotGoogleCard'
import { BotLinearCard } from '@/components/bots/linear/BotLinearCard'
import { BotSlackCard } from '@/components/bots/slack/BotSlackCard'
import { BotWebhooksCard } from '@/components/bots/webhooks/BotWebhooksCard'
import { BotCloudSignInNotice } from '@/components/bots/BotCloudSignInNotice'
import { BotConnectorsHostNotice } from '@/components/bots/BotConnectorsHostNotice'
import { BotContextAccessSection } from '@/components/bots/context-access/BotContextAccessSection'
import {
  BotConnectorPageShown,
  BotConnectorRowKey,
  botConnectorRowKey,
  openBotConnectorPage,
  useBotConnectorPage
} from '@/components/bots/bot-connector-page'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'

/** One connector's row in the list, which opens its own page in the list's place. */
function BotConnectorEntryRow({
  bot,
  entry
}: {
  bot: Bot
  entry: BotConnectorEntry
}): React.JSX.Element {
  const rowKey = botConnectorRowKey(bot, entry.key)
  return (
    <BotConnectorRowKey.Provider value={rowKey}>
      <BotConnectorEntryCard bot={bot} entry={entry} />
    </BotConnectorRowKey.Provider>
  )
}

function BotConnectorEntryCard({
  bot,
  entry
}: {
  bot: Bot
  entry: BotConnectorEntry
}): React.JSX.Element | null {
  const { title } = entry
  switch (entry.kind) {
    case 'slack':
      return <BotSlackCard bot={bot} teamId={entry.teamId} title={title} />
    case 'linear':
      return <BotLinearCard bot={bot} linear={entry.linear} title={title} />
    case 'github':
      return <BotGitHubCard bot={bot} installation={entry.installation} title={title} />
    case 'google':
      return <BotGoogleCard bot={bot} title={title} />
    case 'webhooks':
      return <BotWebhooksCard bot={bot} title={title} />
    case 'composio':
      return (
        <BotComposioAppRow
          bot={bot}
          connection={entry.connection}
          problem={entry.problem}
          title={title}
        />
      )
    case 'composio-problem':
      return <BotComposioProblemRow bot={bot} problem={entry.problem} title={title} />
    case 'app':
      return <BotToolAppRow bot={bot} entry={entry} title={title} />
  }
}

/** The bot page's Connectors tab when the bot has none: what they're for, and Add a connector. */
/** No connectors yet: their logos, what they're for, and Add a connector. */
export function BotNoConnectors({ bot }: { bot: Bot }): React.JSX.Element {
  return (
    <AddConnectorButton bot={bot} trigger={(open) => <NoConnectors bot={bot} onAdd={open} />} />
  )
}

function NoConnectors({ bot, onAdd }: { bot: Bot; onAdd: (() => void) | null }): React.JSX.Element {
  const t = useTranslate()
  const available = useBotConnectorAvailable(bot.hostId)
  const connectors = ACCOUNT_CONNECTORS.filter((connector) =>
    connector.id === 'github' ? available(connector) : connector.available
  )
  const github = connectors.some((connector) => connector.id === 'github')
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      <div className="flex gap-2">
        {connectors.map((connector) => (
          <BotAppBrandLogo key={connector.id} app={connector} />
        ))}
      </div>
      <p className="max-w-64 text-xs leading-5 text-muted-foreground">
        {github
          ? t(
              'bots.connectors.emptyNote',
              'Let people reach {{name}} in Slack, GitHub and Linear, and let it work in your Google and other apps.',
              { name: bot.name }
            )
          : t(
              'bots.connectors.emptyNoteWithoutGitHub',
              'Let people reach {{name}} in Slack and Linear, and let it work in your Google and other apps.',
              { name: bot.name }
            )}
      </p>
      {onAdd ? (
        <Button size="sm" onClick={onAdd}>
          <Plus />
          {t('settings.bots.addConnector', 'Add a connector')}
        </Button>
      ) : null}
    </div>
  )
}

/** A list built like Connectors: its title with Add, then its rows on an open list; a row's page
 *  (`page`) takes the list's place, so the title steps aside and the card goes flat. */
export function BotConnectorList({
  title,
  onAdd,
  page = null,
  settingsPage = false,
  openList = false,
  notices,
  children
}: {
  title: string
  onAdd: (() => void) | null
  settingsPage?: boolean
  page?: string | null
  openList?: boolean
  /** Between the title and the card. */
  notices?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const add = onAdd ? (
    <Button variant="ghost" size="xs" onClick={onAdd}>
      <Plus />
      {t('bots.connectors.add', 'Add')}
    </Button>
  ) : null
  return (
    <>
      {page === null ? (
        <>
          {settingsPage ? (
            <SettingsGroupHeader
              title={title}
              action={add}
              className="items-center border-b border-settings-divider pb-2 [&_h3]:text-sm"
            />
          ) : (
            <div
              className={cn(
                'flex items-center justify-between gap-2',
                openList ? 'mx-3 border-b border-settings-divider pb-2' : 'pr-1 pb-1 pl-3.25'
              )}
            >
              <h3 className="text-sm font-semibold">{title}</h3>
              {add}
            </div>
          )}
          {notices}
        </>
      ) : null}
      {/* The same rows either way, so a page and its dialogs keep their state. */}
      <div
        data-page={page !== null}
        className={cn(
          !settingsPage && 'px-1 data-[page=true]:px-0',
          settingsPage && page === null && '-mx-2',
          !openList && page === null && 'rounded-xl bg-surface-raised py-1 shadow-surface-raised'
        )}
      >
        {children}
      </div>
    </>
  )
}

/**
 * The bot's connectors, one row per workspace, org or app, with Add in the list's header: the
 * bot page's Connectors tab and the Connectors page of its settings.
 */
export function BotConnectorsSection({
  bot,
  readOnly = false,
  settingsPage = false
}: {
  bot: Bot
  settingsPage?: boolean
  /** A shared agent seen by a teammate: the list without Add. */
  readOnly?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const webhooks = useWebhooksConnector(bot)
  const offline = useBotHostOffline(bot.hostId)
  const inventory = useBotConnectorInventory(bot, 'apps')
  const inventoryEntries = inventory.entries.filter(
    (entry) => entry.kind !== 'webhooks' || webhooks === 'added'
  )
  const appleEntries = useAppleConnectorEntries(bot, !readOnly && !offline)
  const entries = [...inventoryEntries, ...appleEntries]
  const page = useBotConnectorPage(
    bot,
    entries.filter((entry) => entry.kind !== 'apple' || appleReady(entry.status)),
    webhooks === null ? [...inventory.unresolved, 'webhooks'] : inventory.unresolved
  )
  // Keyed by host and bot too, so showing another bot gives each of its rows a fresh mount.
  // A flat keyed list preserves mounted dialogs and focus even when a fix moves a row.
  const rows: React.ReactNode[] = []
  const labels = {
    attention: t('bots.connectors.attention', 'Needs attention'),
    connected: t('bots.connectors.connectedGroup', 'Connected'),
    tools: t('bots.connectors.toolsGroup', 'Tools (MCP)'),
    local: t('bots.connectors.localGroup', 'On this Mac')
  }
  const groups = connectorGroups(entries)
  const firstGroup = groups[0]?.group
  for (const { group, entries: members } of groups) {
    if (page === null && group !== firstGroup) {
      rows.push(
        <h4
          key={group}
          className={group === 'local' ? localCaption : settingsPage ? settingsCaption : caption}
        >
          {labels[group]}
        </h4>
      )
    }
    for (const entry of members) {
      const rowKey = botConnectorRowKey(bot, entry.key)
      rows.push(
        entry.kind === 'apple' ? (
          <BotAppleConnectorRow key={rowKey} rowKey={rowKey} bot={bot} entry={entry} page={page} />
        ) : (
          <BotConnectorEntryRow key={rowKey} bot={bot} entry={entry} />
        )
      )
    }
  }
  const onKeyDown = (event: React.KeyboardEvent): void => {
    // Esc from within the page (not a menu or dialog it opened, which take their own) goes back.
    if (
      event.key === 'Escape' &&
      page !== null &&
      !event.defaultPrevented &&
      event.target instanceof Node &&
      event.currentTarget.contains(event.target)
    ) {
      event.preventDefault()
      openBotConnectorPage(null)
    }
  }
  return (
    <AddConnectorButton
      bot={bot}
      trigger={(open, shortcut) =>
        entries.length === 0 ? (
          <section className="flex flex-col gap-0.5">
            {offline ? <OfflineNotice /> : null}
            <BotConnectorsHostNotice bot={bot} />
            <BotContextAccessSection
              bot={bot}
              readOnly={readOnly || offline}
              settingsPage={settingsPage}
            />
            <NoConnectors bot={bot} onAdd={readOnly ? null : open} />
          </section>
        ) : (
          <section className="flex flex-col gap-0.5" onKeyDown={onKeyDown}>
            <BotConnectorList
              openList
              settingsPage={settingsPage}
              title={firstGroup ? labels[firstGroup] : t('settings.bots.connectors', 'Connectors')}
              onAdd={readOnly ? null : open}
              page={page}
              notices={
                <>
                  {offline ? <OfflineNotice /> : null}
                  <BotCloudSignInNotice bot={bot} webhooks={webhooks === 'added'} />
                  <BotConnectorsHostNotice bot={bot} />
                </>
              }
            >
              <BotConnectorPageShown.Provider value={page}>{rows}</BotConnectorPageShown.Provider>
              {page === null ? (
                <div className={settingsPage ? 'mx-2' : undefined}>
                  <BotContextAccessSection
                    bot={bot}
                    readOnly={readOnly || offline}
                    settingsPage={settingsPage}
                  />
                </div>
              ) : null}
              {page === null && !readOnly && !offline ? (
                <div className="mx-2 mt-8">
                  <h4 className="border-b border-settings-divider pb-2.5 text-sm font-semibold">
                    {t('bots.connectors.addMore', 'Add more')}
                  </h4>
                  <button type="button" className={addRow} onClick={() => shortcut('composio')}>
                    <ComposioIcon className="size-5 text-status-warning-text" />
                    {t('bots.composio.toolName', 'Composio apps')}
                    <Plus className="ml-auto size-4 text-muted-foreground" />
                  </button>
                  <button type="button" className={addRow} onClick={() => shortcut('custom')}>
                    <Server className="size-5 text-theme-accent" />
                    {t('bots.connectors.customServer', 'Custom MCP server')}
                    <Plus className="ml-auto size-4 text-muted-foreground" />
                  </button>
                </div>
              ) : null}
            </BotConnectorList>
          </section>
        )
      }
    />
  )
}

const addRow =
  'flex min-h-[46px] w-full items-center gap-3 text-left text-sm font-medium hover:bg-accent/40 focus-visible:bg-accent/60 [&+button]:border-t [&+button]:border-settings-divider'
const settingsCaption =
  'mx-2 mt-6 mb-1 border-b border-settings-divider pb-2 text-settings-heading font-semibold'
const caption =
  'mx-2 mt-3 mb-1 border-t border-border/70 pt-4 text-xs font-medium text-muted-foreground first:mt-1 first:border-0 first:pt-1'
const localCaption = 'mx-2 mt-6 border-b border-settings-divider pb-2.5 text-sm font-semibold'

type ConnectorEntry = BotConnectorEntry | ReturnType<typeof useAppleConnectorEntries>[number]

function connectorGroup(entry: ConnectorEntry) {
  if (entry.kind === 'apple') {
    return appleReady(entry.status) ? 'connected' : 'local'
  }
  return entry.needsOwner ? 'attention' : entry.kind === 'app' ? 'tools' : 'connected'
}

export function connectorGroups(entries: readonly ConnectorEntry[]) {
  const groups = ['attention', 'connected', 'local', 'tools'] as const
  return groups
    .map((group) => ({
      group,
      entries: entries.filter((entry) => connectorGroup(entry) === group)
    }))
    .filter((section) => section.entries.length > 0)
}

function OfflineNotice(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p role="status" className="px-3 py-2 text-xs text-status-warning-text">
      {t('bots.connectors.offline', 'Host offline. Reconnect the host to manage connectors.')}
    </p>
  )
}
