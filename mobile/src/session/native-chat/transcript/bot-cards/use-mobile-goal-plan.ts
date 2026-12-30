// A plan a Superagent drew up, as its host holds it, and the owner's one Confirm. The host answers every
// line of it or none, so nothing here answers a line by itself.
import { useCallback, useEffect, useRef, useState } from 'react'
import { besideConfirmations } from '../../../../bots/bot-failure-message'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { hostConnectionEpoch } from '../../../../query/host-status-query'
import { planConfirm, planRead, type MobileGoalPlan } from './mobile-goal-card-operations'
import { subscribeGoalChanges } from './subscribe-goal-changes'
import { useMobileHostConnection } from './use-mobile-answering'

type PlanRead = {
  planId: string
  plan: MobileGoalPlan | null | undefined
  failed: boolean
  /** The connection it was asked on. */
  on: string
}

export type MobileGoalPlanState = {
  /** As last read: undefined before that, null once its host no longer keeps it. */
  plan: MobileGoalPlan | null | undefined
  /** The last read failed, so the plan above may be old. */
  failed: boolean
  /** It was read on this connection, and every line still waits as it says. */
  canConfirm: boolean
  /** Throws what the host said when it could not be asked. */
  confirm: () => Promise<void>
  retry: () => void
}

export function useMobileGoalPlan(
  client: RpcClient | null,
  botId: string,
  planId: string
): MobileGoalPlanState {
  const connection = useMobileHostConnection(client)
  const [read, setRead] = useState<PlanRead | null>(null)
  const latest = useRef(0)
  const load = useCallback(async (): Promise<void> => {
    if (!client) {
      return
    }
    latest.current += 1
    const current = latest.current
    const on = hostConnectionEpoch(client)
    try {
      const { plan } = planRead.interpret(await planRead.request(client, { botId, planId }))
      if (latest.current === current) {
        setRead({ planId, plan, failed: false, on })
      }
    } catch {
      if (latest.current === current) {
        setRead((before) => ({
          planId,
          plan: before?.planId === planId ? before.plan : undefined,
          failed: true,
          on
        }))
      }
    }
  }, [botId, client, planId])
  useEffect(
    // Any bot's change counts: a plan holds only while every proposal in it stands as it says.
    () => (client ? subscribeGoalChanges(client, () => void load()) : undefined),
    [client, load]
  )
  const confirm = useCallback(async (): Promise<void> => {
    if (!client) {
      throw new Error('There is no host to answer')
    }
    const on = hostConnectionEpoch(client)
    try {
      const { plan } = await besideConfirmations.sayYes([planId], async (confirm) =>
        planConfirm.interpret(await planConfirm.request(client, { botId, planId, ...confirm }))
      )
      latest.current += 1
      setRead({ planId, plan, failed: false, on })
    } catch (error) {
      // It may have gone through before its answer was lost.
      await load()
      throw error
    }
  }, [botId, client, load, planId])
  const known = read?.planId === planId ? read : null
  const failed = known?.failed === true
  return {
    plan: known?.plan,
    failed,
    canConfirm: !failed && known?.on === connection && known.plan?.standing === 'waiting',
    confirm,
    retry: () => void load()
  }
}
