// The Bots list's tree rows under a bot, as the desktop sidebar draws them: a chat (its icon badged with its state,
// title, time or live counts, fold chevron) and its workers' paging.
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { pressFoldableRow } from '../../../src/shared/bots/bot-row-press'
import { chatFoldSummary } from '../../../src/shared/bots/bot-chat-tree'
import { botSidebarWorkerPagingLabel } from '../../../src/shared/bots/bot-sidebar-tree'
import { useNow } from '../hooks/use-now'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { MotionView } from '../components/motion/css-transition'
import { pressFeedbackStyle } from '../components/controls/press-feedback'
import { useReduceMotion } from '../platform/accessibility/use-reduced-motion'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { formatTimeAgo } from '../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { setBotChatFold } from './bot-chat-fold-store'
import { setBotChatSteps } from './bot-chat-steps-store'
import type { MobileBotChatPagingFacts, MobileBotChatRowFacts } from './host-bot-row-facts'
import { AVATAR, DEPTH_STEP, LINE_INDENT } from './bot-chat-row-indent'
import { ChatBadgedIcon, useMobileBotChatLabel } from './MobileBotChatLeading'
import { MobileBotTextButton } from './MobileBotTextButton'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'

function ChatRowComponent({
  home,
  facts,
  dimmed,
  isReadOnly,
  onOpen
}: {
  home: Worktree
  facts: MobileBotChatRowFacts
  dimmed: boolean
  isReadOnly: boolean
  /** Opens the bot's home with this chat's tab in front. */
  onOpen: (home: Worktree, paneKey: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const reduceMotion = useReduceMotion()
  const { chat, foldable, open, trailing } = facts
  const now = useNow(30_000, trailing?.kind === 'time')
  const title = chat.origin === 'home' ? t('bots.chats.home', 'Home Chat') : chat.title
  const label = useMobileBotChatLabel(chat, title)
  const text =
    trailing?.kind === 'summary'
      ? chatFoldSummary(t, trailing.counts)
      : trailing?.kind === 'time'
        ? formatTimeAgo(trailing.at, now, t)
        : null
  const toggle = foldable
    ? () => setBotChatFold(facts.hostKey, facts.botId, chat.chatId, open ? 'folded' : 'open')
    : null
  const summaryInFold = Boolean(toggle && trailing?.kind === 'summary' && text)
  const foldLabel = open
    ? t('bots.chats.fold', 'Fold {{name}}', { name: title })
    : t('bots.chats.unfold', 'Unfold {{name}}', { name: title })
  // The phone's chat covers the list, so no row is ever the open one here: tapping the row opens
  // the chat, and tapping the fold control (its running summary and chevron) toggles its workers.
  const press = () =>
    pressFoldableRow(
      {
        active: false,
        folded: foldable && !open,
        open: () => onOpen(home, chatPaneKey(chat.chatId)),
        toggle: null
      },
      { detail: 1 }
    )
  return (
    <View style={styles.chatRow}>
      <Pressable
        style={styles.chatPress}
        disabled={isReadOnly}
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={[label, summaryInFold ? null : text].filter(Boolean).join(', ')}
      >
        {({ pressed }) => (
          <MotionView
            style={[
              styles.chatMain,
              !toggle && styles.chatMainFull,
              pressFeedbackStyle('row', pressed, { fill: colors.translucentFill, reduceMotion })
            ]}
          >
            <View style={styles.chatSlot}>
              <ChatBadgedIcon chat={chat} />
            </View>
            <Text
              style={[styles.title, chat.unread && styles.unread, dimmed && styles.titleDimmed]}
              numberOfLines={1}
            >
              {title}
            </Text>
            {text && !summaryInFold ? (
              <Text style={styles.trailing} numberOfLines={1}>
                {text}
              </Text>
            ) : null}
          </MotionView>
        )}
      </Pressable>
      {toggle ? (
        <Pressable
          style={[styles.foldPress, summaryInFold && styles.foldToggleSummary]}
          disabled={isReadOnly}
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={summaryInFold && text ? `${foldLabel}, ${text}` : foldLabel}
          accessibilityState={{ expanded: open }}
          aria-expanded={open}
        >
          {({ pressed }) => (
            <MotionView
              style={[
                styles.foldToggle,
                pressFeedbackStyle('row', pressed, { fill: colors.translucentFill, reduceMotion })
              ]}
            >
              {summaryInFold ? (
                <Text style={styles.foldSummary} numberOfLines={1}>
                  {text}
                </Text>
              ) : null}
              {open ? (
                <ChevronDown size={14} color={colors.textMuted} />
              ) : (
                <ChevronRight size={14} color={colors.textMuted} />
              )}
            </MotionView>
          )}
        </Pressable>
      ) : null}
    </View>
  )
}

export const MobileBotChatRow = memo(ChatRowComponent, areStructurallyEqual)

function PagingRowComponent({
  facts
}: {
  facts: MobileBotChatPagingFacts
  /** Under a paused bot; its text buttons look the same either way. */
  dimmed: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { paging, steps, stepsKey } = facts
  return (
    <View style={styles.paging}>
      {paging ? (
        <MobileBotTextButton
          label={botSidebarWorkerPagingLabel(t, paging)}
          onPress={() => setBotChatSteps(stepsKey, steps + 1)}
        />
      ) : null}
      {paging && steps > 0 ? <Text style={styles.pagingDot}>·</Text> : null}
      {steps > 0 ? (
        <MobileBotTextButton
          label={t('bots.chats.showFewer', 'Show fewer')}
          onPress={() => setBotChatSteps(stepsKey, 0)}
        />
      ) : null}
    </View>
  )
}

export const MobileBotChatPaging = memo(PagingRowComponent, areStructurallyEqual)

const stylesSheet = themedStyleSheet((colors) => ({
  // The bot row's grid: its padding, the avatar's column and its gap.
  chatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44
  },
  chatPress: { flex: 1, minWidth: 0 },
  chatMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 44,
    paddingLeft: spacing.lg
  },
  chatMainFull: { paddingRight: spacing.lg },
  chatSlot: { width: AVATAR, alignItems: 'center', justifyContent: 'center' },
  // The bot row's title, read or not; unread is the weight alone.
  title: { ...type.rowTitle, flex: 1, minWidth: 0, fontWeight: '500', color: colors.textPrimary },
  unread: { fontWeight: '600' },
  // Under a paused bot: greyer at full opacity.
  titleDimmed: { color: colors.textSecondary },
  // The bot row's age type, so a list's times share one size and edge.
  trailing: { ...type.meta, color: colors.textMuted, flexShrink: 0, maxWidth: '46%' },
  foldPress: { flexShrink: 0 },
  foldToggle: {
    minWidth: 44,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
    paddingLeft: spacing.sm,
    paddingRight: spacing.lg
  },
  foldToggleSummary: { maxWidth: '58%' },
  foldSummary: { ...type.meta, color: colors.textMuted, flexShrink: 1 },
  pagingDot: { ...type.meta, color: colors.textMuted },
  paging: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingLeft: LINE_INDENT + DEPTH_STEP,
    paddingRight: spacing.lg
  }
}))
