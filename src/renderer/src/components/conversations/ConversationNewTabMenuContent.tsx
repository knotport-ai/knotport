import React, { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import {
  MENU_ICON_STROKE_WIDTH,
  FilePlus,
  Globe,
  MessageSquarePlus,
  Settings,
  SquareTerminal
} from '@/components/icons/motion-line-icons'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { OpenAgentSettingsMenuItem } from '@/components/agent/launch-menu/OpenAgentSettingsMenuItem'
import { NewTabMenuContent } from '@/components/tab-bar/menu-fit/NewTabMenuContent'
import type { ChatTabItem } from '@/components/tab-bar/strip/ChatTabStrip'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentCatalog, getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type {
  ConversationAssociatedTab,
  ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import { isTuiAgentEnabled } from '../../../../shared/agent-launch/catalog/tui-agent-selection'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import {
  launchConversationAgentChat,
  launchConversationToolTab,
  type ConversationToolKind
} from './conversation-tab-launch'

const EMPTY_DISABLED_AGENTS: readonly TuiAgent[] = []
/** Primary agents highlighted in the '+' menu, matching Bot chat's launcher order. */
const FEATURED_AGENT_ORDER: readonly TuiAgent[] = ['antigravity', 'claude', 'codex', 'gemini']

export type ConversationContextInheritanceMode = 'inherit' | 'fresh'

export type ConversationNewTabMenuContentProps = {
  origin: ConversationOrigin
  conversationTitle: string
  folderWorkspaceId?: string | null
  openAssociatedTabs: readonly ConversationAssociatedTab[]
  availableConversations: readonly ChatTabItem[]
  onSelectConversation: (id: string) => void
  onSelectAssociatedTab: (associatedTabId: string) => void
  onCloseMenu: () => void
  /** Optional test / caller override for launching an agent chat. */
  onLaunchAgent?: (args: { agent: TuiAgent; inheritContext: boolean }) => void
  /** Optional test / caller override for launching a tool tab. */
  onLaunchTool?: (tool: ConversationToolKind) => void
}

export function ConversationNewTabMenuContent({
  origin,
  conversationTitle,
  folderWorkspaceId,
  openAssociatedTabs,
  availableConversations,
  onSelectConversation,
  onSelectAssociatedTab,
  onCloseMenu,
  onLaunchAgent,
  onLaunchTool
}: ConversationNewTabMenuContentProps): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const disabledAgents = settings?.disabledTuiAgents ?? EMPTY_DISABLED_AGENTS
  const defaultAgent: TuiAgent =
    settings?.defaultTuiAgent && settings.defaultTuiAgent !== 'blank'
      ? settings.defaultTuiAgent
      : 'claude'
  const [query, setQuery] = useState('')
  const [contextMode, setContextMode] = useState<ConversationContextInheritanceMode>('inherit')
  const normalizedQuery = query.trim().toLowerCase()
  const inheritContext = contextMode === 'inherit'

  const enabledAgents = useMemo(() => {
    const catalog = getAgentCatalog().filter((entry) => isTuiAgentEnabled(entry.id, disabledAgents))
    const featured = FEATURED_AGENT_ORDER.flatMap((id) => {
      const found = catalog.find((entry) => entry.id === id)
      return found ? [found] : []
    })
    const rest = catalog.filter((entry) => !FEATURED_AGENT_ORDER.includes(entry.id))
    return [...featured, ...rest]
  }, [disabledAgents])

  const primaryAgent = useMemo(
    () =>
      enabledAgents.find((entry) => entry.id === defaultAgent)?.id ??
      enabledAgents[0]?.id ??
      'claude',
    [defaultAgent, enabledAgents]
  )

  const extraAgents = useMemo(
    () => enabledAgents.filter((entry) => entry.id !== primaryAgent).slice(0, 5),
    [enabledAgents, primaryAgent]
  )

  const runAgentLaunch = (agent: TuiAgent, inherit: boolean): void => {
    if (onLaunchAgent) {
      onLaunchAgent({ agent, inheritContext: inherit })
    } else {
      launchConversationAgentChat({
        origin,
        conversationTitle,
        agent,
        inheritContext: inherit,
        folderWorkspaceId
      })
    }
    onCloseMenu()
  }

  const runToolLaunch = (tool: ConversationToolKind): void => {
    if (onLaunchTool) {
      onLaunchTool(tool)
    } else {
      void launchConversationToolTab({ origin, tool, folderWorkspaceId })
    }
    onCloseMenu()
  }

  const openAgentSettings = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'agents', repoId: null })
    state.openSettingsPage()
    onCloseMenu()
  }

  const filteredAgents = useMemo(() => {
    if (!normalizedQuery) {
      return extraAgents
    }
    return enabledAgents.filter((entry) => {
      const label = getAgentLabel(entry.id).toLowerCase()
      return label.includes(normalizedQuery) || entry.id.toLowerCase().includes(normalizedQuery)
    })
  }, [enabledAgents, extraAgents, normalizedQuery])

  const filteredOpenTabs = useMemo(() => {
    if (!normalizedQuery) {
      return []
    }
    return openAssociatedTabs.filter((tab) => tab.title.toLowerCase().includes(normalizedQuery))
  }, [normalizedQuery, openAssociatedTabs])

  const filteredConversations = useMemo(() => {
    if (!normalizedQuery) {
      return []
    }
    return availableConversations.filter((conv) =>
      conv.name.toLowerCase().includes(normalizedQuery)
    )
  }, [availableConversations, normalizedQuery])

  const showPrimaryNewChat =
    !normalizedQuery ||
    t('bots.newChat.action', 'New chat').toLowerCase().includes(normalizedQuery) ||
    getAgentLabel(primaryAgent).toLowerCase().includes(normalizedQuery)

  const toolButtons: {
    id: ConversationToolKind
    label: string
    icon: React.ReactNode
  }[] = [
    {
      id: 'terminal',
      label: t('tabBar.createMenu.newTerminal', 'New terminal'),
      icon: <SquareTerminal className="size-4" />
    },
    {
      id: 'browser',
      label: t('tabBar.createMenu.newBrowserTab', 'New browser tab'),
      icon: <Globe className="size-4" />
    },
    {
      id: 'markdown',
      label: t('tabBar.createMenu.newMarkdown', 'New markdown'),
      icon: <FilePlus className="size-4" />
    }
  ]

  const filteredTools = normalizedQuery
    ? toolButtons.filter((tool) => tool.label.toLowerCase().includes(normalizedQuery))
    : toolButtons

  return (
    <NewTabMenuContent
      align="start"
      sideOffset={6}
      data-conversation-new-tab-menu=""
      className="w-72 max-w-[calc(100vw-1rem)]"
    >
      {/* Search bar matching Bot chat's '+' popover */}
      <div className="tab-entry-omnibox relative -mx-1 -mt-1 flex items-center px-3 text-xs text-foreground">
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              setQuery('')
            }
          }}
          placeholder={t(
            'conversations.newTabMenu.searchPlaceholder',
            'Search open tabs, history, files, URLs, agents...'
          )}
          aria-label={t(
            'conversations.newTabMenu.searchPlaceholder',
            'Search open tabs, history, files, URLs, agents...'
          )}
          data-conversation-new-tab-search=""
          className="h-9 w-full min-w-0 bg-transparent text-xs font-normal text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
        />
      </div>

      <DropdownMenuSeparator className="my-0 mb-1.5" />

      {/* Context inheritance segmented toggle */}
      <div
        role="radiogroup"
        aria-label={t('conversations.newTabMenu.contextModeLabel', 'Chat context')}
        data-context-inheritance-toggle=""
        data-context-mode={contextMode}
        className="mx-1 mb-1.5 flex items-center gap-0.5 rounded-lg bg-muted/60 p-0.5"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          role="radio"
          aria-checked={inheritContext}
          data-context-mode-option="inherit"
          onClick={() => setContextMode('inherit')}
          className={cn(
            'flex-1 cursor-pointer rounded-md px-2 py-1 text-center text-xs leading-tight transition-colors',
            inheritContext
              ? 'bg-background font-medium text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('conversations.newTabMenu.inheritContext', 'Inherit chat context')}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={!inheritContext}
          data-context-mode-option="fresh"
          onClick={() => setContextMode('fresh')}
          className={cn(
            'flex-1 cursor-pointer rounded-md px-2 py-1 text-center text-xs leading-tight transition-colors',
            !inheritContext
              ? 'bg-background font-medium text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('conversations.newTabMenu.startFresh', 'Start fresh')}
        </button>
      </div>

      {/* Matching open tabs & conversations while searching */}
      {filteredOpenTabs.length > 0 ? (
        <>
          {filteredOpenTabs.map((tab) => (
            <DropdownMenuItem
              key={tab.id}
              variant="create"
              onSelect={() => {
                onSelectAssociatedTab(tab.id)
                onCloseMenu()
              }}
            >
              {tab.agent ? (
                <AgentTypeIcon agentType={tab.agent} size={14} className="shrink-0" />
              ) : (
                <MessageSquarePlus
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={MENU_ICON_STROKE_WIDTH}
                />
              )}
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {t('conversations.newTabMenu.openTabHint', 'Open tab')}
              </span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
        </>
      ) : null}

      {filteredConversations.length > 0 ? (
        <>
          {filteredConversations.map((conv) => (
            <DropdownMenuItem
              key={conv.id}
              variant="create"
              onSelect={() => {
                onSelectConversation(conv.id)
                onCloseMenu()
              }}
            >
              {conv.icon}
              <span className="min-w-0 flex-1 truncate">{conv.name}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
        </>
      ) : null}

      {/* Primary New chat + available agent runtime launches (matching Image #4) */}
      {showPrimaryNewChat ? (
        <DropdownMenuItem
          variant="create"
          data-conversation-launch-agent={primaryAgent}
          data-conversation-launch-primary=""
          onSelect={() => runAgentLaunch(primaryAgent, inheritContext)}
        >
          <AgentTypeIcon agentType={primaryAgent} size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t('bots.newChat.action', 'New chat')}</span>
          <span className="text-[11px] font-normal text-muted-foreground">
            {inheritContext
              ? t('conversations.newTabMenu.withContextHint', 'with context')
              : t('bots.newHomeChat.hint', 'starts fresh')}
          </span>
        </DropdownMenuItem>
      ) : null}

      {filteredAgents.map((entry) => {
        const agentLabel = getAgentLabel(entry.id)
        return (
          <DropdownMenuItem
            key={entry.id}
            variant="create"
            data-conversation-launch-agent={entry.id}
            onSelect={() => runAgentLaunch(entry.id, inheritContext)}
          >
            <AgentTypeIcon agentType={entry.id} size={15} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {t('bots.newAgentChatSentence', 'New {{agent}} chat', { agent: agentLabel })}
            </span>
          </DropdownMenuItem>
        )
      })}

      {/* Quick Start fresh shortcut when Inherit context is ON and not searching */}
      {!normalizedQuery ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="create"
            data-conversation-launch-fresh=""
            onSelect={() => runAgentLaunch(primaryAgent, false)}
          >
            <RotateCcw className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {t('conversations.newTabMenu.newFreshChat', 'New clean chat')}
            </span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {t('bots.newHomeChat.hint', 'starts fresh')}
            </span>
          </DropdownMenuItem>
        </>
      ) : null}

      {/* Bottom quick tool icon row (Terminal, Browser, File/Scratch, Settings) matching Image #4 */}
      {filteredTools.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <div
            className="flex items-center justify-between gap-1 px-1 py-0.5"
            data-conversation-tool-strip=""
          >
            <div className="flex items-center gap-0.5">
              {filteredTools.map((tool) => (
                <Tooltip key={tool.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={tool.label}
                      data-conversation-launch-tool={tool.id}
                      onClick={() => runToolLaunch(tool.id)}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {tool.icon}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {tool.label}
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t('auto.components.tab.bar.TabBar.agentSettings', 'Agent settings…')}
                  onClick={openAgentSettings}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[7px] text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Settings className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {t('auto.components.tab.bar.TabBar.agentSettings', 'Agent settings…')}
              </TooltipContent>
            </Tooltip>
          </div>
        </>
      ) : null}

      {!normalizedQuery ? (
        <>
          <DropdownMenuSeparator />
          <OpenAgentSettingsMenuItem variant="create" />
        </>
      ) : null}
    </NewTabMenuContent>
  )
}
