// What a briefing's card and a plan's share on the phone: the card, a line naming whose a proposal is
// and how it stands, all that an answer to it does, and what keeps it from being answered.
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Check } from 'lucide-react-native'
import { botInitial } from '../../../../../../src/shared/bots/bot-avatar-fallback'
import { mobileBotAvatarSource } from '../../../../bots/host-bot-row-facts'
import type { PhoneBot } from '../../../../bots/host-bots-operations'
import { MobileBotAvatar } from '../../../../bots/MobileBotAvatar'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle, spacing, typography } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { stylesSheet } from '../agent-messages/mobile-agent-message-card-styles'
import { scaledType } from '../messages/mobile-native-chat-message-styles'
import { MobileNativeChatNoticePill } from '../notices/MobileNativeChatNoticePill'
import type { MobileProposal } from './mobile-goal-card-operations'

export function MobileGoalCard({
  heading,
  aside,
  fontScale,
  testID,
  children
}: {
  heading: string
  aside?: string
  fontScale: number
  testID: string
  children: ReactNode
}): React.JSX.Element {
  const card = useThemedStyles(stylesSheet)
  const styles = useThemedStyles(goalCardStyles)
  const meta = scaledType(typography.metaSize, fontScale, 4)
  return (
    <View style={[card.compactCard, styles.card]} testID={testID}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.heading, meta]}>
          {heading}
        </Text>
        {aside ? <Text style={[styles.muted, meta]}>{aside}</Text> : null}
      </View>
      {children}
    </View>
  )
}

/** One proposal: whose it is and how it stands, what it is, and what goes under it. */
export function MobileGoalCardEntry({
  bot,
  botName,
  lead,
  about,
  standing,
  started = false,
  title,
  settled,
  fontScale,
  children
}: {
  /** Undefined once its host no longer lists it; its name then is the one the card was written with. */
  bot: PhoneBot | undefined
  botName: string
  /** Before the bot: what a plan would answer. */
  lead?: string
  /** After it: how far it reaches. */
  about?: string
  standing: string | null
  started?: boolean
  title: string
  settled: boolean
  fontScale: number
  children?: ReactNode
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(goalCardStyles)
  const meta = scaledType(typography.metaSize, fontScale, 4)
  return (
    <View style={styles.entry}>
      <View style={styles.line}>
        <View style={styles.face}>
          <MobileBotAvatar
            avatar={bot ? mobileBotAvatarSource(bot) : { kind: 'text', text: botInitial(botName) }}
            size={16}
          />
        </View>
        <Text style={[styles.muted, styles.fill, meta]}>
          {lead ? <Text style={!settled && styles.strong}>{`${lead} · `}</Text> : null}
          <Text style={styles.strong}>{bot?.name ?? botName}</Text>
          {about ? ` · ${about}` : null}
        </Text>
        {standing ? (
          <View style={styles.standing}>
            {started ? <Check size={12} color={colors.textMuted} /> : null}
            <Text style={[styles.muted, meta]}>{standing}</Text>
          </View>
        ) : null}
      </View>
      <Text
        style={[
          styles.title,
          settled && styles.settled,
          scaledType(typography.bodySize, fontScale, 4)
        ]}
      >
        {title}
      </Text>
      {children}
    </View>
  )
}

const ASK_LINES = 4

/** What the bot would do on a yes, in its own words. A long one is cut with Show more, so none of what
 *  its owner agrees to is ever out of reach. */
export function MobileGoalAsk({
  proposal: { ask, title },
  fontScale
}: {
  proposal: Pick<MobileProposal, 'ask' | 'title'>
  fontScale: number
}): React.JSX.Element | null {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  const [open, setOpen] = useState(false)
  const [height, setHeight] = useState(0)
  const text = ask.trim()
  // The title already said it.
  if (text === '' || text === title.trim()) {
    return null
  }
  const meta = scaledType(typography.metaSize, fontScale, 4)
  const most = ASK_LINES * meta.lineHeight
  const cut = height > most + 4
  return (
    <View>
      <View style={cut && !open ? [styles.cut, { maxHeight: most }] : undefined}>
        <Text
          style={[styles.ask, meta]}
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        >
          {t('chat.botCards.goals.willDo', 'Will do: {{ask}}', { ask: text })}
        </Text>
      </View>
      {cut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={4}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [styles.fold, pressed && pressedStyle]}
        >
          <Text style={[styles.muted, meta]}>
            {open
              ? t('bots.items.view.showLess', 'Show less')
              : t('bots.items.view.showMore', 'Show more')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

export type MobileGoalMate = {
  id: string
  title: string
  botName: string
  /** How it ended by itself, or where it waits now; null for one the same answer goes to. */
  outcome: string | null
}

/** The other bots' proposals a row or a line stands for, each by its own name, so an answer never
 *  reaches one its owner did not see. */
export function MobileGoalMates({
  mates,
  fontScale
}: {
  mates: readonly MobileGoalMate[]
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  return (
    <>
      {mates.map(({ id, title, botName, outcome }) => (
        <Text key={id} style={[styles.muted, scaledType(typography.metaSize, fontScale, 4)]}>
          {outcome === null
            ? t('chat.botCards.goals.together', 'Answered together: {{title}} · {{bot}}', {
                title,
                bot: botName
              })
            : `${title} · ${botName} · ${outcome}`}
        </Text>
      ))}
    </>
  )
}

/** Why nothing on a card can be answered just now; nothing while it can. */
export function MobileGoalUnread({
  hostLabel,
  offline,
  failed,
  onRetry,
  fontScale
}: {
  hostLabel: string
  offline: boolean
  failed: boolean
  onRetry: () => void
  fontScale: number
}): React.JSX.Element | null {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  if (!offline && !failed) {
    return null
  }
  return (
    <View style={styles.actions}>
      <Text style={[styles.muted, styles.shrink, scaledType(typography.metaSize, fontScale, 4)]}>
        {offline
          ? t('connection.connectionHealth.hostOffline', '{{host}} is offline', { host: hostLabel })
          : t('chat.botCards.goals.unread', 'Could not check how these stand now.')}
      </Text>
      {offline ? null : (
        <MobileNativeChatNoticePill
          label={t('chat.botCards.goals.retry', 'Try again')}
          onPress={onRetry}
        />
      )}
    </View>
  )
}

export const goalCardStyles = themedStyleSheet((colors) => ({
  card: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    paddingBottom: spacing.xs
  },
  heading: { flexShrink: 1, color: colors.textMuted, fontWeight: '600' },
  muted: { color: colors.textMuted },
  strong: { color: colors.textPrimary, fontWeight: '600' },
  ask: { color: colors.textPrimary },
  cut: { overflow: 'hidden' },
  shrink: { flexShrink: 1 },
  summary: { color: colors.textPrimary, paddingBottom: spacing.sm },
  entry: {
    gap: 2,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.separator
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  face: { height: 16, justifyContent: 'center' },
  fill: { flex: 1, minWidth: 0 },
  standing: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs / 2 },
  title: { color: colors.textPrimary, fontWeight: '600' },
  settled: { color: colors.textMuted, fontWeight: '400' },
  link: { color: colors.textSecondary },
  error: { color: colors.statusRed },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs
  },
  foot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.separator
  },
  fold: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs / 2, minHeight: 36 },
  footText: { paddingVertical: spacing.sm }
}))
