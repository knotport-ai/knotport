import { terminalPendingLabel } from './launch-menu/new-tab-agent-menu-model'
import { Suspense, useCallback, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react'
import { CornerDownLeft, MessageSquare, SquareTerminal } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'
import { NativeChatSessionOptionRows } from '../native-chat/session/options/controls/NativeChatSessionOptionRows'
import { hasVisibleSessionOptionRows } from '../native-chat/session/options/controls/native-chat-effort-levels'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import { AgentLaunchSetupPermission } from './AgentLaunchSetupPermission'
import { AgentPickerApplyFooter, type AgentPickerApplyFooterProps } from './AgentPickerApplyFooter'
import { AgentPickerChoiceRows, type AgentPickerChoice } from './agent-picker-search-rows'
import {
  acceptAgentPickerArguments,
  type AgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import {
  agentPickerButtonOrder,
  type AgentPickerDraft,
  type AgentPickerEntry,
  type AgentPickerSurface
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { formatKeybinding } from '../../../../shared/keybindings/formatting'

const AgentLaunchPromptComposer = lazy(() =>
  import('./AgentLaunchPromptComposer').then((m) => ({ default: m.AgentLaunchPromptComposer }))
)

export type AgentLaunchSetupFooterHandle = { launch: (surface: AgentPickerSurface) => void }

/** Chat and Terminal split the row. The filled button is the one Enter commits. */
export function AgentLaunchSurfaceButtons({
  entry,
  surfaces = agentPickerButtonOrder(entry),
  verb,
  disabled,
  unavailable,
  primary,
  onSelect
}: {
  entry: AgentPickerEntry
  surfaces?: readonly AgentPickerSurface[]
  verb: 'launch' | 'open'
  disabled?: boolean
  /** Why a surface can't be chosen now; its button is disabled. */
  unavailable?: Partial<Record<AgentPickerSurface, string>>
  primary: AgentPickerSurface
  onSelect: (surface: AgentPickerSurface) => void
}): React.JSX.Element {
  const t = useTranslate()
  const platform = getShortcutPlatform()
  const surfaceIcon = (surface: AgentPickerSurface) =>
    surface === 'chat' ? <MessageSquare /> : <SquareTerminal />
  const surfaceLabel = (surface: AgentPickerSurface) =>
    verb === 'open'
      ? surface === 'chat'
        ? t('agentPicker.openAsChat', 'Open as chat')
        : t('agentPicker.openAsTerminal', 'Open as terminal')
      : surface === 'chat'
        ? t('agentPicker.launchChat', 'Launch chat')
        : t('agentPicker.launchTerminal', 'Launch terminal')
  return (
    <div className="grid w-full max-w-full auto-cols-fr grid-flow-col gap-2">
      {surfaces.map((next) => {
        const isPrimary = next === primary
        const label = surfaceLabel(next)
        const reason = unavailable?.[next]
        return (
          <Button
            key={next}
            type="button"
            size="sm"
            className="min-w-0 w-full"
            aria-label={label}
            aria-keyshortcuts={
              isPrimary ? 'Enter' : platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter'
            }
            disabled={disabled || reason !== undefined}
            aria-description={reason}
            variant={isPrimary ? 'default' : 'outline'}
            onClick={() => onSelect(next)}
          >
            {surfaceIcon(next)}
            <span className="mr-auto truncate">{label}</span>
            <span aria-hidden="true">
              <ShortcutKeyCombo
                keys={formatKeybinding(isPrimary ? 'Enter' : 'Mod+Enter', platform)}
                renderKey={(key) => (key === 'Enter' ? <CornerDownLeft className="size-3" /> : key)}
                className="gap-0.5 opacity-60"
                keyCapClassName="min-w-0 border-0 bg-transparent p-0 text-2xs text-current shadow-none"
                separatorClassName="text-2xs text-current"
              />
            </span>
          </Button>
        )
      })}
    </div>
  )
}

/** The optional first prompt and the Launch buttons, which send whatever it holds. */
export function AgentLaunchSetupFooter({
  entry,
  ref,
  disabled,
  terminalBlocked,
  onLaunch
}: {
  entry: AgentPickerEntry
  ref?: Ref<AgentLaunchSetupFooterHandle>
  disabled?: boolean
  terminalBlocked?: boolean
  onLaunch: (surface: AgentPickerSurface, prompt?: string) => boolean | void | Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const composer = useRef<NativeChatComposerHandle>(null)
  // A launch asked for while the lazy composer is still loading; it submits on mount.
  const pendingLaunch = useRef(false)
  const attachComposer = useCallback((handle: NativeChatComposerHandle | null): void => {
    composer.current = handle
    if (handle?.submit && pendingLaunch.current) {
      pendingLaunch.current = false
      handle.submit()
    }
  }, [])
  // Enter launches the default way; a Launch button names its own before it submits the prompt.
  const surface = useRef(entry.defaultSurface)
  const launch = (next: AgentPickerSurface): void => {
    if (disabled || (next === 'terminal' && terminalBlocked)) {
      return
    }
    // The composer resolves pastes and pending files, then hands the text to onLaunch.
    surface.current = next
    if (composer.current?.submit) {
      composer.current.submit()
    } else {
      // Launching without the composer would skip its saved draft and paste resolution.
      pendingLaunch.current = true
    }
  }
  useImperativeHandle(ref, () => ({ launch }))
  return (
    <>
      <div
        className="border-t border-border px-3 pt-3 pb-2"
        onKeyDownCapture={(event) => {
          if (event.key === 'Enter') {
            surface.current = entry.defaultSurface
          }
        }}
      >
        <Suspense fallback={<div className="min-h-[54px]" />}>
          <AgentLaunchPromptComposer
            entry={entry}
            composerRef={attachComposer}
            disabled={disabled}
            onLaunch={(prompt) =>
              surface.current === 'terminal' && terminalBlocked
                ? false
                : onLaunch(surface.current, prompt)
            }
          />
        </Suspense>
      </div>
      {/* Why 12px: matches the search row's inset, so the card's edges read balanced. */}
      <div className="flex items-center px-3 pb-3">
        <AgentLaunchSurfaceButtons
          entry={entry}
          disabled={disabled}
          verb="launch"
          primary={entry.defaultSurface}
          unavailable={terminalBlocked ? { terminal: terminalPendingLabel(t) } : undefined}
          onSelect={launch}
        />
      </div>
    </>
  )
}

/** Unified select-mode footer tray (effort, permission, open-as) with no horizontal borders. */
export function AgentLaunchSetupSelectFooter({
  entry,
  draft,
  optionRows,
  currentModel,
  installed,
  searching,
  disabled,
  flat,
  onEdit,
  children
}: {
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  optionRows: readonly SessionOptionDescriptor[]
  currentModel: string | undefined
  installed: boolean
  searching: boolean
  disabled?: boolean
  flat?: boolean
  onEdit: (edit: AgentPickerEdit) => void
  children?: ReactNode
}): React.JSX.Element | null {
  const showOptions = installed && !searching
  const visibleOptions = hasVisibleSessionOptionRows(optionRows)
  const hasPermission = Boolean(entry.keptSetup?.permissions)
  const hasFooter =
    (showOptions && (visibleOptions || hasPermission)) ||
    (Boolean(children) && (installed || searching))
  if (!hasFooter) {
    return null
  }
  return (
    <div
      className={
        flat
          ? 'flex shrink-0 flex-col gap-1 px-2.5 pt-1 pb-2'
          : 'flex shrink-0 flex-col gap-2 bg-muted/45 px-2.5 py-2'
      }
    >
      {showOptions ? (
        <>
          {visibleOptions ? (
            <AgentLaunchSetupOptionBar
              entry={entry}
              optionRows={optionRows}
              currentModel={currentModel}
              onEdit={onEdit}
            />
          ) : null}
          <AgentLaunchSetupPermission {...{ entry, draft, disabled }} onEdit={onEdit} />
        </>
      ) : null}
      {installed || searching ? children : null}
    </div>
  )
}

/** Inline effort and speed toggles for the active agent inside the setup panel. */
export function AgentLaunchSetupOptionBar({
  entry,
  optionRows,
  currentModel,
  inlinePart,
  onEdit
}: {
  entry: AgentPickerEntry
  inlinePart?: 'levels' | 'chips'
  optionRows: readonly SessionOptionDescriptor[]
  currentModel: string | undefined
  onEdit: (edit: AgentPickerEdit) => void
}): React.JSX.Element | null {
  if (!hasVisibleSessionOptionRows(optionRows)) {
    return null
  }
  const controls = (
    <NativeChatSessionOptionRows
      inlinePart={inlinePart}
      options={optionRows}
      shownReason={null}
      pendingIds={new Set()}
      divided={false}
      layout="inline"
      onSet={(option, value) => {
        if (entry.textGeneration && value === 'arguments') {
          return
        }
        onEdit(
          option.id === 'fastMode' || option.id === 'serviceTier'
            ? { kind: 'speed', key: option.id, value: String(value), model: currentModel }
            : { kind: 'choice', patch: { options: { [option.id]: String(value) } } }
        )
      }}
      onAction={() => {}}
    />
  )
  return inlinePart ? (
    controls
  ) : (
    <div className="flex min-w-0 items-center">
      <div className="min-w-0 flex-1">{controls}</div>
    </div>
  )
}

export function AgentLaunchSetupPanelBottom({
  mode,
  entry,
  draft,
  getDraft,
  optionRows,
  currentModel,
  installed,
  searching,
  disabled,
  terminalBlocked,
  composerMenu,
  choices,
  choiceListRef,
  footerRef,
  applyFooter,
  onEdit,
  onUse,
  onFocusSearch,
  children
}: {
  mode: 'launch' | 'select'
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  getDraft: () => AgentPickerDraft | undefined
  optionRows: readonly SessionOptionDescriptor[]
  currentModel: string | undefined
  installed: boolean
  searching: boolean
  disabled?: boolean
  terminalBlocked?: boolean
  composerMenu?: boolean
  choices: readonly AgentPickerChoice[]
  choiceListRef: Ref<HTMLDivElement>
  footerRef: Ref<AgentLaunchSetupFooterHandle>
  applyFooter?: AgentPickerApplyFooterProps
  onEdit: (edit: AgentPickerEdit) => void
  onUse: (draft: AgentPickerDraft) => boolean | void | Promise<boolean>
  onFocusSearch: () => void
  children?: ReactNode
}): React.JSX.Element {
  if (mode === 'select') {
    const choiceRows =
      choices.length > 0 && !searching ? (
        <AgentPickerChoiceRows
          ref={choiceListRef}
          {...{ choices, disabled }}
          onLeaveUp={onFocusSearch}
        />
      ) : null
    if (applyFooter && entry.keptSetup && installed && !searching) {
      const bar = { entry, optionRows, currentModel, onEdit }
      return (
        <div className="flex shrink-0 flex-col gap-2 px-3 pt-1 pb-3">
          <AgentLaunchSetupOptionBar {...bar} inlinePart="levels" />
          <AgentLaunchSetupPermission {...{ entry, draft, disabled }} onEdit={onEdit} />
          {children}
          {choiceRows}
          <AgentPickerApplyFooter
            {...applyFooter}
            actions={<AgentLaunchSetupOptionBar {...bar} inlinePart="chips" />}
          />
        </div>
      )
    }
    return (
      <>
        <AgentLaunchSetupSelectFooter
          {...{ entry, draft, currentModel, installed, searching, disabled }}
          optionRows={optionRows}
          flat={composerMenu}
          onEdit={onEdit}
        >
          {children}
        </AgentLaunchSetupSelectFooter>
        {choiceRows}
        {applyFooter ? <AgentPickerApplyFooter {...applyFooter} /> : null}
      </>
    )
  }
  return (
    <>
      {installed && !searching && hasVisibleSessionOptionRows(optionRows) ? (
        <div className="shrink-0 px-2.5 py-1.5">
          <AgentLaunchSetupOptionBar
            {...{ entry, currentModel }}
            optionRows={optionRows}
            onEdit={onEdit}
          />
        </div>
      ) : null}
      <AgentLaunchSetupFooter
        ref={footerRef}
        entry={entry}
        terminalBlocked={terminalBlocked}
        disabled={disabled}
        onLaunch={(surface, prompt) => {
          const current = getDraft()
          return current
            ? onUse({
                ...acceptAgentPickerArguments(entry, current),
                surface,
                ...(prompt ? { prompt } : {})
              })
            : false
        }}
      />
    </>
  )
}
