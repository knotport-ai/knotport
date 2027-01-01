import { Bot } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useTranslate } from '@/i18n/use-translate'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  WORKER_REPORT_NOTE_COPY as COPY,
  type WorkerReportNote
} from '../../../../../shared/bots/bot-worker-report-note'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { NATIVE_CHAT_INLINE_NAME } from '../messages/events/native-chat-inline-chip'

/** A worker's own report its bot never passed on, open at once: its owner is waiting for it. */
export function NativeChatWorkerReportRow({ note }: { note: WorkerReportNote }): React.JSX.Element {
  const t = useTranslate()
  const lead = t('components.native-chat.workerReport.lead', COPY.lead)
  const finished = note.outcome === 'finished'
  const status = finished
    ? t('components.native-chat.workerReport.finished', COPY.finished)
    : t('components.native-chat.workerReport.couldNotFinish', COPY.couldNotFinish)
  return (
    <NativeChatEventRow
      icon={
        isTuiAgent(note.agent) ? (
          <AgentIcon agent={note.agent} size={14} />
        ) : (
          <Bot className="size-3.5" aria-hidden />
        )
      }
      badge={finished ? null : 'failed'}
      label={`${lead} ${note.worker} · ${status}`}
      timestamp={note.at}
      disclosureKey={`worker-report:${note.messageId}`}
      defaultOpen
      controlsShown
      clampDetails={false}
      details={
        <NativeChatMarkdown
          content={note.report}
          variant="activity"
          renderCodeBlock={NativeChatCodeBlock}
          className="text-xs leading-normal text-card-foreground"
        />
      }
    >
      <span className="flex min-w-0 items-center">
        <span className="shrink-0 whitespace-pre">{`${lead} `}</span>
        <span className={NATIVE_CHAT_INLINE_NAME} title={note.worker}>
          {note.worker}
        </span>
        <span className="shrink-0 whitespace-pre">{` · ${status}`}</span>
      </span>
    </NativeChatEventRow>
  )
}
