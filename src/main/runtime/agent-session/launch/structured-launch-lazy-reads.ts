import type {
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchSources
} from './structured-launch-context'

/** The first call's arguments decide. */
export function once<A extends unknown[], T>(read: (...args: A) => T): (...args: A) => T {
  let result: { value: T } | null = null
  return (...args) => (result ??= { value: read(...args) }).value
}

/** What a chat held to someone else may do without asking, as its policy says at each read. */
export function sharedChatToolAccess(
  sources: Pick<StructuredAgentLaunchSources, 'confinedSessionPolicy'>,
  sessionId: string
): Pick<
  StructuredAgentLaunchBasis,
  'conversationEditFolder' | 'trustedCommandFolder' | 'shellGuardPolicy'
> {
  const policyNow = () => sources.confinedSessionPolicy?.(sessionId)
  return {
    conversationEditFolder: () => {
      const policy = policyNow()
      return policy?.allowConversationFolderEdits ? policy.cwd : null
    },
    // Only while its owner trusts who is asking.
    trustedCommandFolder: () => {
      const policy = policyNow()
      return policy?.runsTrustedCommands?.() ? policy.cwd : null
    },
    shellGuardPolicy: { actsFor: 'non_owner', tainted: true }
  }
}
