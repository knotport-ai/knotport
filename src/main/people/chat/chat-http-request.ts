import { cancelUnreadResponseBody } from '../../lib/unread-response-body'
import type { MessageFailedBotView } from '../../../shared/conversations/chat-view'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-client'
export class ChatRequestError extends KnotportCloudRequestError {
  constructor(
    statusCode: number,
    errorCode: string | undefined,
    public readonly serverMessage: string | null,
    public readonly bootstrapRequired: boolean,
    public readonly retryAfterSeconds: number | null,
    /** Why the server itself ended the run the request was about. */
    public readonly failureCode?: string,
    /** The mentioned bots a refused message failed on. */
    public readonly failedBots?: readonly MessageFailedBotView[],
    /** Which rule kept a discussion from starting. */
    public readonly discussionReason?: string
  ) {
    super(statusCode, errorCode)
    this.name = 'ChatRequestError'
    if (serverMessage) {
      this.message = serverMessage
    }
  }
}
export const buildQuery = (entries: Record<string, string | number | null | undefined>): string => {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && v !== '') {
      params.set(k, String(v))
    }
  }
  return params.size > 0 ? `?${params.toString()}` : ''
}

export async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}
