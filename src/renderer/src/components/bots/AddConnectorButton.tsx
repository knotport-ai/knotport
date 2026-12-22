import React, { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { LazyAddConnectorDialog } from './lazy-bot-dialogs'
import type { SharedMcpAdd } from '../settings/integrations/SharedMcpServerDialogs'
import { SharedMcpAddFlow, useAddsSharedMcp } from './shared-connections/SharedMcpAddFlow'
import { useConnectorSetup } from './ConnectorSetupDialogs'
import { takeConnectorSetup, useConnectorSetupWaiting } from './connector-setup-handoff'
import type { Bot } from '../../../../shared/bot-types'

/** Add a connector: `trigger` opens the connector list, and a pick continues in its setup dialog. */
export function AddConnectorButton({
  bot,
  trigger
}: {
  bot: Bot
  trigger: (open: () => void, shortcut: (target: 'composio' | 'custom') => void) => React.ReactNode
}): React.JSX.Element {
  const [initial, setInitial] = useState<'composio' | 'custom' | undefined>()
  const [open, setOpen] = useState(false)
  const [addingMcp, setAddingMcp] = useState<SharedMcpAdd | null>(null)
  const addsSharedMcp = useAddsSharedMcp(bot)
  const setup = useConnectorSetup(bot)
  // A setup started in Settings for this bot continues here, on its page.
  const handedOff = useConnectorSetupWaiting(bot)
  // Settings' own button for the bot stays mounted a moment after the page opens; it never takes it.
  const inSettings = useAppStore((state) => state.activeView === 'settings')
  const { start } = setup
  useEffect(() => {
    const connector = handedOff && !inSettings ? takeConnectorSetup(bot) : null
    if (connector) {
      start(connector)
    }
  }, [handedOff, inSettings, bot, start])
  return (
    <>
      {trigger(
        () => {
          setInitial(undefined)
          setOpen(true)
        },
        (target) => {
          if (target === 'custom' && addsSharedMcp) {
            setAddingMcp('custom')
            return
          }
          setInitial(target)
          setOpen(true)
        }
      )}
      {open ? (
        <LazyAddConnectorDialog
          initial={initial}
          bot={bot}
          open={open}
          onOpenChange={setOpen}
          onAdd={(connector) => {
            setOpen(false)
            setup.start(connector)
          }}
          onAddSharedMcp={
            addsSharedMcp
              ? (start) => {
                  setOpen(false)
                  setAddingMcp(start)
                }
              : undefined
          }
        />
      ) : null}
      {addingMcp ? (
        <SharedMcpAddFlow bot={bot} start={addingMcp} onClose={() => setAddingMcp(null)} />
      ) : null}
      {setup.dialogs}
    </>
  )
}
