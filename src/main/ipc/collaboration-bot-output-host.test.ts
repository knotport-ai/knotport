import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollaborationResult } from '../../shared/conversations/collaboration-wire'
import { getBotOutputProposer } from '../people/collaboration-bot-output-slot'
import { createCollaborationTransfers } from '../people/collaboration-file-transfers'
import { createBotOutputHost } from './collaboration-bot-output-host'

const groupId = '00000000-0000-4000-8000-000000000001'
const missing = { ok: false, error: { code: 'NOT_FOUND', status: 404 } } as const
const group = (changes: Record<string, unknown> = {}): CollaborationResult<unknown> => ({
  ok: true,
  value: {
    spaceId: groupId,
    conversationId: groupId,
    groupId,
    kind: 'group',
    listed: false,
    title: 'Launch',
    description: null,
    role: 'owner',
    permissions: { view: true, comment: true, edit: true, publish: true, run: true, manage: true },
    version: 1,
    archivedAt: null,
    updatedAt: '2026-01-01T00:00:00Z',
    ...changes
  }
})

let folder = ''
let sourcePath = ''

function setup(answers: Record<'get' | 'ensure', CollaborationResult<unknown>>) {
  const call = vi.fn<Parameters<typeof createBotOutputHost>[0]['call']>(async (_auth, route) =>
    route.method === 'GET' ? answers.get : answers.ensure
  )
  const host = createBotOutputHost({
    call,
    withAuth: async (run) => ({
      status: 'ok',
      value: await run({ baseUrl: 'https://example.test', accessToken: 'fixture-auth' })
    }),
    account: () => 'acct_test_1',
    transfers: createCollaborationTransfers({
      fetch: vi.fn(),
      cacheRoot: () => folder,
      chooseSavePath: vi.fn(),
      openPath: vi.fn()
    }),
    stagingRoot: () => path.join(folder, 'staged'),
    broadcast: () => {}
  })
  const propose = (directWith?: string) =>
    getBotOutputProposer()?.propose({
      spaceId: groupId,
      directWith,
      botId: 'bot-1',
      botName: 'Spec Editor',
      sourcePath
    })
  return { call, host, propose }
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'bot-output-host-'))
  sourcePath = path.join(folder, 'report.md')
  await writeFile(sourcePath, '# Report')
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('a bot offering a file to its group', () => {
  it('works in a group where nothing has been shared yet', async () => {
    const { call, propose } = setup({ get: missing, ensure: group() })
    await expect(propose()).resolves.toMatchObject({
      spaceId: groupId,
      spaceTitle: 'Launch',
      name: 'report.md',
      state: 'pending'
    })
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      path: '/spaces/from-group/:conversationId'
    })
    expect(call.mock.calls[1]?.[2]).toEqual({
      conversationId: groupId,
      operationId: expect.any(String)
    })
  })

  it('works in a 1:1 chat, named after the other person', async () => {
    const direct = group({ kind: 'direct', groupId: null, title: 'Direct conversation' })
    const { call, propose } = setup({ get: missing, ensure: direct })
    await expect(propose('Sam')).resolves.toMatchObject({ spaceTitle: 'Sam', state: 'pending' })
    expect(call.mock.calls[1]?.[1]).toMatchObject({ path: '/spaces/from-direct/:conversationId' })
    // A chat of the other kind under the same id is never posted to.
    await expect(setup({ get: direct, ensure: direct }).propose()).rejects.toThrow('open group')
  })

  it('leaves a group that already shares files as it is', async () => {
    const { call, propose } = setup({ get: group(), ensure: missing })
    await expect(propose()).resolves.toMatchObject({ state: 'pending' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the group is out of reach', missing, missing, 2],
    [
      'the server refuses',
      { ok: false, error: { code: 'FORBIDDEN', status: 403 } } as const,
      group(),
      1
    ],
    ['the group is closed', group({ archivedAt: '2026-01-02T00:00:00Z' }), group(), 1]
  ])('stops when %s', async (_case, get, ensure, calls) => {
    const { call, propose } = setup({ get, ensure })
    await expect(propose()).rejects.toThrow('That conversation is not an open group.')
    expect(call).toHaveBeenCalledTimes(calls)
  })

  it('stops when the owner may only read', async () => {
    const permissions = {
      view: true,
      comment: true,
      edit: false,
      publish: false,
      run: false,
      manage: false
    }
    const { propose } = setup({ get: missing, ensure: group({ permissions }) })
    await expect(propose()).rejects.toThrow('The bot owner cannot publish files in that group.')
  })

  it('stops offering once the host is gone', () => {
    setup({ get: group(), ensure: group() }).host.dispose()
    expect(getBotOutputProposer()).toBeNull()
  })
})
