import { useId } from 'react'
import { Check } from 'lucide-react'
import { CopyTextButton } from '@/components/clipboard/CopyTextButton'
import {
  SettingsRow,
  SettingsSaveFeedback
} from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SwapSlot } from '@/components/ui/swap-label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { AvatarDescriptor } from '../../../../../../shared/conversations/people'
import { EditableProfileAvatar } from './EditableProfileAvatar'
import { sanitizeHandleInput, useKnotportProfileEditor } from './use-knotport-profile-editor'
import { StatusBadge } from '@/components/ui/status-badge'
import { SmartTruncate } from '@/components/ui/smart-truncate'

export function KnotportProfileEditorCard(): React.JSX.Element | null {
  const t = useTranslate()
  const idPrefix = useId()
  const fieldId = (name: string): string => `${idPrefix}-${name}`
  const editor = useKnotportProfileEditor()

  if (!editor.cloud) {
    return null
  }

  const {
    cloud,
    profile,
    self,
    readyPeople,
    draft,
    errors,
    avatarDraft,
    isUpdatingAvatar,
    isSaving,
    justSaved,
    isDirty,
    lockedUntil,
    systemTimeZone,
    updateField,
    handleRandomizeAvatar,
    handleUploadAvatarFile,
    handleRemoveUploadedAvatar,
    handleSave
  } = editor

  const currentAvatar: AvatarDescriptor = avatarDraft ??
    profile?.avatar ??
    self?.avatar ?? { source: 'generated', style: 'glass', seed: cloud.userId }

  const accountNumber =
    profile?.accountNumber ??
    (readyPeople?.myHandle && /^\d{9}$/.test(readyPeople.myHandle.replace(/^@/, ''))
      ? readyPeople.myHandle.replace(/^@/, '')
      : null)
  const publicHandle =
    draft.knotportId.trim() ||
    profile?.knotportId ||
    self?.knotportId ||
    readyPeople?.myHandle?.replace(/^@/, '') ||
    accountNumber ||
    null
  const email = profile?.primaryEmail ?? cloud.email

  const handleDescription = lockedUntil
    ? t(
        'settings.knotportAccount.handleLockedUntil',
        'Available to change again on {{date}}{{numberPart}}.',
        {
          date: lockedUntil,
          numberPart: accountNumber ? ` · Account number: ${accountNumber}` : ''
        }
      )
    : accountNumber
      ? t(
          'settings.knotportAccount.handleWithNumberHint',
          'Account number: {{number}} · One ID change per year.',
          { number: accountNumber }
        )
      : t(
          'settings.knotportAccount.handleCooldownHint',
          'You can change your public ID once a year.'
        )

  return (
    <SettingsGroup
      id="knotport-account-profile"
      title={t('settings.knotportAccount.profileTitle', 'Profile')}
      description={t(
        'settings.knotportAccount.profileHint',
        'Choose how contacts and teammates see you.'
      )}
    >
      <div data-settings-row="" className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <EditableProfileAvatar
              avatar={currentAvatar}
              fallbackSeed={cloud.userId}
              name={draft.displayName || email}
              disabled={isUpdatingAvatar || isSaving}
              isUpdating={isUpdatingAvatar}
              onRandomize={() => void handleRandomizeAvatar()}
              onUploadFile={(file) => void handleUploadAvatarFile(file)}
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-foreground">
                  {draft.displayName.trim() || email}
                </p>
                {profile?.primaryEmailVerified ? (
                  <StatusBadge tone="success">
                    <Check className="size-3" />
                    {t('settings.knotportAccount.verifiedBadge', 'Verified')}
                  </StatusBadge>
                ) : null}
              </div>
              {/* As tall as the ID's copy button, which only comes with the profile. */}
              <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <SmartTruncate mode="email" text={email} />
                {publicHandle ? (
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs text-foreground/80">
                    @{publicHandle}
                    <CopyTextButton
                      text={`@${publicHandle}`}
                      label={t('people.card.copyId', 'Copy Knotport ID')}
                    />
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          {/* Reserve the localized action even before upload so a narrow row wraps only once. */}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-remove-avatar=""
            className={currentAvatar.source === 'uploaded' ? undefined : 'invisible'}
            disabled={currentAvatar.source !== 'uploaded' || isUpdatingAvatar || isSaving}
            onClick={() => void handleRemoveUploadedAvatar()}
          >
            {t('settings.knotportAccount.removeAvatar', 'Remove photo')}
          </Button>
        </div>
        <span className="sr-only" role="status">
          {isUpdatingAvatar ? t('settings.knotportAccount.savingAvatar', 'Saving avatar…') : ''}
        </span>
      </div>

      <SettingsRow
        label={t('settings.knotportAccount.displayNameLabel', 'Display name')}
        htmlFor={fieldId('display-name')}
        error={errors.displayName}
        control={
          <Input
            id={fieldId('display-name')}
            value={draft.displayName}
            maxLength={80}
            placeholder={t('settings.knotportAccount.displayNamePlaceholder', 'Your name')}
            aria-invalid={Boolean(errors.displayName) || undefined}
            onChange={(event) => updateField('displayName', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.handleLabel', 'Knotport ID')}
        htmlFor={fieldId('knotport-id')}
        error={errors.knotportId}
        description={handleDescription}
        control={
          <div className="relative flex w-64 max-w-full items-center">
            <span
              aria-hidden
              className="pointer-events-none absolute left-3 font-mono text-xs text-muted-foreground"
            >
              @
            </span>
            <Input
              id={fieldId('knotport-id')}
              variant="code"
              inset="leadingIcon"
              value={draft.knotportId}
              readOnly={Boolean(lockedUntil)}
              maxLength={30}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={
                accountNumber || t('settings.knotportAccount.handlePlaceholder', 'Choose a handle')
              }
              aria-invalid={Boolean(errors.knotportId) || undefined}
              onChange={(event) =>
                updateField('knotportId', sanitizeHandleInput(event.currentTarget.value))
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSave()
                }
              }}
            />
          </div>
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.aboutLabel', 'About')}
        htmlFor={fieldId('about')}
        alignTop
        error={errors.about}
        description={t(
          'settings.knotportAccount.aboutDescription',
          'Shown on your contact profile card.'
        )}
        control={
          <Textarea
            id={fieldId('about')}
            rows={2}
            value={draft.about}
            maxLength={280}
            placeholder={t('settings.knotportAccount.aboutPlaceholder', 'Add a short bio')}
            aria-invalid={Boolean(errors.about) || undefined}
            onChange={(event) => updateField('about', event.currentTarget.value)}
            className="min-h-16 w-64 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.websiteLabel', 'Website')}
        htmlFor={fieldId('website')}
        error={errors.website}
        control={
          <Input
            id={fieldId('website')}
            type="url"
            inputMode="url"
            value={draft.website}
            maxLength={200}
            placeholder={t('settings.knotportAccount.websitePlaceholder', 'https://example.com')}
            aria-invalid={Boolean(errors.website) || undefined}
            onChange={(event) => updateField('website', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.locationLabel', 'Location')}
        htmlFor={fieldId('location')}
        error={errors.location}
        control={
          <Input
            id={fieldId('location')}
            value={draft.location}
            maxLength={120}
            placeholder={t('settings.knotportAccount.locationPlaceholder', 'San Francisco')}
            aria-invalid={Boolean(errors.location) || undefined}
            onChange={(event) => updateField('location', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.timeZoneLabel', 'Time zone')}
        htmlFor={fieldId('time-zone')}
        error={errors.timeZone}
        description={t('settings.knotportAccount.timeZoneDescription', 'Local time zone: {{tz}}', {
          tz: systemTimeZone
        })}
        control={
          // The button waits on the left, so the field keeps the edges of the ones above it.
          <div className="flex max-w-full items-center gap-1.5">
            <SwapSlot present={draft.timeZone.trim() !== systemTimeZone}>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => updateField('timeZone', systemTimeZone)}
              >
                {t('settings.knotportAccount.useLocalTz', 'Use local')}
              </Button>
            </SwapSlot>
            <Input
              id={fieldId('time-zone')}
              variant="code"
              value={draft.timeZone}
              maxLength={80}
              placeholder={systemTimeZone}
              aria-invalid={Boolean(errors.timeZone) || undefined}
              onChange={(event) => updateField('timeZone', event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSave()
                }
              }}
              className="w-64 min-w-0"
            />
          </div>
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.saveChangesRowTitle', 'Profile changes')}
        error={errors.form}
        description={
          <SettingsSaveFeedback
            saved={justSaved && !isDirty}
            confirmation={t('settings.knotportAccount.changesSavedInline', 'All changes saved.')}
            hint={t(
              'settings.knotportAccount.saveChangesHint',
              'Update your public profile on all Knotport devices.'
            )}
          />
        }
        control={
          <Button
            type="button"
            size="sm"
            data-save-profile=""
            disabled={isSaving || !isDirty}
            onClick={() => void handleSave()}
          >
            <BusyButtonLabel
              busy={isSaving}
              busyLabel={t('settings.knotportAccount.savingChanges', 'Saving…')}
            >
              {t('settings.knotportAccount.saveChanges', 'Save changes')}
            </BusyButtonLabel>
          </Button>
        }
      />
    </SettingsGroup>
  )
}
