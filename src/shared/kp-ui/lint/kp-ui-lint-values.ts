// What a block shows before the reader touches it: lists that are lists, numbers where a figure
// needs one, photo searches the service accepts and stops a map can place.
import { isKpUiElement, kpUiChildren, type KpUiElementNode } from '../document/kp-ui-document'
import { readKpUiRepeats } from '../document/kp-ui-each'
import { readKpUiPlaces } from '../document/kp-ui-places'
import { isKpUiHidden, readKpUiProp } from '../document/kp-ui-props'
import { isKpUiList, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { normalizeKpUiImageQuery } from '../kp-ui-image-search'

export type KpUiValueIssue = {
  readonly level: 'error' | 'warning'
  readonly code: 'not-a-list' | 'empty-value' | 'photo-query' | 'map-without-stops' | 'marker-place'
  readonly detail: string
}

/** Props that draw nothing unless they are lists. */
const LIST_PROPS: Readonly<Record<string, readonly string[]>> = {
  Each: ['of'],
  Carousel: ['of'],
  Table: ['data', 'columns'],
  ChoiceGroup: ['options'],
  Select: ['options'],
  Plot: ['series', 'marks', 'notes'],
  Curve: ['points'],
  Donut: ['parts'],
  Flow: ['lanes', 'nodes', 'edges'],
  Matrix: ['cols', 'rows'],
  Timeline: ['tracks', 'milestones'],
  Map: ['markers']
}

/** Props whose value is the point of the tag, so null at the start shows only a dash. */
const VALUE_PROPS: Readonly<Record<string, string>> = { Metric: 'value', Meter: 'value' }

function inRange(value: KpUiValue, limit: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
}

function checkNode(node: KpUiElementNode, scope: KpUiScope, issues: KpUiValueIssue[]): void {
  const where = (prop: string) => `${node.t}.${prop}`
  for (const prop of LIST_PROPS[node.t] ?? []) {
    if (node.p?.[prop] !== undefined && !isKpUiList(readKpUiProp(node, prop, scope))) {
      issues.push({ level: 'error', code: 'not-a-list', detail: where(prop) })
    }
  }
  const valueProp = VALUE_PROPS[node.t]
  if (
    valueProp &&
    node.p?.[valueProp] !== undefined &&
    readKpUiProp(node, valueProp, scope) === null
  ) {
    issues.push({ level: 'warning', code: 'empty-value', detail: where(valueProp) })
  }
  if (
    node.t === 'SearchImage' &&
    normalizeKpUiImageQuery(readKpUiProp(node, 'query', scope)) === null
  ) {
    issues.push({ level: 'error', code: 'photo-query', detail: where('query') })
  }
  if (node.t === 'Map' && readKpUiPlaces(node, scope).length === 0) {
    issues.push({ level: 'error', code: 'map-without-stops', detail: node.t })
  }
  if (node.t === 'MapMarker') {
    const lat = readKpUiProp(node, 'lat', scope)
    const lng = readKpUiProp(node, 'lng', scope) ?? readKpUiProp(node, 'lon', scope)
    if (!inRange(lat, 85.05) || !inRange(lng, 180)) {
      issues.push({
        level: 'error',
        code: 'marker-place',
        detail: String(readKpUiProp(node, 'id', scope))
      })
    }
  }
}

function visit(node: KpUiElementNode, scope: KpUiScope, issues: KpUiValueIssue[]): void {
  if (isKpUiHidden(node, scope)) {
    return
  }
  checkNode(node, scope, issues)
  // A list repeats its children once per item; the first item stands for the rest.
  const repeats = node.t === 'Each' || (node.t === 'Carousel' && node.p?.of !== undefined)
  const inner = repeats ? readKpUiRepeats(node, scope)[0]?.scope : scope
  if (inner === undefined || (node.t === 'If' && !readKpUiProp(node, 'test', scope))) {
    return
  }
  for (const child of kpUiChildren(node)) {
    if (isKpUiElement(child)) {
      visit(child, inner, issues)
    }
  }
}

export function checkKpUiStartingValues(root: KpUiElementNode, scope: KpUiScope): KpUiValueIssue[] {
  const issues: KpUiValueIssue[] = []
  visit(root, scope, issues)
  return issues
}
