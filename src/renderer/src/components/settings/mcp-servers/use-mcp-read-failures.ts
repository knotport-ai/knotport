// Which half of the newest read of a host's MCP servers failed, and saying so once for each read: in its
// own place, or in a toast where rows stay or nothing held a place for it. The reasons go to the log.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { McpReadOutcome } from './use-mcp-servers'

const MCP_READ_FAILED_TOAST = 'mcp-servers-read-failed'

export type McpReadHalves = { listFailed: boolean; lookFailed: boolean }

const ANSWERED: McpReadHalves = { listFailed: false, lookFailed: false }

// Each host's newest read that landed, for as long as the page's servers stay known while it is away.
const lastReads = new Map<string, McpReadHalves>()
// Numbers every read that lands, on any host, so a later one always has a larger number.
let landedReads = 0

// Outside the hook: React Compiler skips a hook that changes a module variable itself.
function nextLandedRead(): number {
  landedReads += 1
  return landedReads
}

type Read = { hostId: string; halves: McpReadHalves; seq: number }

/** Logs why each half of a read of a host's MCP servers failed; the screen says it in plain words. */
export function logMcpRead({ listed, looked }: McpReadOutcome): void {
  if (listed.status === 'rejected') {
    console.error('[mcp-servers] list read failed', listed.reason)
  }
  if (looked.status === 'rejected') {
    console.error('[mcp-servers] look through the agents failed', looked.reason)
  }
}

/**
 * `halves`: what the newest read left unknown, also on a page reopened over it. `seq` numbers the newest
 * read that landed since the page opened, 0 until one does, so what was there when it opened says nothing.
 */
export function useMcpReadFailures(hostId: string): {
  halves: McpReadHalves
  seq: number
  onRead: (outcome: McpReadOutcome) => void
} {
  const [read, setRead] = useState<Read>(() => ({
    hostId,
    halves: lastReads.get(hostId) ?? ANSWERED,
    seq: 0
  }))
  const onRead = useCallback(
    (outcome: McpReadOutcome) => {
      logMcpRead(outcome)
      const { listed, looked, landed } = outcome
      if (!landed) {
        return
      }
      const halves = {
        listFailed: listed.status === 'rejected',
        lookFailed: looked.status === 'rejected'
      }
      lastReads.set(hostId, halves)
      setRead({ hostId, halves, seq: nextLandedRead() })
    },
    [hostId]
  )
  const current = read.hostId === hostId
  return {
    halves: current ? read.halves : (lastReads.get(hostId) ?? ANSWERED),
    seq: current ? read.seq : 0,
    onRead
  }
}

/**
 * Says `message` in a toast once for each read that lands needing it, as `toastFailure` says. A read that
 * lands without needing it takes an older read's toast away, whether it answered or says so in place.
 */
export function useMcpReadFailureToast(seq: number, toastFailure: boolean, message: string): void {
  const said = useRef(seq)
  useEffect(() => {
    const fresh = seq > said.current
    said.current = seq
    if (!fresh) {
      return
    }
    if (toastFailure) {
      toast.error(message, { id: MCP_READ_FAILED_TOAST })
    } else {
      toast.dismiss(MCP_READ_FAILED_TOAST)
    }
  }, [seq, toastFailure, message])
}
