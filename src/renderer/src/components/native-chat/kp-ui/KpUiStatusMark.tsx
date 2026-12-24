import type { KpUiStatus } from '../../../../../shared/kp-ui/figures/kp-ui-record-reading'
import { useTranslate } from '@/i18n/use-translate'
import { kpUiInk } from './kp-ui-paint'

function useStatusWord(status: KpUiStatus): string {
  const t = useTranslate()
  switch (status) {
    case 'ok':
      return t('components.native-chat.visualBlock.statusDone', 'Done')
    case 'bad':
      return t('components.native-chat.visualBlock.statusBlocked', 'Blocked')
    case 'run':
      return t('components.native-chat.visualBlock.statusRunning', 'In progress')
    case 'wait':
      return t('components.native-chat.visualBlock.statusWaiting', 'Not started')
    case 'na':
      return t('components.native-chat.visualBlock.statusNone', 'Not applicable')
  }
}

const ROUND = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function StatusShape({ status }: { status: KpUiStatus }): React.JSX.Element {
  switch (status) {
    case 'ok':
      return (
        <>
          <circle cx="10" cy="10" r="8.5" fill="var(--status-success)" fillOpacity="0.15" />
          <path
            d="M6.6 10.2l2.4 2.4 4.6-5"
            stroke="var(--status-success)"
            strokeWidth="1.8"
            {...ROUND}
          />
        </>
      )
    case 'bad':
      return (
        <>
          <circle cx="10" cy="10" r="8.5" fill="var(--destructive)" />
          <path
            d="M10 5.8v5M10 13.9v.1"
            stroke="var(--chat-canvas)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )
    case 'run':
      return (
        <>
          <circle cx="10" cy="10" r="7.2" stroke={kpUiInk(12)} strokeWidth="2.4" fill="none" />
          <path
            d="M10 2.8a7.2 7.2 0 0 1 6.2 10.8"
            stroke="var(--chat-foreground)"
            strokeWidth="2.4"
            {...ROUND}
          />
        </>
      )
    case 'na':
      return <path d="M7 10h6" stroke={kpUiInk(34)} strokeWidth="1.6" strokeLinecap="round" />
    case 'wait':
      return (
        <circle
          cx="10"
          cy="10"
          r="7.4"
          fill="none"
          stroke={kpUiInk(38)}
          strokeWidth="1.5"
          strokeDasharray="2.2 2.9"
        />
      )
  }
}

/** The state of a step, told apart by its shape as well as its colour. */
export function KpUiStatusMark({ status }: { status: KpUiStatus }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 20 20"
      role="img"
      aria-label={useStatusWord(status)}
      className="size-5 shrink-0"
      data-status={status}
    >
      <StatusShape status={status} />
    </svg>
  )
}
