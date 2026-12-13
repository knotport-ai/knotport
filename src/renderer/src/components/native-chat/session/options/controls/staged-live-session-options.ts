import { useState } from 'react'
import { sortNativeChatSessionOptions } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-snapshot'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  hasSwitchableUltracodeDescriptor,
  isEffortLevelsDescriptor,
  isSwitchableEffortDescriptor
} from './native-chat-effort-levels'

function patchDescriptorValue(
  descriptor: SessionOptionDescriptor,
  value: SessionOptionValue | undefined
): SessionOptionDescriptor {
  if (value === undefined) {
    return descriptor
  }
  if (descriptor.kind.type === 'select' && typeof value === 'string') {
    return {
      ...descriptor,
      valueSource: 'applied',
      kind: { ...descriptor.kind, currentValue: value }
    }
  }
  if (descriptor.kind.type === 'boolean' && typeof value === 'boolean') {
    return {
      ...descriptor,
      valueSource: 'applied',
      kind: { ...descriptor.kind, currentValue: value }
    }
  }
  return descriptor
}

function projectStagedSnapshot(
  model: SessionOptionDescriptor,
  options: readonly SessionOptionDescriptor[],
  staged: Readonly<Record<string, SessionOptionValue>>,
  previewSnapshot?: SessionOptionsSurface['previewSnapshot']
): { stagedModel: SessionOptionDescriptor; stagedOptions: readonly SessionOptionDescriptor[] } {
  if (Object.keys(staged).length === 0) {
    return { stagedModel: model, stagedOptions: options }
  }
  if (previewSnapshot) {
    const previewed = previewSnapshot(staged)
    const previewedModel = previewed.find((descriptor) => descriptor.category === 'model')
    if (previewedModel) {
      return {
        stagedModel: previewedModel,
        stagedOptions: sortNativeChatSessionOptions(previewed).filter(
          (descriptor) => descriptor.id !== 'interactionMode'
        )
      }
    }
  }
  return {
    stagedModel: patchDescriptorValue(model, staged[model.id]),
    stagedOptions: options.map((descriptor) =>
      patchDescriptorValue(descriptor, staged[descriptor.id])
    )
  }
}

function isStagedValueValidForDescriptor(
  descriptor: SessionOptionDescriptor | undefined,
  value: SessionOptionValue
): boolean {
  if (!descriptor || !descriptor.settable) {
    return false
  }
  if (
    isEffortLevelsDescriptor(descriptor) &&
    !isSwitchableEffortDescriptor(descriptor) &&
    !hasSwitchableUltracodeDescriptor(descriptor)
  ) {
    return false
  }
  if (descriptor.kind.type === 'boolean') {
    return typeof value === 'boolean'
  }
  return (
    typeof value === 'string' && descriptor.kind.choices.some((choice) => choice.value === value)
  )
}

function normalizeStagedOverrides(
  current: Readonly<Record<string, SessionOptionValue>>,
  descriptorId: string,
  value: SessionOptionValue,
  model: SessionOptionDescriptor,
  options: readonly SessionOptionDescriptor[],
  previewSnapshot?: SessionOptionsSurface['previewSnapshot']
): Record<string, SessionOptionValue> {
  const committedModelValue =
    model.fallbackModel ?? (model.kind.type === 'select' ? model.kind.currentValue : undefined)
  const next: Record<string, SessionOptionValue> = { ...current }

  if (descriptorId === model.id) {
    const matchesCommittedModel =
      value === committedModelValue &&
      model.valueSource !== 'unknown' &&
      model.valueSource !== 'default'
    if (matchesCommittedModel) {
      delete next[model.id]
    } else {
      next[model.id] = value
    }
    if (previewSnapshot) {
      const modelOnly = matchesCommittedModel ? {} : { [model.id]: value }
      const { stagedOptions: nextModelOptions } = projectStagedSnapshot(
        model,
        options,
        modelOnly,
        previewSnapshot
      )
      for (const [key, stagedValue] of Object.entries(next)) {
        if (key === model.id) {
          continue
        }
        const candidate = nextModelOptions.find((item) => item.id === key)
        if (!isStagedValueValidForDescriptor(candidate, stagedValue)) {
          delete next[key]
        } else if (matchesCommittedModel) {
          const committed = options.find((item) => item.id === key)
          if (
            committed &&
            committed.valueSource !== 'unknown' &&
            committed.kind.currentValue === stagedValue
          ) {
            delete next[key]
          }
        }
      }
    }
    return next
  }

  const stillOnCommittedModel = next[model.id] === undefined
  const committed = options.find((item) => item.id === descriptorId)
  if (
    stillOnCommittedModel &&
    committed &&
    committed.valueSource !== 'unknown' &&
    committed.kind.currentValue === value
  ) {
    delete next[descriptorId]
  } else {
    next[descriptorId] = value
  }
  return next
}

export function useStagedLiveSessionOptions({
  model,
  options,
  previewSnapshot
}: {
  model: SessionOptionDescriptor
  options: readonly SessionOptionDescriptor[]
  previewSnapshot?: SessionOptionsSurface['previewSnapshot']
}) {
  const [staged, setStaged] = useState<Record<string, SessionOptionValue>>({})

  const { stagedModel, stagedOptions } = projectStagedSnapshot(
    model,
    options,
    staged,
    previewSnapshot
  )

  const committedModelValue =
    model.fallbackModel ?? (model.kind.type === 'select' ? model.kind.currentValue : undefined)
  const modelChanged =
    staged[model.id] !== undefined &&
    (model.valueSource === 'unknown' ||
      model.valueSource === 'default' ||
      staged[model.id] !== committedModelValue)
  const optionChanged = Object.entries(staged).some(([key, value]) => {
    if (key === model.id) {
      return false
    }
    if (
      key === 'effort' &&
      previewSnapshot &&
      !isStagedValueValidForDescriptor(
        stagedOptions.find((item) => item.id === key),
        value
      )
    ) {
      return false
    }
    const committed = options.find((item) => item.id === key)
    return (
      !committed || committed.valueSource === 'unknown' || committed.kind.currentValue !== value
    )
  })

  const stageOption = (descriptor: SessionOptionDescriptor, value: SessionOptionValue): void => {
    setStaged((current) => {
      if (descriptor.id === 'effort' && previewSnapshot) {
        const { stagedOptions } = projectStagedSnapshot(model, options, current, previewSnapshot)
        if (
          !isStagedValueValidForDescriptor(
            stagedOptions.find((item) => item.id === 'effort'),
            value
          )
        ) {
          return current
        }
      }
      return normalizeStagedOverrides(
        current,
        descriptor.id,
        value,
        model,
        options,
        previewSnapshot
      )
    })
  }

  const commitStaged = (
    onSet: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void,
    overrideModelValue?: string
  ): boolean => {
    const effective =
      overrideModelValue !== undefined
        ? normalizeStagedOverrides(
            staged,
            model.id,
            overrideModelValue,
            model,
            options,
            previewSnapshot
          )
        : staged
    const { stagedOptions: effectiveOptions } = projectStagedSnapshot(
      model,
      options,
      effective,
      previewSnapshot
    )
    let changed = false
    const pickedModel = effective[model.id]
    if (
      pickedModel !== undefined &&
      (model.valueSource === 'unknown' ||
        model.valueSource === 'default' ||
        pickedModel !== committedModelValue)
    ) {
      onSet(model, pickedModel)
      changed = true
    }
    for (const [key, value] of Object.entries(effective)) {
      if (key === model.id) {
        continue
      }
      const addedDescriptor = effectiveOptions.find((item) => item.id === key)
      if (
        key === 'effort' &&
        previewSnapshot &&
        !isStagedValueValidForDescriptor(addedDescriptor, value)
      ) {
        continue
      }
      const committedDescriptor = options.find((item) => item.id === key)
      if (committedDescriptor) {
        onSet(committedDescriptor, value)
        changed = true
        continue
      }
      if (addedDescriptor) {
        onSet({ ...addedDescriptor, valueSource: 'unknown' }, value)
        changed = true
      }
    }
    return changed
  }

  return {
    stagedModel,
    stagedOptions,
    isDirty: modelChanged || optionChanged,
    stageOption,
    commitStaged
  }
}
