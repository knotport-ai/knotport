import { useId } from 'react'
import { AlertCircle, Check, FolderSearch, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
    (editor.sources !== null && editor.selectedIds.size === 0)

  return (
    <SettingsGroup
      id="knotport-account-profile-card"
      title={t('settings.profileCard.topicsSectionTitle', 'Profile topics & local .md')}
      description={t(
        'settings.profileCard.topicsSectionDescription',
        'Synthesize high-level topic tags from your local agent files. Only topic tags are shared with contacts; source notes stay private on this device.'
      )}
      wrapAction
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-scan-agent-markdown=""
            disabled={editor.isScanning || editor.isBuilding}
            onClick={() => void editor.handleScan()}
          >
            {editor.isScanning ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <FolderSearch className="size-3.5" />
            )}
            {editor.isScanning
              ? t('settings.profileCard.scanningButton', 'Scanning…')
              : editor.sources === null
                ? t('settings.profileCard.scanButton', 'Scan local agent files')
                : t('settings.profileCard.rescanButton', 'Rescan local files')}
          </Button>
          <Button
            type="button"
            size="sm"
            data-build-profile-card=""
            disabled={buildDisabled}
            onClick={() => void editor.handleBuildWithAgent()}
          >
            {editor.isBuilding ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            {editor.isBuilding
              ? t('settings.profileCard.syncingFromMdShort', 'Syncing…')
              : editor.sources !== null && editor.selectedIds.size > 0
                ? t('settings.profileCard.syncSelectedMdButton', 'Sync selected .md')
                : t('settings.profileCard.syncFromMdButton', 'Sync from .md')}
          </Button>
        </div>
      }
    >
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

      <div data-settings-row="" className="py-4">
        <LocalProfileCardPreview
          framed={false}
          showHeader={false}
          compact
          showPrivateEvidence
          displayName={editor.displayName}
          publicHandle={editor.publicHandle}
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

      {editor.scanError ? (
        <div data-settings-row="" className="py-3">
          <p className="text-xs text-destructive">{editor.scanError}</p>
        </div>
      ) : null}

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

      <SettingsRow
        label={t('settings.profileCard.headlineLabel', 'Headline')}
        htmlFor={fieldId('headline')}
        description={t(
          'settings.profileCard.headlineDescription',
          'Your role or short one-line focus shown under your name.'
        )}
        control={
          <Input
            id={fieldId('headline')}
            value={editor.draft.headline}
            maxLength={LOCAL_PROFILE_CARD_MAX_HEADLINE}
            placeholder={t(
              'settings.profileCard.headlinePlaceholder',
              'AI Systems Researcher · Multi-Agent Tools'
            )}
            onChange={(event) => editor.updateDraftField('headline', event.currentTarget.value)}
            className="w-72 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.bioLabel', 'About')}
        htmlFor={fieldId('bio')}
        alignTop
        description={t(
          'settings.profileCard.bioDescription',
          'Concise overview synced with your Knotport profile.'
        )}
        control={
          <Textarea
            id={fieldId('bio')}
            rows={2}
            value={editor.draft.bio}
            maxLength={LOCAL_PROFILE_CARD_MAX_BIO}
            placeholder={t(
              'settings.profileCard.bioPlaceholder',
              'What you are building and how teammates can work with you.'
            )}
            onChange={(event) => editor.updateDraftField('bio', event.currentTarget.value)}
            className="min-h-16 w-72 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.topicsHeading', 'Topics')}
        htmlFor={fieldId('focus-areas')}
        description={t(
          'settings.profileCard.focusAreasDescription',
          'Comma-separated topics, domains, or interests shown on your public card.'
        )}
        control={
          <Input
            id={fieldId('focus-areas')}
            value={editor.draft.focusAreasText}
            placeholder={t(
              'settings.profileCard.focusAreasPlaceholder',
              'AI agent memory, Product interface design'
            )}
            onChange={(event) =>
              editor.updateDraftField('focusAreasText', event.currentTarget.value)
            }
            className="w-72 max-w-full"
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
              'Prefers concise, direct communication\nCares deeply about desktop UI craft'
            )}
            onChange={(event) =>
              editor.updateDraftField('workingStyleText', event.currentTarget.value)
            }
            className="min-h-20 w-72 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.profileCard.actionsRowTitle', 'Profile content')}
        description={
          editor.justSaved && !editor.isDirty ? (
            <span className="inline-flex items-center gap-1 text-foreground/80">
              <Check className="size-3.5 text-status-success" />
              {t('settings.profileCard.savedInline', 'Profile content saved locally.')}
            </span>
          ) : (
            t(
              'settings.profileCard.actionsRowDescription',
              'Stored locally in your Knotport profile.'
            )
          )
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
              type="button"
              size="sm"
              data-save-profile-card=""
              disabled={editor.isSaving || editor.isBuilding || !editor.isDirty}
              onClick={() => void editor.handleSaveManual()}
            >
              {editor.isSaving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t('settings.profileCard.saveButton', 'Save details')}
            </Button>
          </div>
        }
      />
    </SettingsGroup>
  )
}
