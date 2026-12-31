// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import * as hosts from '@/lib/bot-hosts'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { BotChatRequestMenu } from './BotChatRequestMenu'
import { chat } from './bot-sidebar-entry-fixture'
import { chatTreeRead } from './use-bot-chat-tree'

const BOT = makeTestBot()

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function openMenu(extra: Partial<BotChatTreeChat>) {
  render(
    <DropdownMenu open modal={false}>
      <DropdownMenuContent>
        <BotChatRequestMenu
          bot={BOT}
          chat={chat('home', 'Home Chat', 'home', {}, extra)}
          kind="dropdown"
          offline={false}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const request = {
  messageId: 'mail',
  subject: 'Changes',
  purpose: 'handoff',
  from: { kind: 'bot', botId: 'reviewer', name: 'Reviewer' },
  canRoute: true
} as const

it.each([
  ['Create new task', null],
  ['#2 Fix the webhook', 'webhook']
])('sorts a waiting message with "%s"', async (choice, uid) => {
  const rpc = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
  const refresh = vi.spyOn(chatTreeRead, 'request').mockImplementation(() => {})
  openMenu({
    requests: [request],
    tasks: [
      {
        uid: 'webhook',
        number: 2,
        title: 'Fix the webhook',
        state: { kind: 'working', with: [] },
        workerKeys: []
      }
    ]
  })
  fireEvent.click(screen.getByRole('menuitem', { name: 'To sort (1)' }))
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'Choose task for Reviewer · Changes' })
  )
  fireEvent.click(await screen.findByRole('menuitem', { name: choice }))
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith({ hostId: BOT.hostId, id: BOT.id }))
  expect(rpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.routeRequest', {
    botId: BOT.id,
    messageId: 'mail',
    uid
  })
})

it('names each message by its sender and subject, and one with no subject by what it is', async () => {
  const from = { kind: 'bot', botId: 'tester', name: 'Tester' } as const
  openMenu({
    requests: [
      request,
      { ...request, messageId: 'same-subject', from },
      { ...request, messageId: 'no-subject', subject: ' ' },
      { ...request, messageId: 'no-subject-question', from, subject: '', purpose: 'question' }
    ]
  })
  fireEvent.click(screen.getByRole('menuitem', { name: 'To sort (4)' }))
  const names = [
    'Reviewer · Changes',
    'Tester · Changes',
    'Reviewer · Handoff',
    'Tester · Question'
  ]
  for (const name of names) {
    const row = await screen.findByRole('menuitem', { name: `Choose task for ${name}` })
    expect(row.textContent).toBe(name)
  }
})

it('offers nothing when no message waits to be sorted', () => {
  openMenu({ requests: [{ ...request, canRoute: undefined }] })
  expect(screen.queryByRole('menuitem')).toBeNull()
})
