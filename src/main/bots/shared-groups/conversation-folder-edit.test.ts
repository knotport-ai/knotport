import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudePromptRegistry } from '../../claude/structured/permissions/claude-prompt-registry'
import { claudeLaunchPermissions } from '../../claude/structured/permissions/claude-structured-inbound-control'
import { codexTurnPermission } from '../../codex/structured/turns/codex-structured-turn-permission'
import { isConversationFolderEdit } from './conversation-folder-edit'

let base = ''
let folder = ''
let ownerHome = ''

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'conversation-folder-'))
  folder = join(base, 'conversation')
  ownerHome = join(base, 'owner')
  await Promise.all([mkdir(folder), mkdir(ownerHome)])
  await writeFile(join(ownerHome, 'secret.txt'), 'x')
})
afterEach(() => rm(base, { recursive: true, force: true }))

const edits = (path: string, tool = 'Write') =>
  isConversationFolderEdit(
    tool,
    { [tool === 'NotebookEdit' ? 'notebook_path' : 'file_path']: path },
    folder
  )

describe('isConversationFolderEdit', () => {
  it('lets results be created and edited anywhere in the conversation’s own folder', async () => {
    expect(await edits(join(folder, 'report.md'))).toBe(true)
    expect(await edits(join(folder, 'charts/2026/plot.svg'))).toBe(true)
    expect(await edits('notes.txt', 'Edit')).toBe(true)
    expect(await edits(join(folder, 'study.ipynb'), 'NotebookEdit')).toBe(true)
  })

  it('never covers a file outside it, however it is named', async () => {
    await symlink(ownerHome, join(folder, 'link'))
    await symlink(join(ownerHome, 'secret.txt'), join(folder, 'file-link'))
    for (const path of [
      join(ownerHome, 'secret.txt'),
      join(folder, '../owner/new.txt'),
      '../owner/new.txt',
      `${folder}-other/file.txt`,
      join(folder, 'link/new.txt'),
      join(folder, 'file-link'),
      '~/.ssh/authorized_keys',
      folder
    ]) {
      expect(await edits(path), path).toBe(false)
    }
  })

  it('leaves settings and standing instructions, and every other tool, to the owner', async () => {
    for (const path of [
      '.claude/settings.json',
      '.mcp.json',
      'sub/.git/hooks/pre-commit',
      'CLAUDE.md',
      'agents.md'
    ]) {
      expect(await edits(join(folder, path)), path).toBe(false)
    }
    expect(await edits(join(folder, 'a.txt'), 'Bash')).toBe(false)
    expect(await edits(join(folder, 'a.txt'), 'mcp__files__write')).toBe(false)
  })
})

describe('a Claude chat held to someone else', () => {
  function permissions(conversationEditFolder: () => string | null) {
    const emit = vi.fn()
    const { handlers } = claudeLaunchPermissions(
      { sessionId: 'member-1-confined-abc', prompts: new ClaudePromptRegistry(), emit },
      {
        options: {},
        providerSessionId: 'p1',
        readOnly: null,
        confined: true,
        conversationEditFolder
      }
    )
    return {
      emit,
      ask: (tool: string, input: Record<string, unknown>, id: string) =>
        handlers.canUseTool!(tool, input, {
          signal: new AbortController().signal,
          toolUseID: id,
          requestId: id
        })
    }
  }

  it('writes its result without a card, and still asks the owner for anything further', async () => {
    const { ask, emit } = permissions(() => folder)
    const input = { file_path: join(folder, 'report.md'), content: 'Done' }
    await expect(ask('Write', input, 't1')).resolves.toMatchObject({
      behavior: 'allow',
      updatedInput: input
    })
    expect(emit).not.toHaveBeenCalled()

    void ask('Write', { file_path: join(ownerHome, 'secret.txt'), content: '' }, 't2')
    void ask('Bash', { command: `cat ${join(ownerHome, 'secret.txt')}` }, 't3')
    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(2))
    expect(emit.mock.calls.map(([event]) => event.type)).toEqual(['prompt', 'prompt'])
  })

  it('asks for every edit from the moment the owner sets the bot to ask', async () => {
    let allowed: string | null = folder
    const { ask, emit } = permissions(() => allowed)
    const input = { file_path: join(folder, 'report.md'), content: 'Done' }
    await expect(ask('Write', input, 't1')).resolves.toMatchObject({ behavior: 'allow' })
    allowed = null
    void ask('Write', input, 't2')
    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1))
  })
})

describe('a Codex chat held to someone else', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the function sends no request.
  const connection = {} as Parameters<typeof codexTurnPermission>[0]['connection']
  const session = (conversationEditFolder?: () => string | null) => ({
    connection,
    permissions: {
      acquiredMode: 'ask' as const,
      launchSandboxIntact: true,
      cwd: folder,
      ...(conversationEditFolder ? { conversationEditFolder } : {})
    }
  })

  it('may write in that folder alone, with no network, and asks for anything further', () => {
    expect(
      codexTurnPermission(
        session(() => folder),
        'ask',
        'darwin'
      )
    ).toEqual({
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandboxPolicy: {
        type: 'workspaceWrite',
        writableRoots: [folder],
        networkAccess: false,
        excludeTmpdirEnvVar: true,
        excludeSlashTmp: true
      }
    })
  })

  it('stays read-only for the owner’s own Ask, a bot set to ask, and Windows', () => {
    const readOnly = { sandboxPolicy: { type: 'readOnly' } }
    expect(codexTurnPermission(session(), 'ask', 'darwin')).toMatchObject(readOnly)
    expect(
      codexTurnPermission(
        session(() => null),
        'ask',
        'darwin'
      )
    ).toMatchObject(readOnly)
    expect(
      codexTurnPermission(
        session(() => folder),
        'ask',
        'win32'
      )
    ).toMatchObject(readOnly)
  })
})
