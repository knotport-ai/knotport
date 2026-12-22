// The connector writes waiting on the owner that a bot's Needs you lists: its own, and on the
// Superagent the external agents'.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  answerPhoneWriteApproval,
  readPhoneWriteApprovals,
  type PhoneWriteApproval
} from './phone-write-approval-operations'

export type PhoneWriteApprovals = {
  requests: readonly PhoneWriteApproval[]
  deciding: boolean
  /** Resolves whether the host settled it; a toast says how an approved write ended. */
  decide: (request: PhoneWriteApproval, approved: boolean) => Promise<boolean>
}

const NONE: readonly PhoneWriteApproval[] = []

function outcomeLine(answer: { status: string; error?: string } | null, t: Translate): string {
  switch (answer?.status) {
    case 'executed':
      return t('bots.writeApproval.done', 'Approved and done')
    case 'rejected':
      return t('bots.writeApproval.declined', 'Declined')
    case 'failed':
      return t('bots.writeApproval.failed', 'Approved, but it failed: {{error}}', {
        error: answer.error ?? ''
      })
    case 'expired':
      return t('bots.writeApproval.expired', 'This request expired.')
    case 'already_resolved':
    case 'not_found':
      return t('bots.writeApproval.gone', 'It was already answered.')
    case undefined:
    default:
      return t('common.loadError.generic', 'Something went wrong. Try again.')
  }
}

export function usePhoneWriteApprovals({
  client,
  botId,
  visible,
  reads,
  showToast
}: {
  client: RpcClient | null
  botId: string
  visible: boolean
  /** The route's item reads: a request asked or answered counts as one. */
  reads: number
  showToast: (message: string, durationMs?: number) => void
}): PhoneWriteApprovals {
  const t = useMobileTranslation()
  const [requests, setRequests] = useState<readonly PhoneWriteApproval[]>(NONE)
  const [deciding, setDeciding] = useState(false)
  // A read that started before the host settled one must not bring it back.
  const answered = useRef(new Set<string>())

  useEffect(() => {
    if (!visible || !client) {
      return
    }
    let current = true
    void (async () => {
      const read = await readPhoneWriteApprovals(client)
      if (current && read) {
        setRequests(
          read.filter(
            (request) => request.needsYouBotId === botId && !answered.current.has(request.id)
          )
        )
      }
    })()
    return () => {
      current = false
    }
  }, [visible, client, botId, reads])

  const decide = useCallback(
    async (request: PhoneWriteApproval, approved: boolean) => {
      if (!client) {
        return false
      }
      setDeciding(true)
      try {
        const answer = await answerPhoneWriteApproval(client, request, approved)
        showToast(outcomeLine(answer, t), 2400)
        // Unreachable: the request may still wait, so its row stays.
        if (!answer || answer.status === 'unauthorized') {
          return false
        }
        answered.current.add(request.id)
        setRequests((rows) => rows.filter((row) => row.id !== request.id))
        return true
      } finally {
        setDeciding(false)
      }
    },
    [client, showToast, t]
  )

  return { requests, deciding, decide }
}
