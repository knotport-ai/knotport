import React from 'react'
import { ChevronDown, LoaderCircle, Pencil } from 'lucide-react'
import { BadgeOverflow } from '@/components/ui/badge'
import { PropertyBlockItem } from '@/components/ui/property-block'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { GitHubLabelsSettingsLink } from './github-labels-settings-link'

// Labels shown before the rest fold into a "+N" that names them.
const LABEL_COLUMN_LIMIT = 4
const LABEL_PILL_LIMIT = 3

const checkIcon = (
  <svg className="size-2.5" viewBox="0 0 12 12" fill="none">
    <path
      d="M2 6l3 3 5-5"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export function GHEditSectionLabelsColumn({
  localLabels,
  repoLabels,
  repositoryLabelsUrl,
  isPending,
  popoverOpen,
  onPopoverOpenChange,
  onToggle
}: {
  localLabels: string[]
  repoLabels: { data: string[]; loading: boolean; error: string | null }
  repositoryLabelsUrl: string | null
  isPending: boolean
  popoverOpen: boolean
  onPopoverOpenChange: (open: boolean) => void
  onToggle: (label: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <PropertyBlockItem
      label={
        <span className="flex items-center justify-between gap-2">
          <span>{t('auto.components.GitHubItemDialog.217e55d87c', 'Labels')}</span>
          <Popover open={popoverOpen} onOpenChange={onPopoverOpenChange}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={isPending || repoLabels.loading}
                aria-label={t('auto.components.GitHubItemDialog.4ba0132f37', 'Edit labels')}
                className="rounded p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                {isPending ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : (
                  <Pencil className="size-3" />
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent className="popover-scroll-content scrollbar-sleek w-60 p-1" align="end">
              {repoLabels.error ? (
                <div className="px-2 py-3 text-center text-[12px] text-destructive">
                  {repoLabels.error}
                </div>
              ) : null}
              {!repoLabels.error ? (
                <div>
                  {repoLabels.data.map((label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => onToggle(label)}
                      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-[12px] hover:bg-accent"
                    >
                      <span
                        className={cn(
                          'flex size-3.5 items-center justify-center rounded-sm border',
                          localLabels.includes(label)
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input'
                        )}
                      >
                        {localLabels.includes(label) && checkIcon}
                      </span>
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
              <GitHubLabelsSettingsLink
                url={repositoryLabelsUrl}
                separated={!repoLabels.error && repoLabels.data.length > 0}
                onOpen={() => onPopoverOpenChange(false)}
              />
            </PopoverContent>
          </Popover>
        </span>
      }
    >
      {localLabels.length === 0 ? (
        <div className="text-[12px] text-muted-foreground">
          {t('auto.components.GitHubItemDialog.886a64b081', 'None yet')}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {localLabels.slice(0, LABEL_COLUMN_LIMIT).map((name) => (
            <span
              key={name}
              className="inline-flex items-center rounded-md bg-status-wash px-2 py-0.5 text-2xs font-medium text-badge-neutral"
            >
              {name}
            </span>
          ))}
          <BadgeOverflow variant="tag" hidden={localLabels.slice(LABEL_COLUMN_LIMIT)} />
        </div>
      )}
    </PropertyBlockItem>
  )
}

export function GHEditSectionLabelsPill({
  localLabels,
  repoLabels,
  repositoryLabelsUrl,
  isPending,
  popoverOpen,
  onPopoverOpenChange,
  onToggle
}: {
  localLabels: string[]
  repoLabels: { data: string[]; loading: boolean; error: string | null }
  repositoryLabelsUrl: string | null
  isPending: boolean
  popoverOpen: boolean
  onPopoverOpenChange: (open: boolean) => void
  onToggle: (label: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Popover open={popoverOpen} onOpenChange={onPopoverOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={isPending || repoLabels.loading}
          className="group/labels inline-flex items-center gap-1 rounded-[7px] bg-status-wash px-2 py-0.5 text-2xs text-badge-neutral transition-colors hover:bg-status-wash-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          {localLabels.length === 0 ? (
            <span className="text-muted-foreground">
              {t('auto.components.GitHubItemDialog.f41ec96c13', '+ Label')}
            </span>
          ) : (
            <>
              {localLabels.slice(0, LABEL_PILL_LIMIT).map((name) => (
                <span key={name} className="text-[10px] text-muted-foreground">
                  {name}
                </span>
              ))}
              {/* The pill opens the label list, so the folded names stay one click away. */}
              <BadgeOverflow
                variant="tag"
                focusable={false}
                hidden={localLabels.slice(LABEL_PILL_LIMIT)}
              />
            </>
          )}
          {isPending ? (
            <LoaderCircle className="size-3 animate-spin text-muted-foreground" />
          ) : (
            <ChevronDown className="size-2.5 opacity-50" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="popover-scroll-content scrollbar-sleek w-52 p-1" align="start">
        {repoLabels.error ? (
          <div className="px-2 py-3 text-center text-[12px] text-destructive">
            {repoLabels.error}
          </div>
        ) : null}
        {!repoLabels.error ? (
          <div>
            {repoLabels.data.map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => onToggle(label)}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-[12px] hover:bg-accent"
              >
                <span
                  className={cn(
                    'flex size-3.5 items-center justify-center rounded-sm border',
                    localLabels.includes(label)
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input'
                  )}
                >
                  {localLabels.includes(label) && checkIcon}
                </span>
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <GitHubLabelsSettingsLink
          url={repositoryLabelsUrl}
          separated={!repoLabels.error && repoLabels.data.length > 0}
          onOpen={() => onPopoverOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
