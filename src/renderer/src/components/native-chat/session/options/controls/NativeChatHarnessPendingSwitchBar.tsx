import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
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

export function NativeChatHarnessPendingSwitchBar({
  harnessSwitch,
  onNotePick,
  onClose
}: {
  harnessSwitch: NativeChatHarnessSwitchControl
  onNotePick: () => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const pendingSwitch = harnessSwitch.pendingSwitch
  if (!pendingSwitch) {
    return null
  }
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-xs text-muted-foreground"
    >
      <span>
        {harnessSwitch.stagesWhenBusy
          ? t(
              'components.native-chat.harnessSwitch.pendingAfterTurn',
              'Switches to {{agent}} after this reply',
              { agent: structuredAgentLabel(pendingSwitch.agent) }
            )
          : t(
              'components.native-chat.harnessSwitch.pendingNextTurn',
              'Switches to {{agent}} for your next message',
              { agent: structuredAgentLabel(pendingSwitch.agent) }
            )}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {harnessSwitch.stopAndSwitch && harnessSwitch.turnActive ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={harnessSwitch.switching}
            onClick={() => {
              const { agent, ...picked } = pendingSwitch
              onNotePick()
              void harnessSwitch.stopAndSwitch?.(agent, stagedSwitchOptions(picked))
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
      </div>
    </div>
  )
}
