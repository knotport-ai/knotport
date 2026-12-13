import type React from 'react'

type TabColorStyle = React.CSSProperties & { '--tab-color'?: string }

export type TabColorAttributes = {
  'data-tab-color'?: string
  style?: TabColorStyle
}

export function normalizeTabColor(color: string | null | undefined): string | null {
  if (!color) {
    return null
  }
  const trimmed = color.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Attach Option B2 whole-tab color attributes while preserving any caller CSS variables. */
export function getTabColorAttributes(
  color: string | null | undefined,
  baseStyle?: React.CSSProperties
): TabColorAttributes {
  const normalized = normalizeTabColor(color)
  if (!normalized) {
    return baseStyle ? { style: baseStyle } : {}
  }
  return {
    'data-tab-color': normalized,
    style: {
      ...baseStyle,
      '--tab-color': normalized
    }
  }
}
