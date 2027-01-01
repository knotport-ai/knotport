import { AccountIdSchema } from '../../shared/conversations/people'
import { botItemsStoreFile } from '../bots/bot-items-input'
import { journalDomainDatabasePath } from '../native-chat/agent-session-journal/database/journal-host-database'
import { chatStoreDatabasePath } from '../people/chat/chat-store-ops'
import { orchestrationDbFile } from '../runtime/orchestration/db/orchestration-db-file'
import type { RhythmSourceFiles } from './rhythm-sources'

/** Where one profile keeps what its owner's rhythm is read from. */
export function rhythmSourceFiles(input: {
  profile: string
  userData: string
  /** The account whose own messages in people's chats count, when it is signed in to one. */
  account: string | null
}): RhythmSourceFiles {
  const { profile, userData } = input
  const account = AccountIdSchema.safeParse(input.account)
  return {
    journal: journalDomainDatabasePath(profile),
    items: botItemsStoreFile(profile),
    orchestration: orchestrationDbFile(userData),
    people: account.success
      ? { path: chatStoreDatabasePath(profile, account.data), accountId: account.data }
      : null
  }
}
