// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as hosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { chatTreeRead } from '../use-bot-chat-tree'
import { BotItemRenameDialog } from './BotItemRenameDialog'

const BOT = makeTestBot()
const ITEM = { uid: 'item', title: 'Fix import', version: 3 }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function rename(title: string) {
  const onClose = vi.fn()
  render(
    <BotItemRenameDialog
      bot={BOT}
      item={ITEM}
      returnFocusRef={{ current: null }}
      onClose={onClose}
    />
  )
  fireEvent.change(screen.getByRole('textbox', { name: 'Rename item' }), {
    target: { value: title }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  return onClose
}

it('saves the trimmed title against the version it opened with, then closes', async () => {
  const rpc = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({ title: 'Fix the CSV import' })
  vi.spyOn(chatTreeRead, 'request').mockImplementation(() => {})
  const onClose = rename(' Fix the CSV import ')
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(rpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.rename', {
    botId: BOT.id,
    item: 'item',
    title: 'Fix the CSV import',
    expectedVersion: 3
  })
})

it('closes without a write when the title is unchanged', () => {
  const rpc = vi.spyOn(hosts, 'callBotRpc')
  expect(rename('Fix import ')).toHaveBeenCalledOnce()
  expect(rpc).not.toHaveBeenCalled()
})

it('stays open with the typed title when the host refuses', async () => {
  vi.spyOn(hosts, 'callBotRpc').mockRejectedValue(new Error('stale'))
  const onClose = rename('Another title')
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false)
  )
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Another title')
})
