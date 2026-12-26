import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ContentCard } from '@/components/ui/content-card'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useClipboardTextCopyFeedback } from '@/hooks/clipboard/use-clipboard-text-copy-feedback'

export function AutomationPromptDisclosure({
  prompt,
  plain = false
}: {
  prompt: string
  /** The prompt on the page's own surface under its label, without the tonal card. */
  plain?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const contentId = useId()
  const expandedRef = useRef(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const [promptElement, setPromptElement] = useState<HTMLParagraphElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const { canCopy, copyText, status: copyStatus } = useClipboardTextCopyFeedback(prompt)
  const copyLabel =
    copyStatus === 'copied'
      ? t('auto.components.automations.AutomationPromptDisclosure.copied', 'Copied')
      : copyStatus === 'failed'
        ? t('auto.components.automations.AutomationPromptDisclosure.copyFailed', 'Copy failed')
        : t('auto.components.automations.AutomationPromptDisclosure.copyPrompt', 'Copy prompt')

  const measureOverflow = useCallback((element: HTMLParagraphElement) => {
    const nextOverflows = element.scrollHeight > element.clientHeight + 1
    if (!nextOverflows && document.activeElement === toggleRef.current) {
      element.focus({ preventScroll: true })
    }
    setOverflows((current) => (current === nextOverflows ? current : nextOverflows))
  }, [])

  useEffect(() => {
    if (!promptElement || expanded) {
      return
    }

    const updateOverflow = () => {
      if (!expandedRef.current) {
        measureOverflow(promptElement)
      }
    }
    updateOverflow()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateOverflow)
      return () => window.removeEventListener('resize', updateOverflow)
    }

    const observer = new ResizeObserver(updateOverflow)
    observer.observe(promptElement)
    return () => observer.disconnect()
  }, [expanded, measureOverflow, promptElement])

  const toggleExpanded = (): void => {
    const nextExpanded = !expanded
    expandedRef.current = nextExpanded
    setExpanded(nextExpanded)
  }

  return (
    <ContentCard
      label={t('auto.components.automations.AutomationEditorDialog.058c23cb3f', 'Prompt')}
      actions={
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={copyLabel}
              disabled={!canCopy}
              onClick={() => void copyText()}
              className="-me-1 size-5"
            >
              {copyStatus === 'copied' ? <Check /> : <Copy />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {copyLabel}
          </TooltipContent>
        </Tooltip>
      }
      flush
      plain={plain}
    >
      {/* Why: 15px without the footer keeps the card on the page's 4px rhythm (20px lines). */}
      <div
        className={cn(
          'relative min-w-0',
          plain ? 'pt-0.5' : 'px-3 pt-[11px]',
          overflows || expanded ? 'pb-3' : 'pb-[15px]'
        )}
      >
        <p
          ref={setPromptElement}
          id={contentId}
          tabIndex={-1}
          className={cn(
            'max-w-[80ch] select-text whitespace-pre-wrap text-sm leading-5 text-foreground [overflow-wrap:anywhere] focus-visible:outline-none',
            !expanded && 'line-clamp-6'
          )}
        >
          {prompt}
        </p>
        {overflows && !expanded ? (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-3 h-8 bg-gradient-to-t from-background to-transparent"
            aria-hidden="true"
          />
        ) : null}
      </div>
      {overflows || expanded ? (
        <div
          className={cn(
            'mb-[3px] flex h-7 items-center',
            plain ? '-ms-2' : 'border-t border-border/60 px-1.5'
          )}
        >
          <Button
            ref={toggleRef}
            type="button"
            variant="ghost-muted"
            size="xs"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={toggleExpanded}
          >
            {expanded
              ? t('auto.components.automations.AutomationPromptDisclosure.showLess', 'Show less')
              : t('auto.components.automations.AutomationPromptDisclosure.showMore', 'Show more')}
            <ChevronDown
              className={cn(
                'transition-transform motion-reduce:transition-none',
                expanded && 'rotate-180'
              )}
            />
          </Button>
        </div>
      ) : null}
    </ContentCard>
  )
}
