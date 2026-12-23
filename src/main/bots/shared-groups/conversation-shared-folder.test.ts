import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conversationScopesRootFolder } from '../../conversations/conversation-scope'
import { resolveAuthorizedPath } from '../../ipc/filesystem/access/filesystem-auth'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { hardensNonOwnerTurns } from '../../security/ordinary-owner-authority'
import { isConversationFolderEdit } from './conversation-folder-edit'
import { prepareConversationSharedFolder } from './conversation-shared-folder'
import { resolveConversationSandboxCwd } from './non-owner-tool-policy'

vi.mock('../../security/ordinary-owner-authority', { spy: true })
vi.mock('../../persistence/loading-store/user-data-path', { spy: true })

const CONVERSATION = '0193a600-1122-7000-8abc-001122334499'

describe('the shared folder of a conversation', () => {
  let root = ''
  let scopeDir = ''

  beforeEach(async () => {
    vi.mocked(hardensNonOwnerTurns).mockReturnValue(false)
    root = await realpath(await mkdtemp(join(tmpdir(), 'conversation-shared-')))
    scopeDir = join(root, 'scope')
    await mkdir(join(scopeDir, 'files'), { recursive: true })
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  const prepare = () =>
    prepareConversationSharedFolder({ conversationId: CONVERSATION, scopeDir, sandboxRoot: root })

  it('is the folder a member’s turn starts in, so it can change what the owner’s turn made', async () => {
    const folder = await prepare()
    expect(folder).toBe(resolveConversationSandboxCwd(CONVERSATION, root))
    await writeFile(join(folder!, 'report.md'), '# Report\n')
    expect(
      await isConversationFolderEdit('Edit', { file_path: join(folder!, 'report.md') }, folder!)
    ).toBe(true)
    expect(await readFile(join(scopeDir, 'shared', 'report.md'), 'utf8')).toBe('# Report\n')
  })

  it('leaves the owner’s own files folder out of a member’s reach', async () => {
    const folder = await prepare()
    const own = join(scopeDir, 'files', 'private.md')
    expect(await isConversationFolderEdit('Edit', { file_path: own }, folder!)).toBe(false)
  })

  it('opens from the owner’s folder for the chat, and leads nowhere else', async () => {
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    vi.mocked(getCanonicalUserDataPath).mockReturnValue(join(root, 'profile'))
    const ownDir = join(conversationScopesRootFolder(), 'chat')
    await mkdir(ownDir, { recursive: true })
    const folder = await prepareConversationSharedFolder({
      conversationId: CONVERSATION,
      scopeDir: ownDir
    })
    await writeFile(join(folder!, 'report.md'), '# Report\n')
    await writeFile(join(root, 'secret'), 'secret')
    await symlink(join(root, 'secret'), join(folder!, 'link'))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: authorization reads only these members.
    const store = { getRepos: () => [], getSettings: () => ({}) } as unknown as RuntimeStore
    await expect(resolveAuthorizedPath(join(ownDir, 'shared', 'report.md'), store)).resolves.toBe(
      join(folder!, 'report.md')
    )
    await expect(resolveAuthorizedPath(join(ownDir, 'shared', 'link'), store)).rejects.toThrow(
      'Access denied'
    )
  })

  it('can be prepared again for every turn', async () => {
    expect(await prepare()).toBe(await prepare())
  })

  it('is not offered where other people’s turns have no file tools', async () => {
    vi.mocked(hardensNonOwnerTurns).mockReturnValue(true)
    expect(await prepare()).toBeNull()
  })
})
