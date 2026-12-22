import { useContext } from 'react'
import { Text } from 'react-native'
import { AlertCircle, RotateCw } from 'lucide-react-native'
import { WorkingRing } from '../../../../agents/presentation/AgentStateDot'
import {
  nativeChatRestartResumeState,
  type NativeChatRestartResumeEvent
} from '../../../../../../src/shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import { nativeChatRestartResumeWords } from '../../../../../../src/shared/native-chat/transcript/notices/native-chat-restart-resume-words'
import { nativeChatKnotportStopRowText } from '../../../../../../src/shared/native-chat/transcript/continuation/native-chat-knotport-stop-words'
import { radii } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { INLINE_TEXT_SELECTION } from '../../../../platform/text-selection/inline-text-selection'
import {
  MobileNativeChatEventName,
  MobileNativeChatEventRow,
  mobileNativeChatEventRowType
} from '../messages/MobileNativeChatEventRow'
import { useMobileNativeChatMessageTimeLabel } from '../messages/MobileNativeChatMessageTime'
import { MobileNativeChatInterruptedContinueButton } from './MobileNativeChatInterruptedContinueButton'
import { MobileNativeChatNoticePill } from './MobileNativeChatNoticePill'
import { MobileNativeChatNoticeContext } from './mobile-native-chat-notice-context'
import { nativeChatKnotportStopSay } from './native-chat-knotport-stop-copy'
import { nativeChatRestartResultText } from './native-chat-restart-note-copy'
import { nativeChatRestartResumeSay } from './native-chat-restart-resume-copy'

/** A restart that cut a reply and what came of it, as one quiet line in the transcript. */
export function MobileNativeChatRestartResumeRow({
  event,
  rowId,
  fontScale,
  onLongPress
}: {
  event: NativeChatRestartResumeEvent
  rowId?: string
  fontScale: number
  onLongPress?: () => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const { hostName, continuation } = useContext(MobileNativeChatNoticeContext)
  const state = nativeChatRestartResumeState(event, continuation?.restart)
  const time = useMobileNativeChatMessageTimeLabel(event.at)
  const sayStop = nativeChatKnotportStopSay(t)
  const server = hostName ?? sayStop('unnamedServer')
  // The phone always reads its Knotport host as remote; an unnamed one fits only after "on".
  const { title, outcome } = nativeChatRestartResumeWords(
    event,
    state,
    { machine: event.cause === 'reboot' ? hostName : server, remoteHost: true },
    nativeChatRestartResumeSay(t)
  )
  const failed = state === 'failed' || state === 'unconfirmed'
  const continueNow =
    continuation !== undefined &&
    event.turnItemId !== null &&
    event.turnItemId === continuation.offeredTurnItemId
      ? continuation.continueNow
      : null
  const action = !continueNow ? null : state === 'paused' ? (
    <MobileNativeChatInterruptedContinueButton onPress={continueNow} />
  ) : failed ? (
    <MobileNativeChatNoticePill label={t('common.retry', 'Retry')} onPress={continueNow} />
  ) : null
  const lines = [
    event.result !== null
      ? nativeChatRestartResultText(event.result, t)
      : state === 'failed'
        ? t(
            'chat.interruptedContinue.failed',
            "Couldn't continue this chat. Try again, or send a message."
          )
        : null,
    event.cause !== null
      ? nativeChatKnotportStopRowText(
          event.cause,
          server,
          {
            continueAvailable: continuation?.continueAvailable === true || state !== 'paused',
            remoteHost: true
          },
          sayStop
        )
      : null,
    time?.full ?? null
  ].filter((line): line is string => line !== null)
  // A line in progress, or one whose Continue says it all, has nothing more to open.
  const opens = state !== 'resuming' && !(state === 'paused' && action) && lines.length > 0
  const tone =
    state === 'failed' ? colors.statusRed : state === 'unconfirmed' ? colors.statusAmberText : null
  return (
    <MobileNativeChatEventRow
      testID={`restart-resume-${state}`}
      icon={
        state === 'resuming' ? (
          <WorkingRing color={colors.agentWorking} style={styles.ring} />
        ) : tone ? (
          <AlertCircle size={14} color={tone} strokeWidth={2} />
        ) : (
          <RotateCw size={14} color={colors.textMuted} strokeWidth={2} />
        )
      }
      badge={state === 'resumed' ? 'done' : state === 'paused' ? 'paused' : null}
      label={[title, outcome].filter(Boolean).join(' · ')}
      action={action}
      actionAtEnd
      timestamp={opens && !failed ? event.at : null}
      details={
        opens
          ? lines.map((line) => (
              <Text
                key={line}
                selectable={INLINE_TEXT_SELECTION}
                style={[styles.detail, mobileNativeChatEventRowType(fontScale)]}
              >
                {line}
              </Text>
            ))
          : null
      }
      plainDetails
      disclosureKey={rowId === undefined ? undefined : `restart-resume:${rowId}`}
      fontScale={fontScale}
      onLongPress={onLongPress}
      wordsLines={0}
    >
      {tone ? (
        <Text style={{ color: tone }}>{title}</Text>
      ) : (
        <MobileNativeChatEventName>{title}</MobileNativeChatEventName>
      )}
      {outcome ? ` · ${outcome}` : null}
    </MobileNativeChatEventRow>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  ring: { width: 12, height: 12, borderRadius: radii.pill, borderWidth: 1.5 },
  detail: { color: colors.textMuted }
}))
