import { useEffect } from 'react'
import type { SmartWorkspaceNameFieldProps } from './smart-workspace-name-field-model'
import { useWorkItemSourceSearch } from '../source-search/use-work-item-source-search'
import { useSmartWorkspaceFieldFocusControls } from './use-smart-workspace-field-focus-controls'
import { useSmartWorkspaceNameFieldActions } from './use-smart-workspace-name-field-actions'
import { getSmartWorkspaceNameFieldCopy } from './smart-workspace-name-field-copy'
import { useTranslate } from '@/i18n/use-translate'

export function useSmartWorkspaceNameFieldController(props: SmartWorkspaceNameFieldProps) {
  const t = useTranslate()
  const search = useWorkItemSourceSearch({
    ...props,
    defaultLinearWorkspaceId: 'all',
    typedTextEnabled: true,
    gitlabEnabled: Boolean(props.onGitLabItemSelect)
  })
  const focus = useSmartWorkspaceFieldFocusControls({
    props: {
      selectedSource: props.selectedSource,
      inputRef: props.inputRef,
      disabled: search.disabled
    },
    state: search
  })
  const { selectedSource, onActiveSourceModeChange } = props
  const { mode: sourceMode } = search
  useEffect(() => {
    onActiveSourceModeChange?.(sourceMode)
  }, [sourceMode, onActiveSourceModeChange])
  const handleModeChange = (mode: typeof search.mode): void => {
    search.setMode(mode)
    if (!search.disabled && mode !== 'text' && selectedSource === null) {
      focus.markSourcePopoverUserEngaged()
      focus.setOpen(true)
    } else {
      focus.setOpen(false)
    }
    focus.cancelLocalInputFocusFrame()
    focus.localInputFocusFrameRef.current = requestAnimationFrame(() => {
      focus.localInputFocusFrameRef.current = null
      focus.localInputRef.current?.focus({ preventScroll: true })
    })
  }
  const foundation = {
    ...props,
    ...search,
    ...focus,
    allowCrossRepoProjectAdd: props.allowCrossRepoProjectAdd ?? true
  }
  const actions = useSmartWorkspaceNameFieldActions(foundation)
  const copy = getSmartWorkspaceNameFieldCopy(
    {
      ...search,
      disabledPlaceholder: props.disabledPlaceholder
    },
    t
  )
  return {
    ...foundation,
    ...actions,
    ...copy,
    handleModeChange,
    open: focus.open && !search.crossRepoPrompt && !search.disabled && search.mode !== 'text'
  }
}
export type SmartWorkspaceNameFieldController = ReturnType<
  typeof useSmartWorkspaceNameFieldController
>
