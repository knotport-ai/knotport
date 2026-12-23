import React from 'react'

/** The source of a fenced block, out of the elements Markdown drew it as. */
export function nativeChatCodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(nativeChatCodeText).join('')
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return nativeChatCodeText(node.props.children)
  }
  return ''
}
