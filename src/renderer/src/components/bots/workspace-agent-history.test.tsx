// @vitest-environment happy-dom
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readBots } from '@/lib/bot-catalog-snapshot'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import TabBar from '../tab-bar/TabBar'
import { TabBarAgentPickerEntry } from '../tab-bar/create-entry/TabBarAgentPickerEntry'
import BotChatsPanel from './BotChatsPanel'
import { findBotByWorkspace } from './bot-workspace'
import {
  HOME,
  AGENT_ID,
  MATE,
  VIEW,
  VIEW_ENV_ID,
  OWNER_HOME_SESSION,
  MATE_HOME_SESSION,
  EMPTY_PICKER_INVENTORY,
  VIEW_ENV_STATUS,
  makeAgent,
  makeChatTreeRow,
  seedOwnerHomeInStore,
  installWorkspaceAgentTest
} from './workspace-agent.test-fixture'
import { enterTeammateViewWithChats } from './workspace-agent-view.test-fixture'

describe('workspace-scoped agent resolution', () => {
  installWorkspaceAgentTest()
  it('routes TabBar, search picker, and History actions in K through the view environment', async () => {
    seedOwnerHomeInStore()
    const envCalls: { selector: string; method: string; params: unknown }[] = []
    const localCalls: { method: string; params: unknown }[] = []
    const runtimeCall = vi.fn(async (request: { method: string; params?: unknown }) => {
      localCalls.push({ method: request.method, params: request.params })
      if (request.method === 'bots.list') {
        return { ok: true, result: { bots: [makeAgent()], botsEnabled: true } }
      }
      if (request.method === 'bots.groups.list') {
        return { ok: true, result: { groups: [] } }
      }
      if (request.method === 'bots.chats.group.list') {
        return { ok: true, result: emptyChatTopics() }
      }
      if (request.method === 'bots.chatTree' || request.method === 'bots.chats.search') {
        const chats = [
          makeChatTreeRow({
            chatId: MATE_HOME_SESSION,
            title: 'Maya Home',
            origin: 'home',
            person: MATE
          }),
          makeChatTreeRow({ chatId: OWNER_HOME_SESSION, title: 'Owner Home', origin: 'home' }),
          makeChatTreeRow({
            chatId: 'mate-unopened-side',
            title: 'Unopened side chat',
            person: MATE
          })
        ]

        if (request.method === 'bots.chats.search') {
          const matches = chats
            .filter((chat) => chat.person === MATE)
            .map(({ chatId }) => ({ chatId, workerKeys: null }))
          return { ok: true, result: { chats, matches, more: 0 } }
        }
        return { ok: true, result: { chats, workspaceChats: {} } }
      }
      if (request.method === 'bots.usageLimitStops') {
        return { ok: true, result: { stops: [] } }
      }
      return { ok: true, result: {} }
    })
    const envCall = vi.fn(
      async (request: { selector: string; method: string; params?: unknown }) => {
        envCalls.push({
          selector: request.selector,
          method: request.method,
          params: request.params
        })
        if (request.method === 'status.get') {
          return { ok: true, result: VIEW_ENV_STATUS }
        }
        if (request.method === 'bots.chats.group.list') {
          return { ok: true, result: emptyChatTopics() }
        }
        if (request.method === 'session.tabs.list') {
          return { ok: true, result: { tabs: [], tabGroups: [] } }
        }
        if (request.method === 'orchestration.partyLocation') {
          const address =
            typeof request.params === 'object' &&
            request.params !== null &&
            'address' in request.params &&
            typeof request.params.address === 'string'
              ? request.params.address
              : ''
          const sessionId = address.replace(/^knotport_session_id:/, '')
          return {
            ok: true,
            result: { location: { kind: 'chat', sessionId, worktreeId: VIEW } }
          }
        }
        if (request.method === 'bots.chat.reset') {
          return { ok: true, result: { sessionId: 'mate-home-reset' } }
        }
        if (request.method === 'bots.session.start') {
          return { ok: true, result: { sessionId: 'mate-side-created' } }
        }
        if (request.method === 'bots.chat.open') {
          return { ok: true, result: { sessionId: MATE_HOME_SESSION } }
        }
        if (request.method === 'agentSession.reveal') {
          const sessionId =
            typeof request.params === 'object' &&
            request.params !== null &&
            'sessionId' in request.params &&
            typeof request.params.sessionId === 'string'
              ? request.params.sessionId
              : ''
          return {
            ok: true,
            result: { ok: true, sessionId, workspaceId: VIEW, agent: 'claude', readable: true }
          }
        }
        return { ok: true, result: {} }
      }
    )

    const { leave } = await enterTeammateViewWithChats(runtimeCall, envCall)
    try {
      const ownerTabsBefore = structuredClone(useAppStore.getState().unifiedTabsByWorktree[HOME])
      const agentInView = findBotByWorkspace(readBots(), VIEW)!
      const tabsInView = (useAppStore.getState().unifiedTabsByWorktree[VIEW] ?? []).map((tab) => ({
        ...tab,
        contentType: 'agent-session' as const
      }))

      // 1. Real TabBar rendered for K: subscribes to catalog, pins Maya's Home, and routes + menu New Home Chat to view env.
      const bar = render(
        <TooltipProvider>
          <ConfirmationDialogProvider>
            <TabBar
              tabs={[]}
              agentSessionTabs={tabsInView}
              activeTabId={tabsInView[0]?.id ?? null}
              groupId="g-mate"
              worktreeId={VIEW}
              expandedPaneByTabId={{}}
              onActivate={() => {}}
              onClose={() => {}}
              onCloseOthers={() => {}}
              onCloseToRight={() => {}}
              onCloseToLeft={() => {}}
              onNewTerminalTab={() => {}}
              onNewBrowserTab={() => {}}
              onSetCustomTitle={() => {}}
              onSetTabColor={() => {}}
              onTogglePaneExpand={() => {}}
              tabBarOrder={tabsInView.map((tab) => tab.id)}
            />
          </ConfirmationDialogProvider>
        </TooltipProvider>
      )
      // Teammate's Home tab is rendered in the pinned slot first (requires TabBar's workspace-aware catalog subscription).
      const pinnedSlot = bar.container.querySelector('[data-pinned-home-slot]')
      expect(
        pinnedSlot?.querySelector('[data-tab-id="structured-agent-session-mate-home-session"]')
      ).not.toBeNull()
      expect(pinnedSlot?.querySelector('[data-bot-home]')).not.toBeNull()

      // Open TabBar's + menu and click "Reset chat" -> reaches view environment, never owner's local host.
      const trigger = bar.getByRole('button', { name: 'New tab' })
      fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
      fireEvent.click(trigger)
      // The first open loads the menu module, including when the test starts in a cold worker.
      fireEvent.click(await bar.findByText('Reset chat', {}, { timeout: 10_000 }))
      await vi.waitFor(() =>
        expect(envCalls).toContainEqual({
          selector: VIEW_ENV_ID,
          method: 'bots.chat.reset',
          params: { botId: AGENT_ID }
        })
      )
      bar.unmount()

      // 2. Real TabBarAgentPickerEntry rendered for K: search-launched Home & side chats route to the view environment.
      const envCountBeforePicker = envCalls.length
      const picker = render(
        <TooltipProvider>
          <ConfirmationDialogProvider>
            <TabBarAgentPickerEntry
              inventory={{
                subscribe: () => () => {},
                getSnapshot: () => EMPTY_PICKER_INVENTORY
              }}
              terminalPending={false}
              worktreeId={VIEW}
              groupId="g-mate"
              excludedTabId={null}
              menuOpen
              menuOptions={[]}
              botHome={{ bot: agentInView, agents: [{ agent: 'claude' }, { agent: 'codex' }] }}
              onOpenNewTab={() => {}}
              onOpenEntry={async () => {}}
              onSelectMenuOption={() => {}}
            />
          </ConfirmationDialogProvider>
        </TooltipProvider>
      )
      fireEvent.change(picker.getByRole('combobox'), { target: { value: 'Reset chat' } })
      fireEvent.click(await picker.findByRole('option', { name: /Reset chat.*starts fresh/i }))
      await vi.waitFor(() =>
        expect(envCalls.slice(envCountBeforePicker)).toContainEqual({
          selector: VIEW_ENV_ID,
          method: 'bots.chat.reset',
          params: { botId: AGENT_ID }
        })
      )
      const envCountBeforeSidePicker = envCalls.length
      fireEvent.change(picker.getByRole('combobox'), { target: { value: 'Codex' } })
      fireEvent.click(await picker.findByRole('option', { name: /New Codex Chat/i }))
      await vi.waitFor(() =>
        expect(envCalls.slice(envCountBeforeSidePicker)).toContainEqual({
          selector: VIEW_ENV_ID,
          method: 'bots.session.start',
          params: { agent: 'codex', botId: AGENT_ID }
        })
      )
      picker.unmount()

      // 3. Real BotChatsPanel rendered while viewing K: clicking rows routes through view environment and stays in K.
      const chatsPanel = render(
        <TooltipProvider>
          <BotChatsPanel />
        </TooltipProvider>
      )
      // History defaults to the viewer. Search under Everyone to reach Maya's open chats.
      expect(chatsPanel.queryByRole('button', { name: /Unopened side chat/i })).toBeNull()
      fireEvent.pointerDown(await chatsPanel.findByRole('button', { name: /Filter by person/ }), {
        button: 0,
        pointerType: 'mouse'
      })
      fireEvent.click(await chatsPanel.findByRole('menuitem', { name: 'Everyone' }))
      fireEvent.change(chatsPanel.getByRole('textbox'), { target: { value: 'Maya' } })
      const unopenedButton = await chatsPanel.findByRole('button', { name: /Unopened side chat/i })
      const envCountBeforePanel = envCalls.length
      fireEvent.click(unopenedButton)
      await vi.waitFor(() =>
        expect(envCalls.slice(envCountBeforePanel)).toContainEqual({
          selector: VIEW_ENV_ID,
          method: 'agentSession.reveal',
          // As a teammate's device asks: only its own window moves, never the owner's.
          params: { sessionId: 'mate-unopened-side', navigation: 'caller' }
        })
      )

      const envCountBeforeHomeRow = envCalls.length
      fireEvent.click(chatsPanel.getByRole('button', { name: /Maya Home/i }))
      await vi.waitFor(() =>
        expect(envCalls.slice(envCountBeforeHomeRow)).toContainEqual({
          selector: VIEW_ENV_ID,
          method: 'bots.chat.open',
          params: { botId: AGENT_ID }
        })
      )
      chatsPanel.unmount()

      // Zero write/chat RPCs hit the local owner host, and owner's Home remained completely untouched.
      const localWriteMethods = localCalls
        .map((call) => call.method)
        .filter(
          (method) =>
            method === 'bots.chat.reset' ||
            method === 'bots.session.start' ||
            method === 'bots.chat.open' ||
            method === 'bots.chats.seen' ||
            method === 'agentSession.reveal'
        )
      expect(localWriteMethods).toEqual([])
      expect(useAppStore.getState().activeWorktreeId).toBe(VIEW)
      expect(useAppStore.getState().unifiedTabsByWorktree[HOME]).toEqual(ownerTabsBefore)
    } finally {
      leave()
    }
  })
})
