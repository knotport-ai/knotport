// Each owned bot's model policy per conversation, kept on this computer only: one file beside the
// profile, never in the bot record (which reaches the owner's other devices and, in part, teammates),
// never sent to a conversation's server or read by its members.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'
import {
  BotConversationModelPolicySchema,
  INHERIT_BOT_MODEL_POLICY,
  type BotConversationModelPolicy
} from '../../shared/bots/bot-model-chain'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'

export function botModelPolicyStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-conversation-model-policies.json')
}

export type BotModelPolicyStoreIo = {
  read: () => string | null
  write: (text: string) => void
}

/** The path resolves on first use: the runtime is built before the profile directory is known. */
export function botModelPolicyFileIo(path: () => string): BotModelPolicyStoreIo {
  return {
    read: () => {
      try {
        return readFileSync(path(), 'utf8')
      } catch {
        return null
      }
    },
    write: (text) => writeFileAtomically(path(), text, { mode: 0o600 })
  }
}

// Entries are read one by one, so one this build cannot read is dropped and the rest are kept.
const FileSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    bots: z.record(z.string(), z.record(z.string(), z.unknown()))
  })
)

type Policies = Map<string, Map<string, BotConversationModelPolicy>>

export class BotModelPolicyStore {
  private policies: Policies | null = null

  constructor(private readonly io: BotModelPolicyStoreIo) {}

  private all(): Policies {
    if (this.policies) {
      return this.policies
    }
    const policies: Policies = new Map()
    const text = this.io.read()
    try {
      const file = text ? FileSchema.parse(JSON.parse(text)) : null
      for (const [botId, conversations] of Object.entries(file?.bots ?? {})) {
        const kept = new Map<string, BotConversationModelPolicy>()
        for (const [conversationId, value] of Object.entries(conversations)) {
          const policy = BotConversationModelPolicySchema.safeParse(value)
          if (policy.success && policy.data.mode !== 'inherit') {
            kept.set(conversationId, policy.data)
          }
        }
        if (kept.size > 0) {
          policies.set(botId, kept)
        }
      }
    } catch (error) {
      // Unreadable: every conversation follows its bot again, the owner's default.
      console.warn('[bots] conversation model policies unreadable; following each bot', error)
    }
    this.policies = policies
    return policies
  }

  /** The bot's policy in the conversation; `inherit` when its owner set none. */
  get(botId: string, conversationId: string): BotConversationModelPolicy {
    return this.all().get(botId)?.get(conversationId) ?? INHERIT_BOT_MODEL_POLICY
  }

  /** Every conversation the bot has a policy in other than `inherit`. */
  list(botId: string): Record<string, BotConversationModelPolicy> {
    return Object.fromEntries(this.all().get(botId) ?? [])
  }

  /** Saves the policy; `inherit` removes it, so the conversation follows the bot. */
  set(botId: string, conversationId: string, policy: BotConversationModelPolicy): void {
    const all = this.all()
    const conversations = all.get(botId) ?? new Map<string, BotConversationModelPolicy>()
    if (policy.mode === 'inherit') {
      if (!conversations.delete(conversationId)) {
        return
      }
    } else {
      conversations.set(conversationId, policy)
    }
    if (conversations.size > 0) {
      all.set(botId, conversations)
    } else {
      all.delete(botId)
    }
    this.save()
  }

  /** A deleted bot's policies go with it. */
  forget(botId: string): void {
    if (this.all().delete(botId)) {
      this.save()
    }
  }

  private save(): void {
    const bots = Object.fromEntries(
      [...this.all()].map(([botId, conversations]) => [botId, Object.fromEntries(conversations)])
    )
    this.io.write(`${JSON.stringify({ version: 1, bots }, null, 2)}\n`)
  }
}
