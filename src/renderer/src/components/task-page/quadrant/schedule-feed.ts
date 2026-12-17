import { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  ScheduleEvent,
  replay,
  type BoardSeed,
  type Frame
} from '../../../../../shared/orchestration/scheduler'

/** A gap or a new transport starts with a replacement snapshot, fenced above the last seq. */
export function subscribeSchedule(
  target: RuntimeClientTarget,
  cards: BoardSeed[],
  publish: (frame?: Frame) => void
) {
  let frame: Frame | undefined
  let generation = 0
  let timer: ReturnType<typeof setTimeout>
  let stop: (() => void) | undefined
  function open() {
    const current = ++generation
    const lost = () => {
      if (current !== generation) {
        return
      }
      generation++
      stop?.()
      stop = undefined
      publish()
      timer = setTimeout(open, 5000)
    }
    void subscribeRuntimeRpc(
      target,
      'orchestration.scheduleSubscribe',
      { cards, since: frame?.seq },
      {
        onEvent: (value) => {
          if (current !== generation) {
            return
          }
          const event = ScheduleEvent.safeParse(value)
          if (!event.success) {
            return lost()
          }
          const next = replay(frame, event.data)
          if (!next) {
            return lost()
          }
          if (next !== frame) {
            publish(next)
          }
          frame = next
        },
        onError: lost,
        onClose: lost
      }
    ).then((handle) => {
      if (current === generation) {
        stop = handle.unsubscribe
      } else {
        handle.unsubscribe()
      }
    }, lost)
  }
  open()
  return () => {
    generation++
    clearTimeout(timer)
    stop?.()
  }
}

export function subscribeTelemetry(
  target: RuntimeClientTarget,
  publish: (sample: ResourceTelemetrySnapshot) => void,
  worktreeId?: string
) {
  let closed = false
  let stop: (() => void) | undefined
  let seq = -1
  let fallback = false
  let timer: ReturnType<typeof setTimeout>
  async function sample() {
    if (closed) {
      return
    }
    try {
      const data = await callRuntimeRpc(target, 'orchestration.scheduleMemory', undefined, {
        background: true
      })
      const value = ResourceTelemetrySnapshot.safeParse(data)
      if (value.success && !closed && fallback) {
        publish(value.data)
      }
    } catch {
      /* An older host may provide neither method. */
    }
    if (!closed && fallback) {
      timer = setTimeout(() => void sample(), 5000)
    }
  }
  const lose = () => {
    if (!closed && !fallback) {
      fallback = true
      clearTimeout(timer)
      void sample()
    }
  }
  timer = setTimeout(lose, 5000)
  const receive = (value: unknown) => {
    if (closed) {
      return
    }
    const parsed = ResourceTelemetrySnapshot.safeParse(
      value && typeof value === 'object' && 'snapshot' in value ? value.snapshot : value
    )
    if (!parsed.success) {
      lose()
      return
    }
    if (parsed.data.seq <= seq) {
      return
    }
    seq = parsed.data.seq
    clearTimeout(timer)
    fallback = false
    publish(parsed.data)
    timer = setTimeout(lose, 15000)
  }
  const options = { worktreeId }
  async function open() {
    const runtime = typeof window !== 'undefined' ? window.api?.runtime : undefined
    // Web preload proxies return a function for missing keys. Check membership first.
    if (
      target.kind === 'local' &&
      runtime &&
      'resourceTelemetrySubscribe' in runtime &&
      'resourceTelemetrySnapshot' in runtime &&
      typeof runtime.resourceTelemetrySubscribe === 'function' &&
      typeof runtime.resourceTelemetrySnapshot === 'function'
    ) {
      const handle = runtime.resourceTelemetrySubscribe((response) => {
        if (response.ok) {
          receive(response.result)
        } else {
          lose()
        }
      }, options)
      void runtime.resourceTelemetrySnapshot(options).then(
        (response) => {
          if (response.ok) {
            receive(response.result)
          } else if (seq < 0) {
            lose()
          }
        },
        () => {
          if (seq < 0) {
            lose()
          }
        }
      )
      return handle
    }
    return subscribeRuntimeRpc(target, 'orchestration.resourceTelemetrySubscribe', options, {
      onEvent: receive,
      onError: lose,
      onClose: lose
    })
  }
  void open().then((handle) => {
    const { unsubscribe } = handle
    if (closed) {
      unsubscribe()
    } else {
      stop = unsubscribe
    }
  }, lose)
  return () => {
    closed = true
    clearTimeout(timer)
    stop?.()
  }
}
