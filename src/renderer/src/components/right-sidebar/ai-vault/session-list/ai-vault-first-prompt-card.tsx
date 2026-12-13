import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Copy, FileText, LoaderCircle, TextCursorInput } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  findKnotportDispatchPreambleStart,
  getKnotportDispatchBriefPointerDispatchId
} from '../../../../../../shared/orchestration/workers/knotport-dispatch-status-prompt'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { AiVaultSessionPromptPreview } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-display'

// Main-process reparsing has no deadline; cap loading for huge or stalled transcripts.
const FULL_FIRST_PROMPT_LOAD_TIMEOUT_MS = 15_000

function canLoadFullFirstPrompt(
  session: Pick<AiVaultSession, 'executionHostId' | 'filePath'>
): boolean {
  return (
    session.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    Boolean(session.filePath.trim()) &&
    typeof window.api.aiVault.getFirstUserPrompt === 'function'
  )
}

export function FirstPromptCard({
  session,
  preview,
  copyHidden = false
}: {
  session: AiVaultSession
  /** Short list-scan text, replaced by the full opening ask when available. */
  preview: AiVaultSessionPromptPreview | null
  copyHidden?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [fullText, setFullText] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)
  const fullTextRef = useRef<string | null>(null)
  const loadPromiseRef = useRef<Promise<string | null> | null>(null)
  // Bumped on unmount/cleanup so a late response cannot write into a dead card.
  const generationRef = useRef(0)

  const { agent, codexHome, executionHostId, filePath, sessionId } = session

  const loadFullPrompt = useCallback((): Promise<string | null> => {
    if (fullTextRef.current != null) {
      return Promise.resolve(fullTextRef.current)
    }
    if (loadPromiseRef.current) {
      return loadPromiseRef.current
    }

    if (!canLoadFullFirstPrompt({ executionHostId, filePath })) {
      // Deps can change to a non-loadable session after mount started `loading`.
      setLoading(false)
      return Promise.resolve(null)
    }
    const getFirstUserPrompt = window.api.aiVault.getFirstUserPrompt
    setLoading(true)

    const generation = generationRef.current
    const isStale = (): boolean => generationRef.current !== generation
    let timeoutId: number | undefined
    const deadline = new Promise<null>((resolve) => {
      timeoutId = window.setTimeout(() => {
        resolve(null)
      }, FULL_FIRST_PROMPT_LOAD_TIMEOUT_MS)
    })

    const promise = Promise.race([
      getFirstUserPrompt({
        agent,
        filePath,
        sessionId,
        executionHostId,
        codexHome
      }),
      deadline
    ])
      .then((result) => {
        if (isStale()) {
          return null
        }
        // A timed-out read lands here as null and falls back to the preview text.
        const prompt = result?.prompt?.trim() || null
        fullTextRef.current = prompt
        setFullText(prompt)
        return prompt
      })
      .catch(() => {
        if (isStale()) {
          return null
        }
        fullTextRef.current = null
        setFullText(null)
        return null
      })
      .finally(() => {
        window.clearTimeout(timeoutId)
        // A stale settle must not clear the live request's dedupe handle.
        if (isStale()) {
          return
        }
        setLoading(false)
        // Left null on timeout/failure so a later copy click can retry.
        loadPromiseRef.current = null
      })

    loadPromiseRef.current = promise
    return promise
  }, [agent, codexHome, executionHostId, filePath, sessionId])

  // List payloads omit full prompts; they load on open or copy, and session.id keys reset state on switches.
  useEffect(
    () => () => {
      generationRef.current += 1
      // Drop the stale dedupe handle so a StrictMode remount starts a request that can clear loading.
      loadPromiseRef.current = null
    },
    []
  )

  const previewText = preview?.text ?? ''
  const displayText = (fullText ?? previewText).trim()
  const displaySource = fullText ? 'first-user-prompt' : preview?.source
  const showEmpty = !loading && !displayText

  const copyFirstPrompt = (): void => {
    setCopying(true)
    // Wait for the full body before falling back to the 220-character list preview.
    void loadFullPrompt()
      .then((loaded) => {
        const copyText = (loaded ?? previewText).trim()
        if (!copyText) {
          return
        }
        return window.api.ui.writeClipboardText(copyText).then(() => {
          setCopied(true)
          toast.success(promptCopiedLabel(loaded ? 'first-user-prompt' : preview?.source))
          window.setTimeout(() => {
            setCopied(false)
          }, 1400)
        })
      })
      .catch(() => {
        // Clipboard / load failures leave the button idle so the user can retry.
      })
      .finally(() => {
        setCopying(false)
      })
  }

  // Briefs run to pages of boilerplate, so every prompt starts folded to one line.
  const brief = isAgentBriefPrompt(displayText)
  const label = brief
    ? t('auto.components.right.sidebar.AiVaultSessionDetails.workerBrief', 'Worker brief')
    : promptSectionLabel(displaySource, t)

  return (
    <section className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          draggable={false}
          onClick={(event) => {
            event.stopPropagation()
            if (!open) {
              void loadFullPrompt()
            }
            setOpen(!open)
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left text-[11.5px] leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {brief ? (
            <FileText className="size-3 shrink-0" />
          ) : (
            <TextCursorInput className="size-3 shrink-0" />
          )}
          <span className="shrink-0 font-medium">{label}</span>
          {!open && !brief && displayText ? (
            <span className="min-w-0 truncate text-muted-foreground/80">{displayText}</span>
          ) : null}
          <ChevronRight
            className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')}
          />
          {loading || copying ? (
            <LoaderCircle className="size-3 shrink-0 animate-spin text-muted-foreground/70" />
          ) : null}
        </button>
        {open && !copyHidden ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            draggable={false}
            disabled={copying || (!displayText && !loading)}
            onClick={(event) => {
              event.stopPropagation()
              copyFirstPrompt()
            }}
            className="size-5 shrink-0"
            aria-label={copyPromptLabel(displaySource, t)}
            title={copyPromptLabel(displaySource, t)}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-1 rounded-md bg-foreground/[0.04] px-2 py-1.5">
          {showEmpty ? (
            <p className="text-[11.5px] leading-4 text-muted-foreground">
              {t(
                'auto.components.right.sidebar.AiVaultSessionDetails.noFirstPromptAvailable',
                'No first prompt available'
              )}
            </p>
          ) : (
            <p className="scrollbar-sleek max-h-40 select-text overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-4 text-foreground/85 [overflow-wrap:anywhere]">
              {displayText ||
                t(
                  'auto.components.right.sidebar.AiVaultSessionDetails.loadingFirstPrompt',
                  'Loading first prompt…'
                )}
            </p>
          )}
        </div>
      ) : null}
    </section>
  )
}

const OTHER_HOST_BRIEF_RE =
  /^(?:<pasted_content[^>]{0,64}>\s*)?You are working inside [^,\n]{1,40}, a multi-agent IDE\./

function isAgentBriefPrompt(text: string): boolean {
  return (
    findKnotportDispatchPreambleStart(text) !== -1 ||
    getKnotportDispatchBriefPointerDispatchId(text) !== null ||
    OTHER_HOST_BRIEF_RE.test(text)
  )
}

function promptSectionLabel(
  source: AiVaultSessionPromptPreview['source'] | undefined,
  t: Translate = translate
): string {
  if (source === 'first-user-prompt') {
    return t('auto.components.right.sidebar.AiVaultSessionDetails.firstPrompt', 'First prompt')
  }
  if (source === 'preview-window') {
    return t('auto.components.right.sidebar.AiVaultSessionDetails.recentPrompt', 'Recent prompt')
  }
  return t('auto.components.right.sidebar.AiVaultSessionDetails.prompt', 'Prompt')
}

function copyPromptLabel(
  source: AiVaultSessionPromptPreview['source'] | undefined,
  t: Translate = translate
): string {
  if (source === 'first-user-prompt') {
    return t(
      'auto.components.right.sidebar.AiVaultSessionDetails.copyFirstPrompt',
      'Copy first prompt'
    )
  }
  if (source === 'preview-window') {
    return t(
      'auto.components.right.sidebar.AiVaultSessionDetails.copyRecentPrompt',
      'Copy recent prompt'
    )
  }
  return t('auto.components.right.sidebar.AiVaultSessionDetails.copyPrompt', 'Copy prompt')
}

function promptCopiedLabel(source: AiVaultSessionPromptPreview['source'] | undefined): string {
  return source === 'first-user-prompt'
    ? translate(
        'auto.components.right.sidebar.AiVaultSessionDetails.firstPromptCopied',
        'First prompt copied'
      )
    : translate(
        'auto.components.right.sidebar.AiVaultSessionDetails.recentPromptCopied',
        'Recent prompt copied'
      )
}
