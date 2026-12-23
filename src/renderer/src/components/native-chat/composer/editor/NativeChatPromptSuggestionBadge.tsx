import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { NativeChatRisingWords } from '../../streaming-text/NativeChatRiseText'
import { useTranslate } from '@/i18n/use-translate'

/** A clickable Tab key right after the editor's suggestion placeholder.
 *  An invisible copy of the text lays out exactly as the placeholder does, so the key lands where it ends;
 *  the `group/suggestion` wrapper shows it only while that placeholder is showing. */
export function NativeChatPromptSuggestionBadge({
  suggestion,
  rises = false,
  onAccept
}: {
  suggestion: string
  /** The copy is drawn, phrase by phrase, while the placeholder it lies over is held back. */
  rises?: boolean
  onAccept: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      dir="auto"
      className="pointer-events-none absolute inset-0 hidden overflow-hidden text-sm whitespace-break-spaces break-words group-has-[p.is-editor-empty:only-child]/suggestion:block"
    >
      {rises ? (
        <span aria-hidden="true" className="text-chat-foreground-faint">
          <NativeChatRisingWords text={suggestion} />
        </span>
      ) : (
        <span className="invisible">{suggestion}</span>
      )}
      <button
        type="button"
        // Tab already accepts from the keyboard; the button is for pointer and touch.
        tabIndex={-1}
        aria-label={t('components.native-chat.promptSuggestion.accept', 'Accept suggestion')}
        title={t('components.native-chat.promptSuggestion.accept', 'Accept suggestion')}
        className="pointer-events-auto ms-1.5 inline-flex cursor-pointer align-middle opacity-80 hover:opacity-100"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onAccept}
      >
        <ShortcutKeyCombo keys={['Tab']} size="compact" />
      </button>
    </div>
  )
}
