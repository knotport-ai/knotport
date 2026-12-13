// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { resolveTurnToolPolicy } from '../bots/shared-groups/non-owner-tool-policy'
import { buildSharedConversationTurnPrompt } from '../bots/shared-groups/shared-group-bot-turn-prompt'
import {
  conversationScopesRootFolder,
  ensureConversationScope,
  readConversationScopeMemory,
  sanitizeConversationScopeId
} from './conversation-scope'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-conv-scope-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('conversation-scope provisioning and memory injection', () => {
  it('uses ~/.knotport/conversations for standard profiles and isolates custom userData profiles', () => {
    const appData = join('/Users', 'dev', 'Library', 'Application Support')
    const home = join('/Users', 'dev')
    expect(
      conversationScopesRootFolder({
        userData: join(appData, 'knotport-dev'),
        appData,
        home
      })
    ).toBe(join(home, '.knotport', 'conversations'))

    const isolatedUserData = join('/tmp', 'preview-profile-123')
    expect(
      conversationScopesRootFolder({
        userData: isolatedUserData,
        appData,
        home
      })
    ).toBe(join(isolatedUserData, 'conversations'))
  })

  it('sanitizes unsafe scope ids and never permits path traversal', () => {
    const traversal = sanitizeConversationScopeId('../../etc/passwd')
    expect(traversal).not.toContain('..')
    expect(traversal).not.toContain('/')
    expect(traversal).not.toContain('\\')
    expect(sanitizeConversationScopeId('acct_alice-123')).toBe('acct_alice-123')
  })

  it('lazily creates MEMORY.md, memory/, and files/ without overwriting existing memory', async () => {
    const root = makeTempDir()
    const scope = await ensureConversationScope({
      kind: 'people',
      scopeId: 'acct_riya',
      title: 'Riya Patel',
      root
    })

    expect(scope.scopeKey).toBe('people-acct_riya')
    expect(scope.scopeDir).toBe(join(root, 'people-acct_riya'))
    expect(scope.memoryFilePath).toBe(join(scope.scopeDir, 'MEMORY.md'))
    expect(scope.memoryDir).toBe(join(scope.scopeDir, 'memory'))
    expect(scope.filesDir).toBe(join(scope.scopeDir, 'files'))

    const seeded = readFileSync(scope.memoryFilePath, 'utf8')
    expect(seeded).toContain('# Memory — Riya Patel')

    writeFileSync(scope.memoryFilePath, '# Memory — Riya Patel\n\n- Prefers concise summaries.\n')
    await ensureConversationScope({
      kind: 'people',
      scopeId: 'acct_riya',
      title: 'Riya Patel',
      root
    })
    expect(await readConversationScopeMemory(scope.memoryFilePath)).toContain(
      'Prefers concise summaries.'
    )
  })

  it('injects scoped memory context for owner turns and withholds local paths on confined non-owner turns', async () => {
    const root = makeTempDir()
    const scope = await ensureConversationScope({
      kind: 'group',
      scopeId: '0193a600-1122-7000-8abc-001122334499',
      title: 'Design Review',
      root
    })
    writeFileSync(scope.memoryFilePath, '# Memory — Design Review\n\n- Ship v2 on Friday.\n')
    const existingMemory = await readConversationScopeMemory(scope.memoryFilePath)

    const ownerAccountId = AccountIdSchema.parse('acct_owner')
    const peerAccountId = AccountIdSchema.parse('acct_peer')
    const baseIdentity = {
      conversation_id: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
      trigger_message_id: ServerMessageIdSchema.parse('0193a600-1122-7000-8abc-001122334400'),
      trigger_message_sequence: 1,
      bot_id: BotIdSchema.parse('bot_alpha'),
      owner_account_id: ownerAccountId,
      requester_account_id: ownerAccountId,
      requester_display_name: 'Owner',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'mention' as const,
      joined_in: false
    }

    const ownerPolicy = resolveTurnToolPolicy(baseIdentity, { ownerCwd: '/tmp/bot' })
    const ownerPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'group',
      conversationTitle: 'Design Review',
      botName: 'Alpha',
      frozenIdentity: baseIdentity,
      policy: ownerPolicy,
      triggerText: '@Alpha status?',
      recentMessages: [],
      memoryScope: {
        scopeDir: scope.scopeDir,
        memoryFilePath: scope.memoryFilePath,
        filesDir: scope.filesDir,
        existingMemory
      }
    })
    expect(ownerPrompt).toContain('<conversation_memory_scope>')
    expect(ownerPrompt).toContain(`scope_dir: ${scope.scopeDir}`)
    expect(ownerPrompt).toContain(`memory_file: ${scope.memoryFilePath}`)
    expect(ownerPrompt).toContain('Ship v2 on Friday.')

    const nonOwnerIdentity = {
      ...baseIdentity,
      requester_account_id: peerAccountId,
      requester_display_name: 'Peer',
      is_owner_request: false
    }
    const confinedPolicy = resolveTurnToolPolicy(nonOwnerIdentity, { ownerCwd: '/tmp/bot' })
    const confinedPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'group',
      conversationTitle: 'Design Review',
      botName: 'Alpha',
      frozenIdentity: nonOwnerIdentity,
      policy: confinedPolicy,
      triggerText: '@Alpha status?',
      recentMessages: [],
      memoryScope: {
        scopeDir: scope.scopeDir,
        memoryFilePath: scope.memoryFilePath,
        filesDir: scope.filesDir,
        existingMemory
      }
    })
    expect(confinedPrompt).not.toContain('<conversation_memory_scope>')
    expect(confinedPrompt).not.toContain(scope.scopeDir)
  })
})
