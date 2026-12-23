import { isKpUiElement, kpUiChildren, type KpUiElementNode } from '../document/kp-ui-document'
import { compileKpUiBlock } from './kp-ui-block-compiler'

/** The first element a source compiles to. */
export function firstKpUiElement(source: string): KpUiElementNode {
  const node = kpUiChildren(compileKpUiBlock(source).root).find(isKpUiElement)
  if (!node) {
    throw new Error('The source has no element')
  }
  return node
}
