import { Bot } from 'lucide-react-native'
import {
  WORKER_REPORT_NOTE_COPY as COPY,
  type WorkerReportNote
} from '../../../../../src/shared/bots/bot-worker-report-note'
import { MobileAgentIcon } from '../../../components/icons/MobileAgentIcon'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useMobileColors } from '../../../theme/use-mobile-color-scheme'
import { useNativeChatProseText } from '../preferences/native-chat-text-settings'
import { MobileNativeChatMarkdown } from './message-content/MobileNativeChatMarkdown'
import {
  MobileNativeChatEventName,
  MobileNativeChatEventRow
} from './messages/MobileNativeChatEventRow'

/** A worker's own report its bot never passed on, open at once: its owner is waiting for it. */
export function MobileNativeChatWorkerReportRow({
  note,
  fontScale
}: {
  note: WorkerReportNote
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const prose = useNativeChatProseText(fontScale)
  const finished = note.outcome === 'finished'
  const lead = t('chat.workerReport.lead', COPY.lead)
  const status = finished
    ? t('chat.workerReport.finished', COPY.finished)
    : t('chat.workerReport.couldNotFinish', COPY.couldNotFinish)
  return (
    <MobileNativeChatEventRow
      testID="worker-report-row"
      icon={
        note.agent ? (
          <MobileAgentIcon agentId={note.agent} size={14} />
        ) : (
          <Bot size={14} color={colors.textMuted} strokeWidth={2} />
        )
      }
      badge={finished ? null : 'failed'}
      label={`${lead} ${note.worker} · ${status}`}
      timestamp={note.at}
      disclosureKey={`worker-report:${note.messageId}`}
      defaultOpen
      fontScale={fontScale}
      details={<MobileNativeChatMarkdown content={note.report} rangeSelectable {...prose} />}
    >
      {`${lead} `}
      <MobileNativeChatEventName>{note.worker}</MobileNativeChatEventName>
      {` · ${status}`}
    </MobileNativeChatEventRow>
  )
}
