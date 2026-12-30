// What every bot on one computer proposed, in its Superagent's chat, as the desktop's card: a few to
// decide, the rest folded under them. Each answer goes to the bot that made it.
import { useMemo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { intlLocaleFor } from '../../../../i18n/ui-intl-locale'
import { botItemSnoozePresets } from '../../../../../../src/shared/bots/bot-item-snooze'
import { suggestionLinkLabel } from '../../../../../../src/shared/bots/bot-look-around'
import {
  goalExecutorName,
  goalRollupCounts,
  goalRollupRefs,
  type GoalRollupCard,
  type GoalRollupRef,
  type GoalRollupRow
} from '../../../../../../src/shared/bots/bot-goal-rollup-cards'
import {
  goalRollupRowState,
  proposalSnoozedUntil,
  waitsInBriefing
} from '../../../../../../src/shared/bots/bot-goal-rollup-row'
import { PROSE_HTTP_URL_SOURCE } from '../../../../../../src/shared/text/prose-url-boundary'
import { useHostBotsEntry } from '../../../../bots/host-bot-store'
import type { PhoneBot } from '../../../../bots/host-bots-operations'
import { formatPhoneSnoozeTime } from '../../../../bots/items/bot-item-snooze-time'
import { useNow } from '../../../../hooks/use-now'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { openExternalLink } from '../../../../platform/external-links/external-link'
import { pressedStyle, typography } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { scaledType } from '../messages/mobile-native-chat-message-styles'
import { MobileNativeChatNoticePill } from '../notices/MobileNativeChatNoticePill'
import { useMobileNativeChatDisclosure } from '../viewport/mobile-native-chat-disclosure-store'
import { useMobileBotCardHost } from './mobile-bot-card-host'
import {
  mobileBriefingName,
  mobileFilteredBecause,
  mobileProposalOutcome,
  mobileProposalReach,
  mobileProposalStarted,
  mobileWaitsElsewhere
} from './mobile-goal-card-copy'
import type { MobileProposal } from './mobile-goal-card-operations'
import {
  goalCardStyles,
  MobileGoalAsk,
  MobileGoalCard,
  MobileGoalCardEntry,
  MobileGoalMates,
  MobileGoalUnread
} from './MobileGoalCardParts'
import { useMobileAnswering, useMobileHostReach } from './use-mobile-answering'
import {
  useMobileBriefedProposals,
  type MobileBriefedProposals,
  type MobileProposalAnswer
} from './use-mobile-briefed-proposals'

type Reading = MobileBriefedProposals & {
  rollupId: string
  bots: ReadonlyMap<string, PhoneBot>
  /** Their computer can be reached, so an answer would arrive. */
  reachable: boolean
  now: number
  fontScale: number
}

export function MobileGoalRollupCard({
  card,
  fontScale
}: {
  card: GoalRollupCard
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  const host = useMobileBotCardHost()
  const now = useNow(60_000)
  const refs = useMemo(() => goalRollupRefs(card), [card])
  const client = host?.client ?? null
  const read = useMobileBriefedProposals(client, card.rollupId, refs)
  const { reachable, offline } = useMobileHostReach(client)
  const listed = useHostBotsEntry(host?.hostKey ?? null)?.bots
  const bots = useMemo(() => new Map((listed ?? []).map((bot) => [bot.id, bot])), [listed])
  const [showsMore, setShowsMore] = useMobileNativeChatDisclosure(`${card.rollupId}:more`, false)
  const [showsFiltered, setShowsFiltered] = useMobileNativeChatDisclosure(
    `${card.rollupId}:filtered`,
    false
  )
  const reading: Reading = { ...read, rollupId: card.rollupId, bots, reachable, now, fontScale }
  const counts = goalRollupCounts(card)
  const meta = scaledType(typography.metaSize, fontScale, 4)
  const { more, filtered, waiting } = card
  return (
    <MobileGoalCard
      heading={mobileBriefingName(card, t)}
      aside={
        card.briefing === 'urgent'
          ? undefined
          : t('chat.botCards.goals.from', '{{proposals}} from {{count}} bots', {
              proposals: counts.proposals,
              count: counts.bots,
              defaultValue_one: '{{proposals}} from {{count}} bot'
            })
      }
      fontScale={fontScale}
      testID={`goal-rollup-card:${card.rollupId}`}
    >
      {card.summary ? (
        <Text style={[styles.summary, scaledType(typography.bodySize, fontScale, 4)]}>
          {card.summary}
        </Text>
      ) : null}
      {card.rows.map((row) => (
        <Row key={row.id} row={row} reading={reading} />
      ))}
      {more.length > 0 || filtered.length > 0 || waiting > 0 ? (
        <View style={styles.foot}>
          {more.length > 0 ? (
            <Fold
              open={showsMore}
              onToggle={() => setShowsMore(!showsMore)}
              label={t('chat.botCards.goals.more', '{{count}} more', { count: more.length })}
              fontScale={fontScale}
            />
          ) : null}
          {filtered.length > 0 ? (
            <Fold
              open={showsFiltered}
              onToggle={() => setShowsFiltered(!showsFiltered)}
              label={t('chat.botCards.goals.filtered', '{{count}} filtered', {
                count: filtered.length
              })}
              fontScale={fontScale}
            />
          ) : null}
          {waiting > 0 ? (
            <Text style={[styles.muted, styles.footText, meta]}>
              {t('chat.botCards.goals.waiting', '{{count}} still waiting in earlier briefings', {
                count: waiting
              })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {showsMore ? more.map((row) => <Row key={row.id} row={row} reading={reading} />) : null}
      {showsFiltered
        ? filtered.map((row) => (
            <Row
              key={row.id}
              row={row}
              reading={reading}
              because={mobileFilteredBecause(row.reason, t)}
            />
          ))
        : null}
      {card.handledCount > 0 ? (
        <View style={styles.foot}>
          <Text style={[styles.muted, styles.footText, meta]}>
            {t('chat.botCards.goals.handled', 'Handled without asking ({{count}}): {{what}}', {
              count: card.handledCount,
              what: card.handled.join('; ')
            })}
          </Text>
        </View>
      ) : null}
      {host ? (
        <MobileGoalUnread
          hostLabel={host.hostLabel}
          offline={offline}
          failed={read.failed}
          onRetry={read.retry}
          fontScale={fontScale}
        />
      ) : null}
    </MobileGoalCard>
  )
}

function Fold({
  open,
  onToggle,
  label,
  fontScale
}: {
  open: boolean
  onToggle: () => void
  label: string
  fontScale: number
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(goalCardStyles)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      hitSlop={4}
      onPress={onToggle}
      style={({ pressed }) => [styles.fold, pressed && pressedStyle]}
    >
      <Chevron size={14} color={colors.textMuted} />
      <Text style={[styles.muted, scaledType(typography.metaSize, fontScale, 4)]}>{label}</Text>
    </Pressable>
  )
}

/** How a proposal stands once there is nothing to decide here; null while it waits. */
function useStanding(
  proposal: MobileProposal | undefined,
  botName: string,
  gone: boolean,
  reading: Reading
): string | null {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  if (!proposal) {
    return gone ? t('chat.botCards.goals.withdrawn', 'No longer applies') : null
  }
  const outcome = mobileProposalOutcome(proposal, t)
  const snoozedUntil = proposalSnoozedUntil(proposal, reading.now)
  if (outcome || snoozedUntil !== null) {
    return (
      outcome ??
      t('bots.items.snooze.until', 'Snoozed until {{when}}', {
        when: formatPhoneSnoozeTime(snoozedUntil ?? 0, reading.now, intlLocale)
      })
    )
  }
  return waitsInBriefing(proposal, reading.rollupId)
    ? null
    : mobileWaitsElsewhere(proposal, botName, t)
}

function Row({
  row,
  reading,
  because
}: {
  row: GoalRollupRow
  reading: Reading
  /** Why it was put aside, for a filtered one. */
  because?: string
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  const host = useMobileBotCardHost()
  const { rollupId, bots, fontScale, now, proposals, unread } = reading
  const { lead, proposal, others, apart, known } = goalRollupRowState(row, rollupId, proposals, {
    unread
  })
  const answering = useMobileAnswering(!known || !reading.reachable)
  const bot = bots.get(lead.botId)
  const nameOf = (ref: GoalRollupRef): string => bots.get(ref.botId)?.name ?? ref.botName
  const executor = goalExecutorName(lead, (id) => bots.get(id)?.name)
  const gone = known && !proposal
  const standing = useStanding(proposal, nameOf(lead), gone, reading)
  const started = mobileProposalStarted(proposal)
  /** The bot that has its item: the one that started on it, or the one that already was. */
  const worksOnIt =
    started || proposal?.coveredBy
      ? bots.get(proposal?.coveredBy?.botId ?? proposal?.assigneeBotId ?? lead.botId)
      : undefined
  const meta = scaledType(typography.metaSize, fontScale, 4)
  const about = [proposal && !started ? mobileProposalReach(proposal, executor, t) : null, because]
  const mateOf = (
    ref: GoalRollupRef,
    mate: MobileProposal | undefined,
    outcome: string | null
  ) => ({
    id: ref.id,
    title: mate?.title ?? ref.title,
    botName: nameOf(ref),
    outcome
  })
  const snoozeUntil = botItemSnoozePresets(now).find(({ id }) => id === 'tomorrow')?.at
  const pills = proposal && bot && waitsInBriefing(proposal, rollupId)
  const waits = proposal?.state === 'presented'
  const disabled = answering.busy || !known || !reading.reachable
  const answer = (given: MobileProposalAnswer): void =>
    answering.run(() =>
      reading.answer(
        lead,
        given,
        others.map(({ id }) => id)
      )
    )
  return (
    <MobileGoalCardEntry
      bot={bot}
      botName={lead.botName}
      about={about.filter(Boolean).join(' · ')}
      standing={standing}
      started={started}
      title={proposal?.title ?? lead.title}
      settled={gone || (proposal !== undefined && !waits)}
      fontScale={fontScale}
    >
      {proposal ? <Reason text={proposal.why} fontScale={fontScale} /> : null}
      {proposal && waits ? <MobileGoalAsk proposal={proposal} fontScale={fontScale} /> : null}
      <MobileGoalMates
        mates={[
          ...others.map((ref) => mateOf(ref, proposals.get(ref.id), null)),
          ...apart.map(({ ref, proposal: mate }) =>
            mateOf(
              ref,
              mate,
              mobileProposalOutcome(mate, t) ?? mobileWaitsElsewhere(mate, nameOf(ref), t)
            )
          )
        ]}
        fontScale={fontScale}
      />
      {answering.error ? <Text style={[styles.error, meta]}>{answering.error}</Text> : null}
      {pills ? (
        <View style={styles.actions}>
          <MobileNativeChatNoticePill
            label={t('chat.botCards.goals.goAhead', 'Go ahead')}
            primary
            disabled={disabled}
            onPress={() => answer({ action: 'accept' })}
          />
          <MobileNativeChatNoticePill
            label={t('chat.botCards.offer.notNow', 'Not now')}
            disabled={disabled}
            onPress={() => answer({ action: 'not_now' })}
          />
          {snoozeUntil !== undefined &&
          proposal.rollupId &&
          proposalSnoozedUntil(proposal, now) === null ? (
            <MobileNativeChatNoticePill
              label={t('bots.items.snooze.menu', 'Snooze')}
              disabled={disabled}
              onPress={() => answer({ action: 'snooze', until: snoozeUntil })}
            />
          ) : null}
        </View>
      ) : null}
      {worksOnIt && host ? (
        <View style={styles.actions}>
          <MobileNativeChatNoticePill
            label={t('chat.agentMessage.open', 'Open {{name}}', { name: worksOnIt.name })}
            onPress={() => host.openBotHome(worksOnIt)}
          />
        </View>
      ) : null}
    </MobileGoalCardEntry>
  )
}

/** Why, in its bot's words, with each address as a short link. */
function Reason({ text, fontScale }: { text: string; fontScale: number }): React.JSX.Element {
  const styles = useThemedStyles(goalCardStyles)
  const pieces: React.ReactNode[] = []
  let end = 0
  for (const { 0: link, index } of text.matchAll(new RegExp(PROSE_HTTP_URL_SOURCE, 'giu'))) {
    pieces.push(
      text.slice(end, index),
      <Text
        key={index}
        accessibilityRole="link"
        style={styles.link}
        onPress={() => void openExternalLink(link)}
      >
        {`${suggestionLinkLabel(link)}\u00a0↗`}
      </Text>
    )
    end = index + link.length
  }
  return (
    <Text style={[styles.muted, scaledType(typography.metaSize, fontScale, 4)]}>
      {pieces}
      {text.slice(end)}
    </Text>
  )
}
