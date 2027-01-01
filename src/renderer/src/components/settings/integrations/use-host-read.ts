import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readStateFrom, type ReadState } from '@/lib/read-state/make-read-state'
import { useReadOwner } from '@/lib/read-state/use-read-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { onConnectionsChange } from './connections-changed'
import {
  closeHostVisit,
  dropHostRequests,
  openHostVisit,
  startHostRequest,
  type Asked,
  type Heard,
  type HostVisit
} from './host-visit'

export type HostRead<T> = {
  /** What is known of the host the page is on, in the shape every shared read has. `data` and `failed`
   *  can still be another host's just after a switch, or after a reload left over from one. */
  read: ReadState<T>
  /** Null until the host answers, and for a host without the method. */
  data: T | null
  /** The host answered the last read with an error, as one from before this page does. */
  failed: boolean
  reload: () => Promise<void>
  /** Shows an answer another call brought, or a change the host has yet to confirm. */
  replace: (change: (data: T) => T) => void
}

/** The newest answer, and the newest one of the host the page is on: nearly always the same. */
type Answers<T> = { data: T | null; own: { value: T } | null }

const NO_ANSWERS: Answers<never> = { data: null, own: null }

/** One parameterless read of the host Settings shows, kept fresh while the page is open. */
export function useHostRead<T>(hostScope: SettingsHostScope, method: string): HostRead<T> {
  const { target, available } = hostScope
  const [{ data, own }, setAnswers] = useState<Answers<T>>(NO_ANSWERS)
  const [failed, setFailed] = useState(false)
  const [heard, setHeard] = useState<Heard | null>(null)
  // Only the latest read may land: a slow one from before a change would undo it on screen.
  const latest = useRef(0)
  const visitRef = useRef<HostVisit | null>(null)
  const isShown = useRef<(() => boolean) | null>(null)

  const asked = useMemo(
    (): Asked | null => (available ? { target, method } : null),
    [available, method, target]
  )
  const claim = useCallback((_asked: Asked, check: () => boolean) => {
    isShown.current = check
    return () => {
      isShown.current = null
    }
  }, [])
  useReadOwner(asked, claim)

  const request = useCallback(
    async (waitedFor: boolean) => {
      const visit = visitRef.current
      const mine = visit?.heard.asked.target === target && visit.heard.asked.method === method
      const outcome = mine ? startHostRequest(visit, waitedFor) : null
      const turn = ++latest.current
      try {
        const answer = await callRuntimeRpc<T>(target, method, {})
        const isOwn = outcome?.answered() ?? false
        const isLatest = turn === latest.current
        if (visitRef.current && (isOwn || isLatest)) {
          visitRef.current.hasData = isOwn && isLatest && answer !== null
        }
        if (isOwn || isLatest) {
          setAnswers((current) => takeAnswer(current, answer, { isOwn, isLatest }))
        }
        if (isLatest) {
          setFailed(false)
        }
      } catch (error) {
        outcome?.refused(error)
        if (turn === latest.current) {
          setFailed(true)
        }
      }
    },
    [method, target]
  )
  const reload = useCallback(() => request(true), [request])

  useEffect(() => {
    setAnswers(NO_ANSWERS)
    setFailed(false)
    setHeard(null)
    if (!available) {
      return undefined
    }
    const visit = openHostVisit(
      { target, method },
      {
        show: setHeard,
        isShown: () => visitRef.current === visit && isShown.current?.() === true,
        ask: () => void request(true)
      }
    )
    visitRef.current = visit
    void request(false)
    const stop = onConnectionsChange(() => void request(false))
    return () => {
      latest.current += 1
      visitRef.current = null
      closeHostVisit(visit)
      stop()
    }
  }, [available, method, request, target])

  const replace = useCallback((change: (data: T) => T) => {
    latest.current += 1
    // The change is made once, to `data`. `read` shares it unless another host's answer is there.
    const visit = visitRef.current
    const isOwn = visit?.hasData === true
    setAnswers((current) => {
      if (current.data === null) {
        return current
      }
      const next = change(current.data)
      if (Object.is(next, current.data)) {
        return current
      }
      return { data: next, own: isOwn ? { value: next } : current.own }
    })
    if (visit && isOwn) {
      dropHostRequests(visit)
    }
  }, [])

  const mine =
    available && heard?.asked.target === target && heard.asked.method === method ? heard : null
  const read = useMemo(
    () =>
      readStateFrom({
        available,
        answer: mine?.answered ? own : null,
        failure: mine?.failure ?? null,
        refreshing: mine?.refreshing ?? false
      }),
    [available, mine, own]
  )

  return { read, data, failed, reload, replace }
}

function takeAnswer<T>(
  current: Answers<T>,
  answer: T,
  { isOwn, isLatest }: { isOwn: boolean; isLatest: boolean }
): Answers<T> {
  const data = isLatest ? answer : current.data
  const own =
    isOwn && !(current.own && Object.is(current.own.value, answer))
      ? { value: answer }
      : current.own
  return Object.is(data, current.data) && own === current.own ? current : { data, own }
}
