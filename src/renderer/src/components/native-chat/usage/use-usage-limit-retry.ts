import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { BotAgent } from '../../../../../shared/bot-types'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { completeNativeChatStructuredUserAction } from '../composer/submit/native-chat-structured-user-action'
import { latestUsageLimitRetry } from './native-chat-usage-limit-retry'

type RetryChoice = { agent: BotAgent; model?: string }
type Ready = (transport: NativeChatStructuredComposerTransport | null) => void
type Attempt = {
  agent: BotAgent
  sessionId: string
  turnItemId: string
  resolve: Ready
  onTimeout: () => void
}
export type UsageLimitRetry = NonNullable<ReturnType<typeof useUsageLimitRetry>>

export function useUsageLimitRetry(
  items: Parameters<typeof latestUsageLimitRetry>[0],
  submissions: Parameters<typeof latestUsageLimitRetry>[1],
  transport: NativeChatStructuredComposerTransport,
  blocked: boolean
) {
  const t = useTranslate()
  const request = useMemo(() => latestUsageLimitRetry(items, submissions), [items, submissions])
  const harness = transport.harnessSwitch
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const inFlight = useRef(false)
  const failed = t('statusBar.limit.retryFailed', 'Could not retry this message. Try again.')
  const [sent, setSent] = useState<string | null>(null)
  // A successful switch write can precede publication of the new provider, write fence and
  // options. Wait for the committed transport instead of sending with the old closure.
  useLayoutEffect(() => {
    if (!attempt) {
      return
    }
    if (
      !request ||
      attempt.turnItemId !== request.turnItemId ||
      attempt.sessionId !== transport.sessionId ||
      blocked ||
      transport.sendOut
    ) {
      attempt.resolve(null)
    } else if (
      harness?.idleOnly &&
      !harness.switching &&
      harness.activeAgent === attempt.agent &&
      !transport.sendBlockedReason &&
      !harness.blockedReason
    ) {
      attempt.resolve(transport)
    }
  }, [attempt, request, transport, harness, blocked])
  useLayoutEffect(() => {
    if (!attempt) {
      return
    }
    const timer = window.setTimeout(() => {
      attempt.resolve(null)
      attempt.onTimeout()
    }, 15000)
    return () => {
      window.clearTimeout(timer)
      attempt.resolve(null)
    }
  }, [attempt])

  if (
    !request ||
    request.turnItemId === sent ||
    !harness?.idleOnly ||
    blocked ||
    attempt ||
    harness.switching ||
    harness.blockedReason ||
    transport.sendOut ||
    transport.sendBlockedReason
  ) {
    return null
  }
  return {
    turnItemId: request.turnItemId,
    source: request.source,
    harness,
    options: transport.optionSnapshot,
    async retry(choice: RetryChoice) {
      if (inFlight.current) {
        return
      }
      inFlight.current = true
      if (choice.agent === harness.activeAgent && choice.model !== undefined) {
        const descriptor = transport.optionSnapshot.find(
          (item) => item.category === 'model' || item.id === 'model'
        )
        if (descriptor?.kind.type !== 'select' || !descriptor.settable) {
          inFlight.current = false
          return
        }
        if (descriptor.kind.currentValue !== choice.model) {
          const result = await transport.optionsSurface
            .setOption(descriptor.id, choice.model)
            .catch(() => null)
          const applied = result?.snapshot.find((item) => item.id === descriptor.id)?.kind
          if (applied?.type !== 'select' || applied.currentValue !== choice.model) {
            inFlight.current = false
            transport.onError(failed)
            return
          }
        }
      } else if (choice.agent !== harness.activeAgent) {
        const switched = await harness
          .switchTo(choice.agent, choice.model ? { model: choice.model } : undefined)
          .catch(() => false)
        if (!switched) {
          inFlight.current = false
          transport.onError(failed)
          return
        }
      }
      const ready = await new Promise<NativeChatStructuredComposerTransport | null>((resolve) => {
        setAttempt({
          agent: choice.agent,
          sessionId: transport.sessionId,
          turnItemId: request.turnItemId,
          resolve,
          onTimeout: () => transport.onError(failed)
        })
      })
      inFlight.current = false
      setAttempt(null)
      if (!ready) {
        return
      }
      if (request.attachments.length && ready.acceptsImages === false) {
        ready.onError(failed)
        return
      }
      setSent(request.turnItemId)
      ready.onError(null)
      const result = ready.send(request.text, request.attachments, {
        callerKeepsText: true,
        skills: request.skills,
        onSettled: (outcome) => {
          if (outcome === 'returned' || outcome === 'dropped') {
            setSent(null)
            ready.onError(failed)
          }
        }
      })
      if (!result) {
        setSent(null)
        ready.onError(failed)
        return
      }
      completeNativeChatStructuredUserAction(
        choice.agent,
        ready,
        result === true ? ready.onSubmitted : undefined
      )
    }
  }
}
