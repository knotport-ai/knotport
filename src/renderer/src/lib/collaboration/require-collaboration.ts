import type { CollaborationResult } from '../../../../shared/conversations/collaboration-wire'

export async function requireCollaboration<T>(
  response: Promise<CollaborationResult<T>>
): Promise<T> {
  const result = await response
  if (!result.ok) {
    throw new Error(result.error.code)
  }
  return result.value
}
