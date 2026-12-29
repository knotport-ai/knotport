// The moments the inbox does something nobody asked for: places are saved now and then and before
// sleep, old rows go, and connections are made again after a wake.
import { onSystemResume, subscribeSystemPowerLifecycle } from '../power/system-power-lifecycle'
import type { McpEventTiming } from './mcp-event-timing'

export type McpEventHousekeeping = {
  timing: Pick<McpEventTiming, 'cursorSaveMs' | 'tidyMs'>
  now: () => number
  saveCursors: () => void
  tidy: () => void
  reconnect: () => void
}

/** Returns what ends it. */
export function keepMcpEventHouse(house: McpEventHousekeeping): () => void {
  const { timing, now } = house
  let tidyAt = now() + timing.tidyMs
  const saving = setInterval(() => {
    house.saveCursors()
    if (now() >= tidyAt) {
      tidyAt = now() + timing.tidyMs
      house.tidy()
    }
  }, timing.cursorSaveMs)
  saving.unref?.()
  const endPower = subscribeSystemPowerLifecycle({
    onSuspend: house.saveCursors,
    onResume: () => undefined
  })
  const endResume = onSystemResume(house.reconnect)
  return () => {
    clearInterval(saving)
    endPower()
    endResume()
  }
}
