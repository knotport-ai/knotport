import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { AgentPickerApplyFooterProps } from '../../../../agent/AgentPickerApplyFooter'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'

function stagedSwitchOptions(
  picked: Omit<AgentSessionPendingProviderSwitchSummary, 'agent'>
): Record<string, string> | undefined {
  const { model, effort, fastMode, serviceTier } = picked
  const options = {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    ...(serviceTier ? { serviceTier } : {})
  }
  return Object.keys(options).length > 0 ? options : undefined
}

/**
 * What the picker's bottom row says beside Apply: a problem first, then a queued switch (with its
 * Cancel), else what Apply will do.
 */
export function useHarnessSwitcherFooter({
  harnessSwitch,
  problem,
  otherwise,
  onNotePick,
  onClose
}: {
  harnessSwitch: NativeChatHarnessSwitchControl
  problem: string | null | undefined
  otherwise: string | null
  onNotePick: () => void
  onClose: () => void
}): Pick<AgentPickerApplyFooterProps, 'helperText' | 'live' | 'actions'> {
  const t = useTranslate()
  const { pendingSwitch } = harnessSwitch
  if (!pendingSwitch) {
    return { helperText: problem ?? otherwise }
  }
  const agent = structuredAgentLabel(pendingSwitch.agent)
  return {
    live: true,
    helperText:
      problem ??
      (harnessSwitch.stagesWhenBusy
        ? t(
            'components.native-chat.harnessSwitch.pendingAfterTurn',
            'Switches to {{agent}} after this reply',
            { agent }
          )
        : t(
            'components.native-chat.harnessSwitch.pendingNextTurn',
            'Switches to {{agent}} for your next message',
            { agent }
          )),
    actions: (
      <>
        {harnessSwitch.stopAndSwitch && harnessSwitch.turnActive ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={harnessSwitch.switching}
            onClick={() => {
              const { agent: next, ...picked } = pendingSwitch
              onNotePick()
              void harnessSwitch.stopAndSwitch?.(next, stagedSwitchOptions(picked))
              onClose()
            }}
          >
            {t('components.native-chat.harnessSwitch.stopAndSwitch', 'Stop and switch now')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={harnessSwitch.switching}
          onClick={() => {
            onNotePick()
            void harnessSwitch.switchTo(harnessSwitch.activeAgent)
          }}
        >
          {t('common.cancel', 'Cancel')}
        </Button>
      </>
    )
  }
}
