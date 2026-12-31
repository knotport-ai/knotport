import { useRef, useState } from 'react'
import { StyleSheet, Text, TextInput, View, type KeyDownEvent, type KeyUpEvent } from 'react-native'
import { mobileNativeChatComposerChord } from './mobile-native-chat-composer-chord'
import {
  mobileNativeChatComposerSkillStylesSheet,
  type MobileNativeChatComposerFieldProps
} from './mobile-native-chat-composer-field-skill'
import { MobileNativeChatComposerFieldCopy } from './MobileNativeChatComposerFieldCopy'
import {
  composerInputStylesSheet,
  MESSAGE_MAX_HEIGHT
} from '../../../../components/composer-input/composer-input-styles'
import { useThemedStyles } from '../../../../theme/themed-styles'

export function MobileNativeChatComposerField({
  value,
  skillToken,
  dictationPreview,
  placeholder,
  ref,
  onKeyboardSubmit,
  onKeyboardSteerHead,
  onWebPaste: _onWebPaste,
  maxHeight,
  onKeyDown,
  onKeyUp,
  ...props
}: MobileNativeChatComposerFieldProps) {
  const styles = useThemedStyles(mobileNativeChatComposerSkillStylesSheet)
  const composerInputStyles = useThemedStyles(composerInputStylesSheet)
  // As on the web, a cap only lowers the field's own.
  const cap =
    maxHeight === undefined ? null : { maxHeight: Math.min(maxHeight, MESSAGE_MAX_HEIGHT) }
  const [fieldHeight, setFieldHeight] = useState(0)
  // Heard only where the platform reports hardware keys. It never marks a repeat, so a held chord
  // counts once until its Enter comes up.
  const chordHeld = useRef(false)
  const hardwareKeys = {
    onKeyDown: (event: KeyDownEvent) => {
      onKeyDown?.(event)
      if (event.nativeEvent.key !== 'Enter') {
        chordHeld.current = false
      }
      const chord = mobileNativeChatComposerChord(event.nativeEvent)
      const run = chord === 'steer-head' ? onKeyboardSteerHead : chord && onKeyboardSubmit
      if (!run) {
        return
      }
      event.preventDefault()
      if (!chordHeld.current) {
        chordHeld.current = true
        run()
      }
    },
    onKeyUp: (event: KeyUpEvent) => {
      onKeyUp?.(event)
      if (event.nativeEvent.key === 'Enter') {
        chordHeld.current = false
      }
    }
  }
  // Keep one tree so a skill or dictation coming and going cannot remount the field and drop focus.
  return (
    <View
      style={frameStyles.frame}
      onLayout={(event) => setFieldHeight(event.nativeEvent.layout.height)}
    >
      {skillToken && !dictationPreview ? (
        <TextInput
          ref={ref}
          style={[composerInputStyles.messageText, cap]}
          placeholder={placeholder}
          {...props}
          {...hardwareKeys}
        >
          <Text style={styles.token}>{skillToken}</Text>
          {value.slice(skillToken.length)}
        </TextInput>
      ) : (
        // Stays controlled by the draft while previewing, so typing and selection track it; only its text is hidden.
        <TextInput
          ref={ref}
          value={value}
          style={[composerInputStyles.messageText, cap, dictationPreview && frameStyles.hiddenText]}
          placeholder={dictationPreview ? undefined : placeholder}
          {...props}
          {...hardwareKeys}
        />
      )}
      {dictationPreview ? (
        <MobileNativeChatComposerFieldCopy
          value={value}
          skillToken={skillToken}
          dictationPreview={dictationPreview}
          fieldHeight={fieldHeight}
          scrollTop={0}
        />
      ) : null}
    </View>
  )
}

const frameStyles = StyleSheet.create({
  frame: {
    width: '100%',
    overflow: 'hidden'
  },
  hiddenText: {
    color: 'transparent'
  }
})
