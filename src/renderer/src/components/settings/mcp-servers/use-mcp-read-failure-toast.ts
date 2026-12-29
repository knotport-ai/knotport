import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

const MCP_READ_FAILED_TOAST = 'mcp-servers-read-failed'

/**
 * Says in a toast that a read of the MCP servers failed while rows stay on screen: when a new failure
 * arrives, and when a Refresh ends in one again. A failure remembered from an earlier visit stays quiet.
 */
export function useMcpReadFailureToast(
  error: string | null,
  refreshing: boolean,
  rowsShown: boolean,
  message: string
): void {
  const said = useRef({ error, refreshing })
  useEffect(() => {
    const before = said.current
    said.current = { error, refreshing }
    const refreshEnded = before.refreshing && !refreshing
    if (error !== null && rowsShown && (error !== before.error || refreshEnded)) {
      // One id, so a failure that arrives as its Refresh ends is said once.
      toast.error(message, { id: MCP_READ_FAILED_TOAST })
    }
  }, [error, refreshing, rowsShown, message])
}
