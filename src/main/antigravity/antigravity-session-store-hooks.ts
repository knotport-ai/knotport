import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { join } from 'node:path'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AcpLaunchSpec, AcpStoreContext } from '../acp/launch/acp-launch-contract'
import { antigravityKnotportHomeFolder } from './antigravity-agy-knotport-home'
import { savedChatAuthUsesAgyLogin } from './antigravity-chat-route'
import { antigravityUserHome } from './antigravity-chat-user-skills'
import { entry, hasConversation, stageConversation } from './antigravity-session-migration'
import {
  antigravitySessionSlot,
  prepareSlot,
  reserveSlot,
  recoverAntigravitySessionStores,
  stripSlotLogin
} from './antigravity-session-store'

function context(input: AcpStoreContext) {
  const { accountHome, antigravityChatAuth, env } = input
  const userHome = antigravityUserHome(env)
  const managed =
    accountHome &&
    isLegacyAgentSessionAccountHome(accountHome) &&
    antigravityKnotportHomeFolder(accountHome)
      ? accountHome.path
      : undefined
  const home = managed ?? join(userHome, '.gemini')
  const canonical = join(home, managed ? ANTIGRAVITY_ACP_HOME : 'antigravity-cli')
  const google = !antigravityChatAuth || savedChatAuthUsesAgyLogin(antigravityChatAuth)
  return { home, canonical, userHome, google }
}

function launchArgs(input: AcpStoreContext, storage: string[]) {
  const args = input.args.slice(input.prefixArgs.length)
  // Listings still use the managed account's defaults. Replace them for sessions and copies.
  for (const name of ['--gemini-dir', '--app-data-dir']) {
    const index = args.indexOf(name)
    if (index !== -1) {
      args.splice(index, 2)
    }
  }
  return [...input.prefixArgs, ...args, ...storage]
}

export const ANTIGRAVITY_SESSION_STORE_HOOKS = {
  recoverSessionStores: recoverAntigravitySessionStores,
  prepareSessionStore: async (input) => {
    const { dataDirectory, sessionId, resumeNativeId, assertCurrent } = input
    const slot = antigravitySessionSlot(dataDirectory, sessionId)
    const ctx = context(input)
    const { finish, recordChild } = await reserveSlot(slot)
    let staged: Awaited<ReturnType<typeof stageConversation>>
    let settlement: Promise<void> | undefined
    const settle = (action: 'commit' | 'discard') => {
      settlement ??=
        staged?.[action]().catch((error: unknown) => {
          settlement = undefined
          throw error
        }) ?? Promise.resolve()
      return settlement
    }
    const discardMigration = () => settle('discard')
    const release = () =>
      finish(async () => {
        try {
          await discardMigration()
        } finally {
          await stripSlotLogin(slot)
        }
      })
    try {
      assertCurrent()
      await prepareSlot(slot, ctx)
      if (resumeNativeId) {
        staged = await stageConversation(ctx.canonical, slot.store, resumeNativeId, assertCurrent)
      }
      assertCurrent()
      return {
        recordChild,
        args: launchArgs(input, slot.args),
        writableRoot: slot.gemini,
        logDirectory: join(slot.store, 'log'),
        release,
        discardMigration,
        commitMigration: () => settle('commit')
      }
    } catch (error) {
      await release()
      throw error
    }
  },
  prepareCopyStore: async (input) => {
    const { dataDirectory, sessionId, providerSessionId, assertCurrent } = input
    const ctx = context(input)
    const parent = antigravitySessionSlot(dataDirectory, sessionId)
    const slot = antigravitySessionSlot(dataDirectory, randomUUID(), true)
    const { finish, recordChild } = await reserveSlot(slot)
    const cleanup = () =>
      finish(async () => {
        if ((await entry(slot.root))?.isDirectory()) {
          await fs.rm(slot.gemini, { force: true, recursive: true })
        }
      })
    try {
      assertCurrent()
      await prepareSlot(slot, ctx)
      const source = (await hasConversation(parent.store, providerSessionId))
        ? parent.store
        : ctx.canonical
      const staged = await stageConversation(source, slot.store, providerSessionId, assertCurrent)
      if (!staged) {
        throw new Error('Antigravity conversation is unavailable for copying')
      }
      await staged.commit()
      assertCurrent()
      return {
        recordChild,
        args: launchArgs(input, slot.args),
        cleanup,
        finalize: async (id) => {
          if (id === providerSessionId) {
            throw new Error('Antigravity returned the original conversation')
          }
          // Chat forks use the host journal. Only an explicit CLI copy publishes here.
          await fs.mkdir(ctx.canonical, { recursive: true, mode: 0o700 })
          const copy = await stageConversation(slot.store, ctx.canonical, id, assertCurrent, false)
          if (!copy) {
            throw new Error('Antigravity did not produce a unique copy')
          }
          try {
            assertCurrent()
            await copy.commit()
          } catch (error) {
            await copy.discard()
            throw error
          }
        }
      }
    } catch (error) {
      await cleanup()
      throw error
    }
  }
} satisfies Pick<AcpLaunchSpec, 'prepareSessionStore' | 'prepareCopyStore' | 'recoverSessionStores'>
