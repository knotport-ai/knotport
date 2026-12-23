import type React from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import { setReadingReviewMode, useReadingReviewMode } from './reading-review-mode'

/** The document toolbar's Reading | Review switch. Marking happens inside the font, on this device. */
export function ReadingReviewToggle(): React.JSX.Element {
  const t = useTranslate()
  const mode = useReadingReviewMode()
  const hint = t('editor.readingReview.hint', 'Underlines possible clichés in English text')
  return (
    <div className="flex min-w-0 items-center gap-2" data-reading-review-toggle="">
      <ToggleGroup
        type="single"
        variant="segmented-pill"
        spacing={0.5}
        value={mode}
        aria-label={t('editor.readingReview.label', 'Document view')}
        onValueChange={(value) => {
          if (value === 'reading' || value === 'review') {
            setReadingReviewMode(value)
          }
        }}
      >
        <ToggleGroupItem value="reading">
          {t('editor.readingReview.reading', 'Reading')}
        </ToggleGroupItem>
        <ToggleGroupItem value="review" title={hint}>
          {t('editor.readingReview.review', 'Review')}
        </ToggleGroupItem>
      </ToggleGroup>
      {mode === 'review' ? (
        <span role="status" title={hint} className="min-w-0 truncate text-xs text-muted-foreground">
          {t('editor.readingReview.active', 'Possible clichés')}
        </span>
      ) : null}
    </div>
  )
}
