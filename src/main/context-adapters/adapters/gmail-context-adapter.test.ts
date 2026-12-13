import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextVault } from '../context-vault'
import { GmailContextAdapter, type GmailHttpClient } from './gmail-context-adapter'

describe('GmailContextAdapter', () => {
  let tempDir: string
  let vault: ContextVault

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'knotport-gmail-adapter-'))
    vault = new ContextVault({ rootDir: tempDir, cipher: null, allowPlaintextFallback: true })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('performs initial and incremental history sync into normalized email ContextItems', async () => {
    const bodyBase64 = Buffer.from('Please review the Q4 launch plan.', 'utf-8').toString(
      'base64url'
    )

    const requestMock = vi.fn(async ({ url }: { url: string }) => {
      if (url.endsWith('/profile')) {
        return {
          status: 200,
          json: async () => ({ emailAddress: 'owner@acme.dev', historyId: '500' })
        }
      }
      if (url.includes('/messages?maxResults=')) {
        return {
          status: 200,
          json: async () => ({ messages: [{ id: 'msg-1', threadId: 'thr-1' }] })
        }
      }
      if (url.includes('/history?')) {
        return {
          status: 200,
          json: async () => ({
            historyId: '505',
            history: [{ messagesAdded: [{ message: { id: 'msg-2', threadId: 'thr-2' } }] }]
          })
        }
      }
      if (url.includes('/messages/msg-1')) {
        return {
          status: 200,
          json: async () => ({
            id: 'msg-1',
            threadId: 'thr-1',
            snippet: 'Initial snippet',
            internalDate: '1700000000000',
            payload: {
              headers: [
                { name: 'Subject', value: 'Q4 Launch Plan' },
                { name: 'From', value: 'alice@acme.dev' },
                { name: 'To', value: 'owner@acme.dev' }
              ],
              body: { data: bodyBase64 }
            }
          })
        }
      }
      if (url.includes('/messages/msg-2')) {
        return {
          status: 200,
          json: async () => ({
            id: 'msg-2',
            threadId: 'thr-2',
            snippet: 'Follow-up snippet',
            internalDate: '1700000100000',
            payload: {
              headers: [
                { name: 'Subject', value: 'Follow-up' },
                { name: 'From', value: 'bob@acme.dev' },
                { name: 'To', value: 'owner@acme.dev' }
              ],
              body: { data: bodyBase64 }
            }
          })
        }
      }
      return { status: 404, json: async () => ({}) }
    })

    const httpClient: GmailHttpClient = { request: requestMock }
    const adapter = new GmailContextAdapter({ vault, httpClient })

    await adapter.connect({
      accountId: 'owner@acme.dev',
      accessToken: 'tok-secret-123'
    })

    const initial = await adapter.syncIncremental('owner@acme.dev', null)
    expect(initial.nextCursor).toBe('500')
    expect(initial.items).toHaveLength(1)
    expect(initial.items[0]).toMatchObject({
      id: 'gmail:owner@acme.dev:msg-1',
      connectorId: 'gmail',
      kind: 'email',
      title: 'Q4 Launch Plan',
      body: 'Please review the Q4 launch plan.',
      authors: ['alice@acme.dev']
    })

    const delta = await adapter.syncIncremental('owner@acme.dev', initial.nextCursor)
    expect(delta.nextCursor).toBe('505')
    expect(delta.items).toHaveLength(1)
    expect(delta.items[0]?.id).toBe('gmail:owner@acme.dev:msg-2')
  })

  it('executes send_email, create_draft, and archive_thread write actions', async () => {
    const requestMock = vi.fn(async ({ url }: { url: string }) => {
      if (url.endsWith('/messages/send')) {
        return { status: 200, json: async () => ({ id: 'sent-9', threadId: 'thr-9' }) }
      }
      if (url.endsWith('/drafts')) {
        return {
          status: 200,
          json: async () => ({ id: 'draft-4', message: { id: 'msg-draft-4' } })
        }
      }
      if (url.endsWith('/threads/thr-9/modify')) {
        return { status: 200, json: async () => ({ id: 'thr-9' }) }
      }
      return { status: 404, json: async () => ({}) }
    })

    const adapter = new GmailContextAdapter({ vault, httpClient: { request: requestMock } })
    await adapter.connect({ accountId: 'owner@acme.dev', accessToken: 'tok-secret-123' })

    const sent = await adapter.executeWrite('owner@acme.dev', {
      connectorId: 'gmail',
      action: 'send_email',
      payload: { to: 'alice@acme.dev', subject: 'Hello', body: 'Hi Alice' }
    })
    expect(sent.ok).toBe(true)
    expect(sent.data).toMatchObject({ messageId: 'sent-9' })

    const draft = await adapter.executeWrite('owner@acme.dev', {
      connectorId: 'gmail',
      action: 'create_draft',
      payload: { to: 'alice@acme.dev', subject: 'Draft', body: 'WIP' }
    })
    expect(draft.ok).toBe(true)
    expect(draft.data).toMatchObject({ draftId: 'draft-4' })

    const archived = await adapter.executeWrite('owner@acme.dev', {
      connectorId: 'gmail',
      action: 'archive_thread',
      payload: { threadId: 'thr-9' }
    })
    expect(archived.ok).toBe(true)
    expect(archived.data).toMatchObject({ threadId: 'thr-9', archived: true })
  })
})
