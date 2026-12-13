import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { WindowRepresentationChange } from '../bots/shared-groups/bot-host-window-registration'
import type { VerifiedDesktopWindowSignIn } from './desktop-window-authority'

const lineage = ({ accountId, deviceId, appSignInId }: VerifiedDesktopWindowSignIn) =>
  JSON.stringify([accountId, deviceId, appSignInId])
const unavailable = () => new Error('The Bot window sign-in authorization is unavailable')

export function createDesktopWindowRepresentations(
  registration: Pick<BotHostRegistration, 'changeWindowRepresentation'>
) {
  const withdrawn = new Set<string>()
  const changing = new Set<string>()
  const watchers = new Map<string, Set<() => void>>()
  const withdraw = (signIn: VerifiedDesktopWindowSignIn) => {
    const key = lineage(signIn)
    withdrawn.add(key)
    for (const revoke of watchers.get(key) ?? []) {
      revoke()
    }
  }
  return {
    withdraw,
    permits: (signIn: VerifiedDesktopWindowSignIn) => !withdrawn.has(lineage(signIn)),
    watch(signIn: VerifiedDesktopWindowSignIn, revoke: () => void): () => void {
      const key = lineage(signIn)
      const listeners = watchers.get(key) ?? new Set<() => void>()
      listeners.add(revoke)
      watchers.set(key, listeners)
      return () => {
        listeners.delete(revoke)
        if (listeners.size === 0) {
          watchers.delete(key)
        }
      }
    },
    async change(
      operation: WindowRepresentationChange,
      hostKeyId: string,
      currentSignIn: () => VerifiedDesktopWindowSignIn | null
    ): Promise<string | undefined> {
      const used = currentSignIn()
      if (!used) {
        throw unavailable()
      }
      const key = lineage(used)
      const isCurrent = () => {
        const current = currentSignIn()
        return (
          current !== null &&
          current.binding === used.binding &&
          lineage(current) === key &&
          current.auth.baseUrl === used.auth.baseUrl &&
          current.auth.accessToken === used.auth.accessToken &&
          current.accessTokenExpiresAt === used.accessTokenExpiresAt &&
          used.accessTokenExpiresAt > Date.now()
        )
      }
      if (changing.has(key) || (operation === 'attach' && withdrawn.has(key)) || !isCurrent()) {
        throw unavailable()
      }
      changing.add(key)
      try {
        if (operation === 'detach') {
          withdraw(used)
        }
        const { accountId, deviceId, appSignInId } = used
        return await registration.changeWindowRepresentation(
          used.auth,
          { accountId, deviceId, appSignInId, hostKeyId },
          operation,
          isCurrent
        )
      } finally {
        changing.delete(key)
      }
    }
  }
}

export type DesktopWindowRepresentations = ReturnType<typeof createDesktopWindowRepresentations>
