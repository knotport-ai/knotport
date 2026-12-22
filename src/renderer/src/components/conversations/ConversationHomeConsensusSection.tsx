// Quiet one-line rows for what the chat's Projects agreed on, and what other agents there are doing.
import { useState } from 'react'
import { RowAgeColumn } from '@/components/ui/row-age-column'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { CollabActiveSignal, CollabConsensusRow } from '../../../../shared/collab/collab-ipc'
import type { ConflictChoice } from '../../../../shared/collab/conflict-choices'
import type { ConsensusNeedsYou } from '../../../../shared/collab/consensus-types'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import type { ConversationConsensus } from './use-conversation-consensus'

const SHOWN_ROWS = 5
const TEXT_BUTTON =
  'shrink-0 cursor-pointer text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline'

export function ConversationHomeConsensusSection({
  consensus: { consensus: rows, signals, agree, later, decide },
  now,
  onOpenItem
}: {
  consensus: ConversationConsensus
  now: number
  onOpenItem: (needsYou: ConsensusNeedsYou) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [showAll, setShowAll] = useState(false)
  if (rows.length === 0 && signals.length === 0) {
    return null
  }
  const shown = showAll ? rows : rows.slice(0, SHOWN_ROWS)
  const hidden = rows.length - shown.length
  return (
    <section className="flex flex-col gap-0.5" data-conversation-consensus="">
      <BotPanelSectionHeader
        title={t('people.sidebar.consensus.title', 'Consensus')}
        summary={rows.length > 0 ? rows.length : undefined}
      />
      <div className="flex flex-col">
        {shown.map((row) =>
          row.state === 'conflicting' ? (
            <ConflictRow
              key={row.id}
              row={row}
              now={now}
              onOpenItem={onOpenItem}
              onDecide={(choice) => decide(row, choice)}
            />
          ) : (
            <AgreementRow
              key={row.id}
              row={row}
              now={now}
              onAgree={() => agree(row)}
              onLater={() => later(row)}
            />
          )
        )}
        {hidden > 0 ? (
          <button
            type="button"
            className={cn(TEXT_BUTTON, 'self-start px-2 py-1')}
            onClick={() => setShowAll(true)}
          >
            {t('people.sidebar.consensus.more', '{{count}} more', { count: hidden })}
          </button>
        ) : null}
        {signals.map((signal) => (
          <ActiveSignalLine key={signal.id} signal={signal} />
        ))}
      </div>
    </section>
  )
}

function RowText({ row, className }: { row: CollabConsensusRow; className: string }) {
  return (
    <>
      <span aria-hidden className={cn('shrink-0 text-[13px] leading-5', className)}>
        {row.state === 'proposed' ? '◇' : '◆'}
      </span>
      <span className="shrink-0 text-[13px] leading-5 text-muted-foreground tabular-nums">
        #{row.number}
      </span>
      <span className="min-w-0 flex-1 truncate text-left text-[13px] leading-5 text-foreground">
        {row.text}
      </span>
    </>
  )
}

function AgreementRow({
  row,
  now,
  onAgree,
  onLater
}: {
  row: CollabConsensusRow
  now: number
  onAgree: () => void
  onLater: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const proposed = row.state === 'proposed'
  const hint = t('people.sidebar.consensus.proposedHint', 'Proposed, waiting for you')
  return (
    <div
      data-consensus-row={row.id}
      title={proposed ? `${row.text}\n${hint}` : row.text}
      className="group/consensus relative flex min-w-0 items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent has-[:focus-visible]:bg-accent"
    >
      <RowText row={row} className="text-muted-foreground" />
      {proposed ? <span className="sr-only">{hint}</span> : null}
      <RowAgeColumn
        className={cn(
          proposed && 'group-hover/consensus:hidden group-has-[:focus-visible]/consensus:hidden'
        )}
      >
        {formatUiShortTimeAgo(row.updatedAt, intlLocale, now)}
      </RowAgeColumn>
      {proposed ? (
        // Only out of sight until then, so the keyboard still reaches them.
        <span className="flex w-0 shrink-0 gap-2 overflow-hidden opacity-0 group-hover/consensus:w-auto group-hover/consensus:opacity-100 group-has-[:focus-visible]/consensus:w-auto group-has-[:focus-visible]/consensus:opacity-100">
          <button type="button" className={TEXT_BUTTON} onClick={onAgree}>
            {t('people.sidebar.consensus.agree', 'Agree')}
          </button>
          <button type="button" className={TEXT_BUTTON} onClick={onLater}>
            {t('people.sidebar.consensus.later', 'Later')}
          </button>
        </span>
      ) : null}
    </div>
  )
}

function ConflictRow({
  row,
  now,
  onOpenItem,
  onDecide
}: {
  row: CollabConsensusRow
  now: number
  onOpenItem: (needsYou: ConsensusNeedsYou) => void
  onDecide: (choice: ConflictChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [choosing, setChoosing] = useState(false)
  const hint = t('people.sidebar.consensus.conflictHint', 'Needs your decision')
  const needsYou = row.conflict?.needsYou ?? null
  return (
    <>
      <button
        type="button"
        data-consensus-row={row.id}
        title={`${row.text}\n${hint}`}
        aria-expanded={needsYou ? undefined : choosing}
        className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 outline-none hover:bg-accent focus-visible:bg-accent"
        onClick={() => (needsYou ? onOpenItem(needsYou) : setChoosing((open) => !open))}
      >
        <RowText row={row} className="text-[var(--agent-question)]" />
        <span className="sr-only">{hint}</span>
        <RowAgeColumn>{formatUiShortTimeAgo(row.updatedAt, intlLocale, now)}</RowAgeColumn>
      </button>
      {choosing && row.conflict && !needsYou ? (
        <ConflictChoices conflict={row.conflict} onDecide={onDecide} />
      ) : null}
    </>
  )
}

function ConflictChoices({
  conflict: { sides, hasProposal },
  onDecide
}: {
  conflict: NonNullable<CollabConsensusRow['conflict']>
  onDecide: (choice: ConflictChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const goWith = (label: string): string =>
    t('people.sidebar.consensus.goWith', 'Go with {{label}}', { label })
  const choices: [ConflictChoice, string][] = [
    ['side_a', goWith(sides[0])],
    ['side_b', goWith(sides[1])],
    ...(hasProposal
      ? [
          [
            'proposal',
            t('people.sidebar.consensus.adoptProposal', 'Adopt the proposal')
          ] satisfies [ConflictChoice, string]
        ]
      : []),
    [
      'divergence',
      t('people.sidebar.consensus.continueSeparately', 'Continue separately (known divergence)')
    ],
    ['not_conflict', t('people.sidebar.consensus.notAConflict', 'Not a conflict')]
  ]
  return (
    <div className="flex flex-col items-start gap-1 py-1 pr-2 pl-7">
      {choices.map(([choice, label]) => (
        <button
          key={choice}
          type="button"
          className={cn(TEXT_BUTTON, 'max-w-full truncate')}
          onClick={() => onDecide(choice)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function ActiveSignalLine({ signal }: { signal: CollabActiveSignal }): React.JSX.Element {
  const t = useTranslate()
  const states: Record<CollabActiveSignal['state'], string> = {
    exploring: t('people.sidebar.consensus.stateExploring', 'exploring'),
    editing: t('people.sidebar.consensus.stateEditing', 'editing'),
    verifying: t('people.sidebar.consensus.stateVerifying', 'verifying'),
    parked: t('people.sidebar.consensus.stateParked', 'parked')
  }
  const line = [
    t('people.sidebar.consensus.activeNow', 'Active now'),
    `${signal.label}: ${signal.intent}`,
    states[signal.state]
  ].join(' · ')
  return (
    <p
      data-active-signal={signal.id}
      title={line}
      className="truncate px-2 py-0.5 text-[12px] leading-5 text-muted-foreground"
    >
      {line}
    </p>
  )
}
