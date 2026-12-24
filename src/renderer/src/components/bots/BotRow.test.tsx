// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installSharedBotHostCatalog } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { BotRow } from './BotRow'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { resetMessageCountsForTests, useMessageCounts } from '@/attention/unread/message-counts'

vi.mock('./team-share/BotTeamShareDialogHost', () => ({
  BotTeamShareDialogHost: ({ bot }: { bot: Bot }) => <div role="dialog">{bot.id}</div>
}))

const bot: Bot = {
  id: 'ada',
  name: 'Ada',
  hostId: 'local',
  folder: 'ada',
  folderWorkspaceId: 'fw-ada',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-ada',
  createdAt: 1,
  updatedAt: 1
}

let uninstall = (): void => {}

afterEach(() => {
  cleanup()
  uninstall()
  Reflect.deleteProperty(window, 'api')
})

describe('BotRow context menu', () => {
  it('Share… opens the Share dialog for that row', async () => {
    const pending = (): Promise<never> => new Promise(() => {})
    Reflect.set(window, 'api', {
      sharedBotHosts: {
        list: async () => ({ hosts: [], sharing: true }),
        onChanged: () => () => {}
      },
      runtime: { call: pending }
    })
    await act(async () => {
      uninstall = installSharedBotHostCatalog()
    })
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={bot}
            home={makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada' })}
            isActive={false}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const row = container.querySelector('[data-worktree-card-surface]')
    expect(row).not.toBeNull()
    expect(container.querySelector('[data-sidebar-new-chat]')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.contextMenu(screen.getByText('Ada'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Share…' }))
    expect(screen.getByRole('dialog').textContent).toBe('ada')
  })

  it('renders the expandable fold toggle without a row + button and leads the context menu with New chat', async () => {
    const calls: { method: string; params: unknown }[] = []
    Reflect.set(window, 'api', {
      runtime: {
        call: (args: { method: string; params?: unknown }) => {
          calls.push({ method: args.method, params: args.params })
          if (args.method === 'bots.session.start') {
            return Promise.resolve({ ok: true, result: { sessionId: 'chat-new' } })
          }
          return new Promise(() => {})
        }
      }
    })
    const onOpen = vi.fn()
    const onToggle = vi.fn()
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={bot}
            home={makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada' })}
            isActive={false}
            onOpen={onOpen}
            fold={{
              folded: true,
              total: 2,
              counts: { permission: 0, working: 1, failed: 0 },
              onToggle
            }}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(container.querySelector('[data-sidebar-new-chat]')).toBeNull()
    const unfold = screen.getByRole('button', { name: 'Unfold Ada' })
    fireEvent.click(unfold)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()

    fireEvent.contextMenu(screen.getByText('Ada'))
    const items = screen.getAllByRole('menuitem')
    expect(items[0]?.textContent).toContain('New chat')
    expect(items[1]?.textContent).toContain('New Home Chat')
    expect(items[2]?.textContent).toBe('All chats')
    expect(items[3]?.textContent).toContain('Rename')
    fireEvent.click(items[0]!)
    await vi.waitFor(() =>
      expect(calls).toContainEqual({
        method: 'bots.session.start',
        params: { botId: 'ada' }
      })
    )
  })

  it('shows the Super tag and role hint only for the coordinator', () => {
    const superagent: Bot = {
      ...bot,
      id: 'tomorrow',
      name: 'Superagent',
      folder: 'tomorrow',
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    const regular = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={bot}
            home={makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada' })}
            isActive={false}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(regular.container.querySelector('[data-slot="bot-chief-of-staff-badge"]')).toBeNull()
    cleanup()

    const cos = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={superagent}
            home={makeFolderWorkspace({ id: 'fw-tomorrow', folderPath: '/bots/tomorrow' })}
            isActive={false}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(screen.getAllByText('Superagent')).toHaveLength(1)
    const badge = cos.container.querySelector('[data-slot="bot-chief-of-staff-badge"]')
    expect(badge?.querySelector('svg.lucide-crown')?.getAttribute('aria-hidden')).toBe('true')
    expect(badge?.textContent).toContain('Super')
    expect(badge?.textContent).toContain('delegate a task')
  })

  it('keeps the Cloud badge for a cloud-backed coordinator', () => {
    const cloudTomorrowBot: Bot = {
      ...bot,
      id: 'tomorrow-cloud',
      name: 'Superagent',
      agent: 'openai-dots',
      folder: 'tomorrow',
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    }
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={cloudTomorrowBot}
            home={makeFolderWorkspace({ id: 'fw-tomorrow', folderPath: '/bots/tomorrow' })}
            isActive={false}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const cosBadge = container.querySelector('[data-slot="bot-chief-of-staff-badge"]')
    expect(cosBadge?.textContent).toContain('Super')
    expect(container.querySelector('[data-slot="bot-cloud-badge"]')).not.toBeNull()
  })

  it('offers fold chevron and New chat context menu for Tomorrow including legacy singleSession records', async () => {
    const calls: { method: string; params: unknown }[] = []
    Reflect.set(window, 'api', {
      runtime: {
        call: (args: { method: string; params?: unknown }) => {
          calls.push({ method: args.method, params: args.params })
          if (args.method === 'bots.session.start') {
            return Promise.resolve({ ok: true, result: { sessionId: 'tomorrow-topic-1' } })
          }
          return new Promise(() => {})
        }
      }
    })
    const legacyTomorrow: Bot = {
      ...bot,
      id: 'tomorrow',
      name: 'Tomorrow',
      folder: 'tomorrow',
      folderWorkspaceId: 'fw-tomorrow',
      chiefOfStaff: { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, singleSession: true }
    }
    const onToggle = vi.fn()
    render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={legacyTomorrow}
            home={makeFolderWorkspace({ id: 'fw-tomorrow', folderPath: '/bots/tomorrow' })}
            isActive={false}
            onOpen={() => {}}
            fold={{
              folded: true,
              total: 1,
              counts: { permission: 0, working: 0, failed: 0 },
              onToggle
            }}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Unfold Tomorrow' }))
    expect(onToggle).toHaveBeenCalledTimes(1)

    fireEvent.contextMenu(screen.getByText('Tomorrow'))
    const items = screen.getAllByRole('menuitem')
    expect(items[0]?.textContent).toContain('New chat')
    fireEvent.click(items[0]!)
    await vi.waitFor(() =>
      expect(calls).toContainEqual({
        method: 'bots.session.start',
        params: { botId: 'tomorrow' }
      })
    )
  })

  it('keeps the agent name bold when expanded with an active child while leaving the parent row surface inactive', () => {
    const home = makeFolderWorkspace({ id: 'fw-ada', folderPath: '/bots/ada', isUnread: false })
    const { container, rerender } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow bot={bot} home={home} isActive hasActiveChild onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    const parentRow = container.querySelector<HTMLElement>('[data-worktree-card-surface]')!
    const title = container.querySelector<HTMLElement>('[data-worktree-title-inline-rename]')!
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(parentRow.getAttribute('aria-current')).toBeNull()
    expect(parentRow.querySelector('[data-sidebar-active-dot="true"]')).toBeNull()
    expect(title.className).toContain('font-semibold')
    expect(title.className).toContain('text-sidebar-foreground')
    expect(title.className).not.toContain('font-normal')
    expect(title.className).not.toContain('text-foreground/80')

    // Also holds when a worker workspace child is active and the bot home itself is not active.
    rerender(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow bot={bot} home={home} isActive={false} hasActiveChild onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(parentRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(title.className).toContain('font-semibold')
    expect(title.className).toContain('text-sidebar-foreground')
    expect(title.className).not.toContain('text-foreground/80')

    // Inactive read row drops back to dimmed normal weight.
    rerender(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow bot={bot} home={home} isActive={false} hasActiveChild={false} onOpen={() => {}} />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    expect(title.className).toContain('font-normal')
    expect(title.className).toContain('text-foreground/80')
    expect(title.className).not.toContain('font-semibold')
  })
})

describe('BotRow picture and narrow-sidebar relief', () => {
  const superagent: Bot = {
    ...bot,
    id: 'tomorrow',
    name: 'Superagent',
    folder: 'tomorrow',
    folderWorkspaceId: 'fw-tomorrow',
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  }
  const fold = {
    folded: true,
    total: 2,
    counts: { permission: 0, working: 0, failed: 0 },
    onToggle: () => {}
  }

  afterEach(() => {
    resetMessageCountsForTests()
  })

  function renderBot(target: Bot, withFold = false, needsYou = 0): HTMLElement {
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotRow
            bot={target}
            home={makeFolderWorkspace({
              id: target.folderWorkspaceId,
              folderPath: `/bots/${target.folder}`
            })}
            isActive={false}
            chatActivity={needsYou ? { needsYou, running: 1 } : undefined}
            onOpen={() => {}}
            fold={withFold ? fold : null}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    return container
  }

  it('shows the amber hand and count ahead of unread and running in the bot row slot', () => {
    useMessageCounts.setState({ rows: new Map([[botSidebarEntryKey(bot), 3]]) })
    const container = renderBot(bot, true, 2)
    const state = container.querySelector('[data-bot-chat-group-activity]')!
    expect(state.getAttribute('data-bot-chat-group-activity')).toBe('needs-you')
    expect(state.textContent).toBe('2')
    expect(
      state.querySelector(
        'svg[data-bot-item-status="needs_you"][fill="none"][stroke="currentColor"]'
      )
    ).toBeTruthy()
    expect(container.querySelector('[data-avatar-unread-badge], [data-agent-spinner]')).toBeNull()
  })

  it('draws the unread count, up to 99+, in the trailing slot and leaves the avatar clean', () => {
    useMessageCounts.setState({
      rows: new Map([[botSidebarEntryKey(bot), 128]])
    })
    const container = renderBot(bot)
    const badge = container.querySelector('[data-bot-chat-group-activity="unread"]')!
    expect(badge.textContent).toBe('99+')
    expect(
      container.querySelector('[data-worktree-card-surface]')?.getAttribute('aria-description')
    ).toBe('128 unread')
    expect(container.querySelector('[data-avatar-unread-badge], [style*="mask"]')).toBeNull()
    expect(screen.getByText('Ada').className).toContain('font-bold')
  })

  it('leaves an unread row on the plain sidebar: only the title and the trailing count change', () => {
    const rowOf = (container: HTMLElement): HTMLElement =>
      container.querySelector<HTMLElement>('[data-worktree-card-surface]')!
    const read = rowOf(renderBot(bot))
    useMessageCounts.setState({
      rows: new Map([[botSidebarEntryKey(bot), 3]])
    })
    const unread = rowOf(renderBot(bot))
    expect(unread.querySelector('[data-bot-chat-group-activity="unread"]')?.textContent).toBe('3')
    expect(unread.className).toBe(read.className)
    expect(unread.className).not.toMatch(/(^|\s)bg-/)
    expect(unread.style.background).toBe('')
    expect(unread.hasAttribute('data-sidebar-interactive-row')).toBe(true)
  })

  it('shows quiet activity as a plain dot, never a number or bold name', () => {
    useMessageCounts.setState({ dots: new Set([botSidebarEntryKey(bot)]) })
    const container = renderBot(bot)
    expect(container.querySelector('[data-quiet-activity-dot]')?.textContent).toBe('')
    expect(container.querySelector('[data-bot-chat-group-activity="unread"]')).toBeNull()
    expect(screen.getByText('Ada').className).not.toContain('font-bold')
  })

  it('keeps the crown alone in a narrow sidebar, still named Super', () => {
    const container = renderBot(superagent)
    const badge = container.querySelector('[data-slot="bot-chief-of-staff-badge"]')!
    expect(badge.getAttribute('aria-label')).toBe('Super')
    expect(badge.getAttribute('title')).toBe('Super')
    expect(badge.className).toContain('@max-[227px]/bot-row:px-1')
    const word = [...badge.querySelectorAll('span')].find((span) => span.textContent === 'Super')!
    expect(word.className).toContain('@max-[227px]/bot-row:sr-only')
    expect(badge.textContent).toContain('delegate a task')
  })

  it('hides the organize menu in a narrow sidebar until the row is hovered, focused or its menu is open', () => {
    const container = renderBot(bot, true)
    const slot = container.querySelector('[data-bot-row-organize-slot]')!
    expect(slot.querySelector('[data-bot-organize]')).not.toBeNull()
    for (const className of [
      '@max-[227px]/bot-row:hidden',
      '@max-[227px]/bot-row:group-hover/bot-row:flex',
      '@max-[227px]/bot-row:group-focus-within/bot-row:flex',
      '@max-[227px]/bot-row:has-[[data-state=open]]:flex'
    ]) {
      expect(slot.className).toContain(className)
    }
    const row = container.querySelector('[data-worktree-card-surface]')!
    expect(row.className).toContain('@container/bot-row')
    expect(row.className).toContain('group/bot-row')
  })

  it('keeps a paused bot avatar full-color and full-opacity without dimming the row container', () => {
    const container = renderBot({ ...bot, paused: true })
    const row = container.querySelector<HTMLElement>('[data-worktree-card-surface]')!
    const title = container.querySelector<HTMLElement>('[data-worktree-title-inline-rename]')!
    expect(row.className).not.toContain('opacity-60')
    expect(row.className).not.toContain('grayscale')
    expect(title.className).toContain('text-muted-foreground')
  })
})
