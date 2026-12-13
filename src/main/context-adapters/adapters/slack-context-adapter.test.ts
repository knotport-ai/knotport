import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContextAdapterRegistry } from '../context-adapter-registry'
import { ContextDispatcher } from '../context-dispatcher'
import { ContextIndexDb } from '../context-index-db'
import { ContextVault } from '../context-vault'
import { SlackContextAdapter, type SlackHttpClient } from './slack-context-adapter'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('SlackContextAdapter', () => {
  it('syncs channel and DM messages incrementally into SQLite FTS5', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-slack-adapter-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const requestedUrls: string[] = []
    const httpClient: SlackHttpClient = {
      async request({ url }) {
        requestedUrls.push(url)
        if (url.includes('conversations.list')) {
          return {
            status: 200,
            json: async () => ({
              ok: true,
              channels: [
                { id: 'C01ENG', name: 'engineering' },
                { id: 'D02ALEX', is_im: true, user: 'U_ALEX' }
              ]
            })
          }
        }
        if (url.includes('channel=C01ENG') && !url.includes('oldest=')) {
          return {
            status: 200,
            json: async () => ({
              ok: true,
              messages: [
                { ts: '1765000100.000200', user: 'U_ALICE', text: 'Deploy v2.4 is green.' }
              ]
            })
          }
        }
        if (url.includes('channel=D02ALEX') && !url.includes('oldest=')) {
          return {
            status: 200,
            json: async () => ({
              ok: true,
              messages: [
                {
                  ts: '1765000200.000500',
                  user: 'U_ALEX',
                  text: 'Can you review the release notes?'
                }
              ]
            })
          }
        }
        return { status: 200, json: async () => ({ ok: true, messages: [] }) }
      }
    }

    const adapter = new SlackContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)

    await adapter.connect({ accountId: 'acme-slack', accessToken: 'xoxb-test-token' })
    const syncResult = await registry.syncAccount('slack', 'acme-slack')
    expect(syncResult.indexedCount).toBe(2)
    expect(syncResult.nextCursor).toBe('1765000200.000500')

    const channelMsg = db.getItem('slack:acme-slack:C01ENG:1765000100.000200')
    expect(channelMsg?.kind).toBe('message')
    expect(channelMsg?.title).toContain('#engineering')

    const dmMsg = db.getItem('slack:acme-slack:D02ALEX:1765000200.000500')
    expect(dmMsg?.kind).toBe('message')
    expect(dmMsg?.title).toContain('DM U_ALEX')

    const hits = db.search({ query: 'release notes', connectorIds: ['slack'] })
    expect(hits).toHaveLength(1)

    await registry.syncAccount('slack', 'acme-slack')
    expect(requestedUrls.some((u) => u.includes('oldest=1765000200.000500'))).toBe(true)

    db.close()
  })

  it('executes post_message and reply_thread through ContextDispatcher', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-slack-write-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const payloads: Record<string, unknown>[] = []
    const httpClient: SlackHttpClient = {
      async request({ body }) {
        if (body) {
          payloads.push(body)
        }
        return {
          status: 200,
          json: async () => ({
            ok: true,
            channel: String(body?.channel ?? 'C01ENG'),
            ts: '1765000999.000100'
          })
        }
      }
    }

    const adapter = new SlackContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)
    const dispatcher = new ContextDispatcher(db, registry)

    await adapter.connect({ accountId: 'acme-slack', accessToken: 'xoxb-test-token' })
    db.setBotPermission('bot-1', 'slack', 'auto_write')

    const postRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'slack',
        accountId: 'acme-slack',
        action: 'post_message',
        payload: { channel: 'C01ENG', text: 'Build succeeded.' }
      }
    })
    expect(postRes.status).toBe('executed')

    const replyRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'slack',
        accountId: 'acme-slack',
        action: 'reply_thread',
        payload: { channel: 'C01ENG', threadTs: '1765000100.000200', text: 'Following up.' }
      }
    })
    expect(replyRes.status).toBe('executed')
    expect(payloads[1]).toEqual({
      channel: 'C01ENG',
      thread_ts: '1765000100.000200',
      text: 'Following up.'
    })

    db.close()
  })
})
