import {
  BotAppleConnectorRow,
  useAppleConnectorEntries
} from '@/components/bots/apple/BotAppleConnectorRow'
import { appleReady } from '../../../../../shared/bots/apple-events'
import React, { useLayoutEffect, useRef } from 'react'
import { BotConnectorList } from './BotConnectorList'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { ComposioIcon } from '@/components/icons/ComposioIcon'
import { Server, Plus } from 'lucide-react'
import { AddConnectorButton } from '@/components/bots/AddConnectorButton'
import { BotAppBrandLogo } from '@/components/bots/apps/BotAppBrandLogo'
import { BotToolAppRow } from '@/components/bots/apps/BotToolAppRow'
import { BotInheritedMcpRow } from '@/components/bots/apps/BotInheritedMcpRow'
import { useBotConnectorInventory } from '@/components/bots/bot-connector-entries'
import { ACCOUNT_CONNECTORS, useBotConnectorAvailable } from '@/components/bots/bot-connectors'
import {
  BotComposioAppRow,
  BotComposioProblemRow,
  type ComposioProviderProblem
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
import {
  BotSharedConnections,
  useBotSharedConnections
} from '@/components/bots/shared-connections/BotSharedConnections'
import {
  BotConnectorPageShown,
  BotConnectorRowKey,
  botConnectorRowKey,
  openBotConnectorPage,
  useBotConnectorPage
} from '@/components/bots/bot-connector-page'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { desktopConnectorEntries, type DesktopConnectorEntry } from './bot-connector-list-entries'

/** One connector's row in the list, which opens its own page in the list's place. */
function BotConnectorEntryRow({
  bot,
  entry,
  providerProblem
}: {
  bot: Bot
  entry: DesktopConnectorEntry
  providerProblem?: ComposioProviderProblem
}): React.JSX.Element {
  const rowKey = botConnectorRowKey(bot, entry.key)
  return (
    <BotConnectorRowKey.Provider value={rowKey}>
      <BotConnectorEntryCard bot={bot} entry={entry} providerProblem={providerProblem} />
    </BotConnectorRowKey.Provider>
  )
}

function BotConnectorEntryCard({
  bot,
  entry,
  providerProblem
}: {
  bot: Bot
  entry: DesktopConnectorEntry
  providerProblem?: ComposioProviderProblem
}): React.JSX.Element | null {
  if (entry.kind === 'inherited-mcp') {
    return <BotInheritedMcpRow bot={bot} tool={entry.tool} />
  }
  if (entry.kind === 'composio-provider') {
    return <BotComposioProblemRow bot={bot} problem={entry.problem} affected={entry.affected} />
  }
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
          problem={entry.problem ?? providerProblem ?? null}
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
  const inventoryEntries = desktopConnectorEntries(bot, inventory, webhooks === 'added')
  const providerProblem = inventoryEntries.find(
    (entry) => entry.kind === 'composio-provider'
  )?.problem
  const appleEntries = useAppleConnectorEntries(bot, !readOnly && !offline)
  const entries = [...inventoryEntries, ...appleEntries]
  // A teammate's view of a shared agent never reads the owner's own accounts.
  const sharesHost = !bot.shareViewer
  const shared = useBotSharedConnections(bot, sharesHost)
  // Set in the shared list above; here only its own page shows, and a sign-in to fix.
  const inSharedList = (entry: ConnectorEntry): boolean =>
    sharesHost &&
    ((entry.kind === 'google' && !entry.needsOwner && shared.host.connections.some(isGoogle)) ||
      (entry.kind === 'apple' && !entry.failed && shared.apple.includes(entry.key)) ||
      (entry.kind === 'inherited-mcp' && !entry.tool && shared.mcp.servers !== null))
  const page = useBotConnectorPage(bot, entries, [
    ...inventory.unresolved,
    ...(webhooks === null ? ['webhooks'] : []),
    ...(inventory.tools?.status === 'ready' ? [] : ['inherited-mcp'])
  ])
  const listRef = useRef<HTMLElement>(null)
  const listScrollTop = useRef(0)
  const wasOnPage = useRef(false)
  useLayoutEffect(() => {
    const list = listRef.current
    let scroll = list?.parentElement
    while (scroll && !/auto|scroll/.test(getComputedStyle(scroll).overflowY)) {
      scroll = scroll.parentElement
    }
    if (!scroll) {
      return
    }
    if (page) {
      scroll.scrollTop = 0
      wasOnPage.current = true
      return
    }
    if (wasOnPage.current) {
      scroll.scrollTop = listScrollTop.current
      list?.querySelector<HTMLElement>('[data-connector-heading]')?.focus({ preventScroll: true })
      wasOnPage.current = false
    }
    const remember = (): void => {
      listScrollTop.current = scroll.scrollTop
    }
    remember()
    scroll.addEventListener('scroll', remember)
    return () => scroll.removeEventListener('scroll', remember)
  }, [page])
  // Keyed by host and bot too, so showing another bot gives each of its rows a fresh mount.
  // A flat keyed list preserves mounted dialogs and focus even when a fix moves a row.
  const rows: React.ReactNode[] = []
  const rowOf = (entry: ConnectorEntry): React.JSX.Element => {
    const rowKey = botConnectorRowKey(bot, entry.key)
    return entry.kind === 'apple' ? (
      <BotAppleConnectorRow key={rowKey} rowKey={rowKey} bot={bot} entry={entry} page={page} />
    ) : (
      <BotConnectorEntryRow
        key={rowKey}
        bot={bot}
        entry={entry}
        providerProblem={providerProblem}
      />
    )
  }
  const labels = {
    attention: t('bots.connectors.attention', 'Needs attention'),
    connected: sharesHost
      ? t('bots.connectors.onlyThisBot', 'Only {{name}}', { name: bot.name })
      : t('bots.connectors.connectedGroup', 'Connected'),
    tools: sharesHost
      ? t('bots.connectors.ownServers', 'MCP servers only for {{name}}', { name: bot.name })
      : t('bots.connector.mcp.heading', 'MCP servers'),
    local: t('bots.connectors.localGroup', 'On this Mac')
  }
  const sharedSection = sharesHost ? (
    <div key="shared" hidden={page !== null}>
      <BotSharedConnections
        bot={bot}
        shared={shared}
        disabled={readOnly || offline}
        heading={connectorGroupHeading}
        googleHasPage={inventoryEntries.some((entry) => entry.kind === 'google')}
      />
    </div>
  ) : null
  const groups = connectorGroups(entries.filter((entry) => !inSharedList(entry)))
  if (groups[0]?.group !== 'attention') {
    rows.push(sharedSection)
  }
  for (const { group, entries: members } of groups) {
    if (page === null) {
      rows.push(
        <h4 key={group} className={connectorGroupHeading}>
          {labels[group]}
        </h4>
      )
    }
    rows.push(...members.map(rowOf))
    if (group === 'attention') {
      rows.push(sharedSection)
    }
  }
  // A shared connection's own page: Google's accounts for this bot, or a Mac source's permission.
  rows.push(
    ...entries
      .filter((entry) => inSharedList(entry) && botConnectorRowKey(bot, entry.key) === page)
      .map(rowOf)
  )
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
      trigger={(open, shortcut) => (
        <section ref={listRef} className="flex min-w-0 flex-col gap-0.5" onKeyDown={onKeyDown}>
          <BotConnectorList
            openList
            connectors
            settingsPage={settingsPage}
            title={t('settings.bots.connectors', 'Connectors')}
            onAdd={readOnly || offline ? null : open}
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
            {entries.length === 0 && !sharesHost ? <NoConnectors bot={bot} onAdd={null} /> : null}
            {page === null && !readOnly && !offline ? (
              <div>
                <h4 className={connectorGroupHeading}>
                  {t('bots.connectors.addMore', 'Add more')}
                </h4>
                <button type="button" className={addRow} onClick={() => shortcut('composio')}>
                  <ComposioIcon className="size-5 text-status-warning-text" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {t('bots.connector.management.browseComposio', 'Browse Composio apps')}
                  </span>
                  <Plus className="-mr-[3px] size-4 shrink-0 text-muted-foreground" />
                </button>
                <button type="button" className={addRow} onClick={() => shortcut('custom')}>
                  <Server className="size-5 text-theme-accent" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {t('bots.connector.management.addMcpServer', 'Add MCP server')}
                  </span>
                  <Plus className="-mr-[3px] size-4 shrink-0 text-muted-foreground" />
                </button>
              </div>
            ) : null}
          </BotConnectorList>
          {shared.dialogs.dialogs}
          {shared.host.dialog}
        </section>
      )}
    />
  )
}

const addRow =
  'flex min-h-[52px] w-full items-center gap-3 rounded-lg px-2 text-left text-sm font-medium hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring'
const connectorGroupHeading =
  'mx-2 mt-5 border-b border-settings-divider pb-2 text-sm font-semibold first:mt-3'

type ConnectorEntry = DesktopConnectorEntry | ReturnType<typeof useAppleConnectorEntries>[number]

const isGoogle = ({ connectorId }: { connectorId: unknown }): boolean => connectorId === 'gmail'

function connectorGroup(entry: ConnectorEntry) {
  if (entry.kind === 'apple') {
    if (entry.key === 'apple-contacts' || entry.key === 'selected-folders') {
      return 'local'
    }
    return entry.failed
      ? 'attention'
      : entry.status && appleReady(entry.status)
        ? 'connected'
        : 'local'
  }
  return entry.needsOwner
    ? 'attention'
    : entry.kind === 'app' || entry.kind === 'inherited-mcp'
      ? 'tools'
      : 'connected'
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
