import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  COLLABORATION_CHANGED_CHANNEL,
  COLLABORATION_REQUEST_CHANNEL
} from '../../shared/conversations/collaboration-wire'
import { AccountIdSchema } from '../../shared/conversations/people'
import type { WithSyncAuth } from '../people/people-account-ops'
import { registerCollaborationHandlers } from './collaboration'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  send: vi.fn(),
  call: vi.fn(),
  clearAccountCache: vi.fn(async () => {}),
  revalidate: vi.fn(async () => {})
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: mocks.send } }] },
  dialog: {},
  shell: {},
  webContents: {},
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) =>
      mocks.handlers.set(channel, handler)
  }
}))
vi.mock('./ui', () => ({
  isTrustedUIRenderer: () => true,
  isTrustedUIRendererMainFrame: () => true
}))
vi.mock('../network/main-session-fetch', () => ({ mainSessionFetch: vi.fn() }))
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => '/tmp/unused'
}))
vi.mock('../people/collaboration-workspace-request', () => ({
  runScopedWorkspaceRequest: vi.fn()
}))
vi.mock('./collaboration-local-files', () => ({
  CollaborationLocalFiles: class {
    clear(): void {}
    handleStageOperation(): null {
      return null
    }
  }
}))
vi.mock('./collaboration-bot-output-host', () => ({
  botOutputStagingRoot: () => '',
  createBotOutputHost: () => ({ run: async () => null, clear: async () => {} })
}))
vi.mock('./collaboration-documents', () => ({
  registerDocumentIpc: () => ({ accountChanged: () => {}, revalidate: mocks.revalidate })
}))
vi.mock('../people/collaboration-file-transfers', () => ({
  createCollaborationTransfers: () => ({
    clearAccountCache: mocks.clearAccountCache,
    clearCache: async () => {}
  })
}))
vi.mock('../people/collaboration-cloud-client', () => ({
  collaborationCloudClient: () => mocks.call,
  collaborationFailure: (code: string, status: number) => ({ ok: false, error: { code, status } })
}))

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const account = AccountIdSchema.parse('acct_test_1')
const target = { spaceId: uuid(1), documentId: uuid(2) }

function setup() {
  const withAuth: WithSyncAuth = async (call) => ({
    status: 'ok',
    value: await call({ baseUrl: 'https://example.test', accessToken: 'fixture-auth' })
  })
  const collaboration = registerCollaborationHandlers(withAuth, () => account)
  const handler = mocks.handlers.get(COLLABORATION_REQUEST_CHANNEL)
  return {
    collaboration,
    request: (...args: unknown[]) => handler?.({ sender: { id: 1 } }, ...args)
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.call.mockResolvedValue({ ok: true, value: {} })
})

describe('collaboration requests', () => {
  it('refuses a call made for an account that is no longer signed in', async () => {
    const { request } = setup()
    expect(await request('documents.get', target, 'acct_test_2')).toEqual({
      ok: false,
      error: { code: 'ACCOUNT_CHANGED', status: 409 }
    })
    expect(mocks.call).not.toHaveBeenCalled()
    expect(await request('documents.get', target, account)).toMatchObject({ ok: true })
    expect(await request('documents.get', target)).toMatchObject({ ok: true })
  })

  it('announces a new doc, but not each keystroke or cursor move', async () => {
    const { request } = setup()
    const push = {
      ...target,
      operationId: uuid(3),
      updates: [{ updateId: uuid(4), update: 'AAAA' }]
    }
    expect(await request('documents.push', push, account)).toMatchObject({ ok: true })
    const presence = {
      ...target,
      operationId: uuid(5),
      sessionId: uuid(6),
      cursor: null,
      active: true
    }
    expect(await request('documents.publishPresence', presence, account)).toMatchObject({
      ok: true
    })
    expect(mocks.send).not.toHaveBeenCalled()
    const create = { spaceId: uuid(1), title: 'Spec', operationId: uuid(7) }
    expect(await request('documents.create', create, account)).toMatchObject({ ok: true })
    expect(mocks.send).toHaveBeenCalledWith(
      COLLABORATION_CHANGED_CHANNEL,
      expect.objectContaining({ accountId: account })
    )
  })

  it('drops this account’s fetched files and rechecks its docs when a group is lost', () => {
    const { collaboration } = setup()
    collaboration.onSync(account, ['documents'])
    expect(mocks.revalidate).not.toHaveBeenCalled()
    collaboration.onSync(account, ['spaces', 'files', 'documents', 'shares', 'activity'])
    expect(mocks.clearAccountCache).toHaveBeenCalledWith(account)
    expect(mocks.revalidate).toHaveBeenCalledWith(account)
    collaboration.onSync('acct_test_2', ['spaces', 'files'])
    expect(mocks.clearAccountCache).toHaveBeenCalledTimes(1)
  })
})
