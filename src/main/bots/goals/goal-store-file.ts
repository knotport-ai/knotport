import { join } from 'node:path'

/** The goals file, next to bot-items.sqlite in the profile folder. */
export function goalStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-goals.sqlite')
}
