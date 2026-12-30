// A plan a Superagent drew up, as its host holds it, and the owner's one Confirm. The host answers
// every line of it or none, so nothing here answers a line by itself.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { botHostGeneration, useBotHostGeneration } from '@/lib/bot-host-link-read'
import { useBotHostDown } from '@/lib/bot-host-views'
import { callBotRpc, useStableBotRef, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { BOT_GOAL_KINDS } from '../../../../../shared/bots/bot-change-scope'
import type { GoalPlanView } from '../../../../../shared/bots/bot-goal-plans'
import { botFailureMessage } from '../bot-presentation'
import { confirmGoalPlan } from './bot-goal-actions'

type PlanRead = {
  planId: string
  plan: GoalPlanView | null | undefined
  failed: boolean
  /** Its computer's coming-back it was asked in: from before the latest, it proves nothing now. */
  generation: number
}

export type GoalPlanState = {
  /** As last read: undefined before that, null once its host no longer keeps it. */
  plan: GoalPlanView | null | undefined
  /** The last read failed, so the plan above may be old. */
  failed: boolean
  /** Its computer can't be reached now. */
  offline: boolean
  sending: boolean
  /** It was read since its computer was last out of reach, and every line still waits as it says. */
  canConfirm: boolean
  confirm: () => void
  retry: () => void
}

export function useGoalPlan(superagent: BotRef, planId: string): GoalPlanState {
  const ref = useStableBotRef(superagent)
  const offline = useBotHostDown(ref.hostId) !== null
  const generation = useBotHostGeneration(ref.hostId)
  const [read, setRead] = useState<PlanRead | null>(null)
  const [sending, setSending] = useState(false)
  // Set at once, where `sending` waits for a render: a second press in between sends nothing.
  const inFlight = useRef(false)
  const latest = useRef(0)
  /** Says what it read, or undefined when it could not or a later read did. */
  const load = useCallback(async (): Promise<GoalPlanView | null | undefined> => {
    latest.current += 1
    const current = latest.current
    const asked = botHostGeneration(ref.hostId)
    try {
      const { plan } = await callBotRpc<{ plan: GoalPlanView | null }>(ref, 'bots.proposals.plan', {
        botId: ref.id,
        planId
      })
      if (latest.current === current) {
        setRead({ planId, plan, failed: false, generation: asked })
        return plan
      }
    } catch {
      if (latest.current === current) {
        setRead((before) => ({
          planId,
          plan: before?.planId === planId ? before.plan : undefined,
          failed: true,
          generation: asked
        }))
      }
    }
    return undefined
  }, [planId, ref])
  useEffect(() => {
    // Read again each time its computer is back: it may have been answered meanwhile.
    if (offline) {
      return
    }
    void load()
    // Any bot's change counts: a plan holds only while every proposal in it stands as it says.
    const stop = onBotsChanged(() => void load(), ref.hostId, { kinds: BOT_GOAL_KINDS })
    return () => {
      latest.current += 1
      stop()
    }
  }, [generation, load, offline, ref])
  const known = read?.planId === planId ? read : null
  const failed = known?.failed === true
  const canConfirm =
    !offline && !failed && known?.generation === generation && known.plan?.standing === 'waiting'
  const confirm = (): void => {
    if (!canConfirm || inFlight.current) {
      return
    }
    inFlight.current = true
    setSending(true)
    void confirmGoalPlan(ref, planId)
      .then(({ plan }) => {
        latest.current += 1
        setRead({ planId, plan, failed: false, generation })
      })
      .catch(async (error: unknown) => {
        console.error('Failed to confirm a plan:', error)
        const plan = await load()
        // Its host's own reason counts whatever the plan says now: the other lines went through. Any
        // other failure may be an answer that was lost after all of it did.
        const why = botFailureMessage(error)
        if (why || plan?.standing !== 'confirmed') {
          toast.error(
            why ?? translate('bots.goals.plan.failed', 'Could not confirm that. Try again.')
          )
        }
      })
      .finally(() => {
        inFlight.current = false
        setSending(false)
      })
  }
  return {
    plan: known?.plan,
    failed,
    offline,
    sending,
    canConfirm,
    confirm,
    retry: () => void load()
  }
}
