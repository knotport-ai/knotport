// Adding an MCP server to a host's shared list, then its sign-in. Both places that add one use these.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useBotComputerLabel } from '@/components/bots/use-bot-host-label'
import { useTranslate } from '@/i18n/use-translate'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { McpServerSignInDialog, type McpSignInServer } from '../mcp-servers/McpServerSignInDialog'
import { McpServersAddDialog, type McpServerStart } from '../mcp-servers/McpServersAddDialog'
import { openMcpServersSettings } from '../navigation/open-mcp-servers-settings'

/** Where an add starts: a step of its dialog, or `catalog` for the whole list. */
export type SharedMcpAdd = McpServerStart

export function useSharedMcpServerDialogs({
  target,
  servers,
  start = null,
  onAdded,
  onClosed
}: {
  target: RuntimeClientTarget
  servers: readonly McpServerView[] | null
  /** Opens at once, for a caller mounted to add one. */
  start?: SharedMcpAdd | null
  onAdded?: (servers: readonly McpServerView[]) => void
  /** Nothing shows any more, the sign-in included. */
  onClosed?: () => void
}): {
  add: (start: SharedMcpAdd) => void
  signIn: (server: McpSignInServer) => void
  dialogs: React.JSX.Element
} {
  const t = useTranslate()
  const [adding, setAdding] = useState<SharedMcpAdd | null>(start)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  // An added server's sign-in opens as its add closes, so only the two together say it is over.
  const shown = adding !== null || signingIn !== null
  const wasShown = useRef(shown)
  const closed = useEffectEvent(() => onClosed?.())
  useEffect(() => {
    if (wasShown.current && !shown) {
      closed()
    }
    wasShown.current = shown
  }, [shown])
  const hostName =
    useBotComputerLabel(getRuntimeTargetHostId(target)) ??
    t('bots.connector.management.thisComputer', 'This computer')
  return {
    add: setAdding,
    signIn: setSigningIn,
    dialogs: (
      <>
        {adding ? (
          <McpServersAddDialog
            target={target}
            servers={servers ?? []}
            open
            {...(adding === 'catalog' ? {} : { start: adding })}
            onOpenChange={(open) => {
              if (!open) {
                setAdding(null)
              }
            }}
            onAdded={onAdded}
            onSignIn={setSigningIn}
            onManage={(server) => openMcpServersSettings(target, server.id)}
          />
        ) : null}
        <McpServerSignInDialog
          target={target}
          hostName={hostName}
          server={signingIn}
          onClose={() => setSigningIn(null)}
        />
      </>
    )
  }
}
