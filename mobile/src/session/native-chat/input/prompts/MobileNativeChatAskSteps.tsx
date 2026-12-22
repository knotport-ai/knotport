// An ask card's questions as tabs, each with a check once it is answered.
import { Pressable, ScrollView, Text } from 'react-native'
import { Check } from 'lucide-react-native'
import type { AskPrompt } from '../../../../../../src/shared/native-chat/input/questions/native-chat-ask-types'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { mobileNativeChatAskStylesSheet } from './MobileNativeChatAsk.styles'

export function MobileNativeChatAskSteps({
  questions,
  index,
  isAnswered,
  disabled,
  onShow
}: {
  questions: AskPrompt['questions']
  /** The question on screen. */
  index: number
  isAnswered: (index: number) => boolean
  disabled: boolean
  onShow: (index: number) => void
}): React.JSX.Element {
  const styles = useThemedStyles(mobileNativeChatAskStylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.tabs}
      contentContainerStyle={styles.tabsContent}
      keyboardShouldPersistTaps="always"
    >
      {questions.map((question, i) => (
        <Pressable
          // oxlint-disable-next-line react-doctor/no-array-index-as-key -- Questions are positional: selections are index-addressed and a prompt never reorders them.
          key={i}
          style={({ pressed }) => [
            styles.tab,
            i === index && styles.tabActive,
            pressed && pressedStyle
          ]}
          disabled={disabled}
          onPress={() => onShow(i)}
        >
          <Text style={[styles.tabText, i === index && styles.tabTextActive]} numberOfLines={1}>
            {question.header || t('chat.ask.step', 'Step {{step}}', { step: i + 1 })}
          </Text>
          {isAnswered(i) ? <Check size={11} color={colors.statusGreen} strokeWidth={3} /> : null}
        </Pressable>
      ))}
    </ScrollView>
  )
}
