import { useId } from 'react'
import { AlertCircle, FolderSearch, RefreshCw, RotateCcw } from 'lucide-react'
import {
  SettingsRow,
  SettingsSaveFeedback
} from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/input'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Textarea } from '@/components/ui/textarea'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import {
  LOCAL_PROFILE_CARD_MAX_BIO,
  LOCAL_PROFILE_CARD_MAX_HEADLINE
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import { LocalAgentMarkdownSourcesList } from './LocalAgentMarkdownSourcesList'
import { LocalProfileCardPreview } from './LocalProfileCardPreview'
import { useLocalProfileCardEditor } from './use-local-profile-card-editor'

export function KnotportProfileCardSection(): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  const fieldId = (name: string): string => `${idPrefix}-${name}`
  const editor = useLocalProfileCardEditor()

  const buildDisabled =
    editor.isBuilding ||
    editor.isScanning ||
    editor.isSaving ||
    (editor.sources !== null && editor.selectedIds.size === 0) ||
    // Sync would scan first while no list is known; a failed first scan's Try again is the one way.
    (editor.sources === null && Boolean(editor.scanError))

  return (
    <SettingsGroup
      id="knotport-account-profile-card"
      title={t('settings.profileCard.topicsSectionTitle', 'Profile card')}
      description={t(
        'settings.profileCard.topicsSectionDescription',
        'Scan local agent files for topics. Contacts see only topic tags. Source notes stay on this device.'
      )}
      wrapAction
      action={
        <div className="flex flex-wrap items-center gap-2">
          {/* While the failed scan offers Try again, that is the one way to scan again. */}
          <span className={editor.scanError ? 'invisible contents' : 'contents'}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-scan-agent-markdown=""
              disabled={editor.isScanning || editor.isBuilding}
              onClick={() => void editor.handleScan()}
            >
              <BusyButtonLabel
                busy={editor.isScanning}
                busyLabel={t('settings.profileCard.scanningButton', 'Scanning…')}
              >
                <span className="inline-flex items-center gap-1.5">
                  <FolderSearch className="size-3.5" />{' '}
                  {editor.sources === null
                    ? t('settings.profileCard.scanButton', 'Scan local agent files')
                    : t('settings.profileCard.rescanButton', 'Rescan local files')}
                </span>
              </BusyButtonLabel>
            </Button>
          </span>
          <Button
            variant="outline"
            type="button"
            size="sm"
            data-build-profile-card=""
            disabled={buildDisabled}
            onClick={() => void editor.handleBuildWithAgent()}
          >
            <BusyButtonLabel
              busy={editor.isBuilding}
              busyLabel={t('settings.profileCard.syncingFromMdShort', 'Syncing…')}
            >
              <span className="inline-flex items-center gap-1.5">
                <RefreshCw className="size-3.5" />{' '}
                {editor.sources !== null && editor.selectedIds.size > 0
                  ? t('settings.profileCard.syncSelectedMdButton', 'Sync selected .md')
                  : t('settings.profileCard.syncFromMdButton', 'Sync from .md')}
              </span>
            </BusyButtonLabel>
          </Button>
        </div>
      }
    >
      <NoticeSlot open={Boolean(editor.buildError)}>
        {editor.buildError ? (
          <div
            data-settings-row=""
            data-profile-build-error=""
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs text-destructive"
          >
            <span className="inline-flex min-w-0 flex-1 items-start gap-1.5 break-words">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{editor.buildError}</span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={buildDisabled}
              onClick={() => void editor.handleBuildWithAgent()}
            >
              <RefreshCw className="size-3" />
              {t('people.details.retry', 'Retry')}
            </Button>
          </div>
        ) : null}
      </NoticeSlot>

      <div data-settings-row="" className="py-4">
        <LocalProfileCardPreview
          framed={false}
          showHeader={editor.hasContent || editor.isBuilding}
          compact
          showPrivateEvidence
          displayName={editor.displayName}
          avatar={editor.avatar}
          avatarFallbackSeed={editor.cloud?.userId}
          headline={editor.draft.headline}
          bio={editor.draft.bio}
          focusAreas={editor.parsedFocusAreas}
          workingStyle={editor.parsedWorkingStyle}
          workingOnGroups={editor.savedCard?.workingOnGroups}
          sources={editor.savedCard?.sources}
          builtBy={editor.savedCard?.builtBy}
          agentLabel={editor.agentLabel}
          isBuilding={editor.isBuilding}
          onSyncNow={buildDisabled ? undefined : () => void editor.handleBuildWithAgent()}
        />
      </div>

      <NoticeSlot open={Boolean(editor.scanError)}>
        {editor.scanError
          ? (() => {
              const failure = describeLoadFailure(
                editor.scanError,
                t('emptyState.settings.agentMarkdownNoun', 'agent markdown files'),
                t,
                {
                  title: t(
                    'emptyState.settings.agentMarkdownLoadFailed',
                    'Couldn’t load agent markdown files'
                  )
                }
              )
              return (
                <div data-settings-row="">
                  <EmptyState
                    size="row"
                    kind={failure.kind}
                    title={failure.title}
                    description={failure.description}
                    details={failure.details}
                    primaryAction={{
                      retry: true,
                      busy: editor.isScanning,
                      onClick: () => void editor.handleScan()
                    }}
                  />
                </div>
              )
            })()
          : null}
      </NoticeSlot>

      {/* A failed scan keeps the files an earlier one found, but can't say none were found. */}
      <NoticeSlot
        open={editor.sources !== null && !(editor.scanError && editor.sources.length === 0)}
      >
        {editor.sources !== null ? (
          <div data-settings-row="" className="space-y-3 py-4">
            {editor.sources.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'settings.profileCard.noSourcesFound',
                  'No local agent markdown files were found in ~/.claude, ~/.codex, ~/.gemini, ~/.agents, ~/.knotport, or your known workspaces.'
                )}
              </p>
            ) : (
              <LocalAgentMarkdownSourcesList
                sources={editor.sources}
                selectedIds={editor.selectedIds}
                onToggle={editor.toggleSource}
                onSelectAll={editor.selectAllSources}
                onClearSelection={editor.clearSelectedSources}
              />
            )}
          </div>
        ) : null}
      </NoticeSlot>

      <SettingsRow
        label={t('settings.profileCard.headlineLabel', 'Headline')}
        htmlFor={fieldId('headline')}
        description={t(
          'settings.profileCard.headlineDescription',
          'Show your role or focus under your name.'
        )}
        control={
          <Input
            id={fieldId('headline')}
            value={editor.draft.headline}
            maxLength={LOCAL_PROFILE_CARD_MAX_HEADLINE}
            placeholder={t('settings.profileCard.headlinePlaceholder', 'Product designer')}
            onChange={(event) => editor.updateDraftField('headline', event.currentTarget.value)}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.bioLabel', 'About')}
        htmlFor={fieldId('bio')}
        alignTop
        description={t(
          'settings.profileCard.bioDescription',
          'Sync this summary with your Knotport profile.'
        )}
        control={
          <Textarea
            id={fieldId('bio')}
            rows={2}
            value={editor.draft.bio}
            maxLength={LOCAL_PROFILE_CARD_MAX_BIO}
            placeholder={t('settings.profileCard.bioPlaceholder', 'What are you working on?')}
            onChange={(event) => editor.updateDraftField('bio', event.currentTarget.value)}
            className="min-h-16 w-64 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.topicsHeading', 'Topics')}
        htmlFor={fieldId('focus-areas')}
        description={t(
          'settings.profileCard.focusAreasDescription',
          'Separate public topics and interests with commas.'
        )}
        control={
          <Input
            id={fieldId('focus-areas')}
            value={editor.draft.focusAreasText}
            placeholder={t(
              'settings.profileCard.focusAreasPlaceholder',
              'Design, accessibility, writing'
            )}
            onChange={(event) =>
              editor.updateDraftField('focusAreasText', event.currentTarget.value)
            }
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.collaborationStyleHeading', 'Collaboration style')}
        htmlFor={fieldId('working-style')}
        alignTop
        description={t(
          'settings.profileCard.workingStyleDescription',
          'One preference or collaboration note per line.'
        )}
        control={
          <Textarea
            id={fieldId('working-style')}
            rows={3}
            value={editor.draft.workingStyleText}
            placeholder={t(
              'settings.profileCard.workingStylePlaceholder',
              'Share drafts early\nKeep feedback specific'
            )}
            onChange={(event) =>
              editor.updateDraftField('workingStyleText', event.currentTarget.value)
            }
            className="min-h-20 w-64 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.actionsRowTitle', 'Profile content')}
        description={
          <SettingsSaveFeedback
            saved={editor.justSaved && !editor.isDirty}
            confirmation={t('settings.profileCard.savedInline', 'Profile content saved locally.')}
            hint={t(
              'settings.profileCard.actionsRowDescription',
              'Stored locally in your Knotport profile.'
            )}
          />
        }
        control={
          <div className="flex flex-wrap items-center gap-2">
            {editor.hasContent ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-reset-profile-card=""
                disabled={editor.isSaving || editor.isBuilding}
                onClick={() => void editor.handleReset()}
              >
                <RotateCcw className="size-3.5" />
                {t('settings.profileCard.resetButton', 'Reset imported details')}
              </Button>
            ) : null}
            <Button
              variant="outline"
              type="button"
              size="sm"
              data-save-profile-card=""
              disabled={editor.isSaving || editor.isBuilding || !editor.isDirty}
              onClick={() => void editor.handleSaveManual()}
            >
              <BusyButtonLabel busy={editor.isSaving}>
                {t('settings.profileCard.saveButton', 'Save details')}
              </BusyButtonLabel>
            </Button>
          </div>
        }
      />
    </SettingsGroup>
  )
}
