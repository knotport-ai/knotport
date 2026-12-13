import type { AccountId } from '../../shared/conversations/people'
import type { AttachedDesktopOwner } from './desktop-owner-window'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect, vi } from 'vitest'
import {
  CHAT_IPC_CHANNELS as chat,
  ClientMessageIdSchema,
  type ChatResult,
  type ChatSnapshot,
  type DirectConversationView,
  type MessageMentionView,
  type MessageView
} from '../../shared/conversations/chat-view'

type Window = { invoke<T>(channel: string, input?: unknown): Promise<T> }

export type HeldConversationRead = {
  path: string
  reached: () => void
  release: Promise<void>
}

export async function expectFixtureReply(options: {
  window: Window
  conversationId: string
  groupChat: boolean
  mentions: readonly MessageMentionView[] | undefined
  text: string
  count: number
  turns: string[]
}): Promise<void> {
  const { window, conversationId, groupChat, mentions, text, count, turns } = options
  const request = {
    conversationId,
    clientId: ClientMessageIdSchema.parse(randomUUID()),
    text,
    mentions
  }
  const mention = mentions?.find((item) => item.kind === 'bot')
  expect(await window.invoke(chat.send, request)).toMatchObject({ ok: true })
  expect(await window.invoke(chat.send, request)).toMatchObject({ ok: true })
  await vi.waitFor(
    async () => {
      const result = await window.invoke<ChatResult<{ messages: MessageView[] }>>(
        groupChat ? chat.groupHistory : chat.history,
        { conversationId }
      )
      const messages = result.ok ? result.value.messages : []
      const trigger = messages.find((message) => message.clientId === request.clientId)
      expect(trigger?.serverId).toBeTruthy()
      const replies = messages.filter((message) => message.kind === 'bot_reply')
      expect(turns.filter((turn) => turn.endsWith(conversationId))).toHaveLength(count)
      expect(replies).toHaveLength(count)
      expect(
        replies.filter((reply) => reply.metadata?.answers_message_id === trigger?.serverId)
      ).toEqual([
        expect.objectContaining({
          conversationId,
          senderBotId: mention?.botId,
          body: 'Fixture Bot reply'
        })
      ])
    },
    { timeout: 8_000, interval: 300 }
  )
  expect(turns.filter((turn) => turn.endsWith(conversationId))).toHaveLength(count)
}

export async function expectLateSendDenied(options: {
  window: Window
  conversationId: string
  text: string
  posted: string[]
  hold(read: HeldConversationRead): void
  detach(): Promise<unknown>
}): Promise<void> {
  const { window, conversationId, text, posted } = options
  const reached = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const path = `/v2/chat/conversations/${conversationId}`
  const sent = () => posted.filter((entry) => entry === `${path}/messages`).length
  const before = sent()
  options.hold({ path, reached: reached.resolve, release: release.promise })
  const pending = window.invoke(chat.send, {
    conversationId,
    clientId: ClientMessageIdSchema.parse(randomUUID()),
    text
  })
  const denied = expect(pending).rejects.toThrow('unavailable')
  try {
    await reached.promise
    await options.detach()
  } finally {
    release.resolve()
  }
  await denied
  expect(sent()).toBe(before)
}

export async function approveFixtureBrowser(options: {
  url: string
  issuer?: string
  actor: 'a' | 'b' | 'c'
  cancelled: boolean
}): Promise<{ response: Promise<Response> }> {
  const { issuer } = options
  const expected = new URL(options.url)
  const redirectValue = expected.searchParams.get('redirect_uri')
  const challenge = expected.searchParams.get('code_challenge')
  const state = expected.searchParams.get('state')
  if (
    !issuer ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(issuer) ||
    !redirectValue ||
    !challenge ||
    !state
  ) {
    throw new Error('Unexpected disposable sign-in endpoint')
  }
  const redirect = new URL(redirectValue)
  if (redirect.hostname !== '127.0.0.1') {
    throw new Error('Unexpected disposable callback')
  }
  const wrong = new URL(redirect)
  wrong.searchParams.set('state', 'stray')
  wrong.searchParams.set('code', 'stray')
  expect((await fetch(wrong)).status).toBe(400)
  redirect.searchParams.set('state', state)
  if (options.cancelled) {
    redirect.searchParams.set('error', 'access_denied')
  } else {
    const issued = await fetch(issuer, {
      method: 'POST',
      body: JSON.stringify({ challenge, redirect: redirectValue, actor: options.actor })
    })
    expect(issued.ok).toBe(true)
    const code: unknown = await issued.json()
    if (typeof code !== 'string') {
      throw new Error('Missing disposable browser code')
    }
    redirect.searchParams.set('code', code)
  }
  return { response: fetch(redirect) }
}

export async function disposableFixturePaths(fixturePath: string | undefined) {
  if (!fixturePath) {
    throw new Error('Missing disposable attachment fixture')
  }
  const file = await realpath(fixturePath)
  const root = dirname(file)
  if (
    !/^\/(?:private\/)?tmp\/kp116-live-attachment\.[A-Za-z0-9_-]+\/authority$/.test(root) ||
    basename(file) !== 'fixture-http.json'
  ) {
    throw new Error('Expected a private disposable attachment fixture')
  }
  const codesFile = join(root, 'fixture-codes.json')
  const key = join(root, 'fixture-owner.key')
  for (const path of [file, codesFile, key]) {
    const info = await stat(path)
    if (
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      (await realpath(path)) !== path
    ) {
      throw new Error('Expected a private disposable fixture file')
    }
  }
  return { file, root, codesFile, key }
}

export async function expectReopenedBotList(
  connection: AttachedDesktopOwner,
  restart: () => Promise<AttachedDesktopOwner>,
  ids: readonly string[]
): Promise<() => void> {
  const list = await connection.call('bots.list', undefined)
  expect(list).toMatchObject({
    ok: true,
    result: { bots: ids.map((id) => expect.objectContaining({ id })) }
  })
  connection.close?.()
  const restarted = await restart()
  expect(await restarted.call('bots.list', undefined)).toEqual(list)
  return () => restarted.close?.()
}

export async function readyFixtureChat(window: Window) {
  const result = await window.invoke<ChatSnapshot>(chat.snapshot)
  if (result.status !== 'ready') {
    throw new Error('Fixture chat did not start')
  }
  return result
}

export function monitorFixtureChallenges() {
  let limited = false
  return {
    async fetch(...args: Parameters<typeof fetch>) {
      const response = await fetch(...args)
      limited ||= response.status === 429
      return response
    },
    rethrow(error: unknown): never {
      if (limited) {
        throw new Error('Disposable Bot host challenge limit reached', { cause: error })
      }
      throw error
    }
  }
}

export async function verifySharedPrimaryDm<T extends Window>(
  preview: T | undefined,
  open: (window: T) => Promise<{ id: string }>,
  primaryId: string,
  secondaryId: string,
  originalBotIds: readonly string[]
): Promise<void> {
  if (preview) {
    expect((await open(preview)).id).toBe(primaryId)
    await expect(preview.invoke(chat.history, { conversationId: secondaryId })).rejects.toThrow()
    expect((await readyFixtureChat(preview)).botDirectory?.registeredLocalIds).toEqual(
      originalBotIds
    )
  }
}

export async function openFixtureDm(window: Window, person: AccountId) {
  const result = await window.invoke<ChatResult<DirectConversationView>>(chat.open, { person })
  if (!result.ok) {
    throw new Error('Fixture DM did not open')
  }
  return result.value
}

export async function expectOriginalRoster(
  window: Window & { close(): void },
  expected: readonly string[],
  reopen?: () => Promise<Window>
): Promise<void> {
  expect((await readyFixtureChat(window)).botDirectory?.registeredLocalIds).toEqual(expected)
  if (reopen) {
    window.close()
    expect((await readyFixtureChat(await reopen())).botDirectory?.registeredLocalIds).toEqual(
      expected
    )
  }
}
