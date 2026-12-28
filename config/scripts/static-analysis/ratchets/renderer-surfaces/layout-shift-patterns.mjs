// What makes a control change size when it is pressed, selected or loaded, read from the source. Each
// pattern has a shared primitive that avoids it; `fix` names it.
import ts from 'typescript-api'

const SETTINGS = 'components/settings/'
const SHARED_SCROLLER_DIRS = ['components/ui/', 'components/settings/section-layout/']

const BUTTON_TAG = /(?:^|\.)(?:button|\w*Button)$/
// These lay every state out at once, so a condition inside them moves nothing.
const RESERVING_TAG = /^(?:BusyButtonLabel|SwapLabel|SwapSlot)$/
const SPINNER = /\b(?:LoadingSpinner|SpinnerFrame|Loader2?|LoaderCircle|animate-spin)\b/
// "Saving…", not a menu's "Remove…".
const PROGRESS_TEXT = /^\W*\w+ing\b[^]*(?:…|\.\.\.)\s*$/i

const WEIGHT_TOKEN = /^font-(?:normal|medium|semibold|bold|extrabold)$/
// A weight that arrives with a state. `[&_strong]:`, `data-[variant=…]:` or a breakpoint is not one.
const STATE_WEIGHT_TOKEN =
  /^(?:\S*:)?(?:(?:group|peer|in|has|not)-)*(?:data-\[(?:state|active|selected|current|unread)|aria-(?:\[)?(?:selected|current|pressed|checked|expanded)|hover|focus|active|checked)\S*:font-(?:medium|semibold|bold|extrabold)$/
// Conditions that change while the label is on screen, unlike `compact` or `variant === 'title'`.
const STATE_CONDITION =
  /active|select|current|checked|pressed|open|unread|read\b|visit|emphasi|highlight|progress|done|playing/i
const RESERVED_WEIGHT = /\b(?:WeightStableLabel|withWeightStableText|weight-reserve(?:-block)?)\b/

const SCROLLS = /(?:^|\s|:)overflow(?:-y)?-(?:auto|scroll)(?:$|\s)/
const RESERVED_LANE =
  /(?:^|\s)(?:scroll-stable(?:-both)?|\[scrollbar-gutter:stable\S*\]|scrollbar-none|[\w-]+-(?:sidebar|list)-scrollbar)(?:$|\s)/

const SIZED_CLASS = /(?:^|\s)(?:size|aspect)-|(?:^|\s)absolute\s(?:.*\s)?inset-0(?:$|\s)/
const HEIGHT_CLASS = /(?:^|\s)h-(?!auto|fit)/
const WIDTH_CLASS = /(?:^|\s)w-(?!auto|fit)/

/** Cheap text test: most files can hold none of the patterns and are not parsed. */
const CANDIDATE =
  /font-(?:medium|semibold|bold|extrabold)|Spinner|Loader|animate-spin|ing\b[^'"`<\n]*(?:…|\.\.\.)|<img\b|Suspense|useState(?:<boolean>)?\(true\)|overflow(?:-y)?-(?:auto|scroll)/

const LOADING_NAME = /load|pending|busy|fetch|check|refresh/i

function tagName(node, tree) {
  return (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText(tree)
}

function isJsxTag(node) {
  return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
}

function some(node, test) {
  return test(node) || Boolean(ts.forEachChild(node, (child) => some(child, test) || undefined))
}

function unwrap(node) {
  return ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node
}

/** The parts of a conditional or an `&&` that may be drawn. */
function branches(node) {
  if (ts.isConditionalExpression(node)) {
    return [unwrap(node.whenTrue), unwrap(node.whenFalse)]
  }
  return ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ? [unwrap(node.right)]
    : []
}

function isEmpty(node) {
  return node.kind === ts.SyntaxKind.NullKeyword || node.getText() === 'undefined'
}

/** Whether `node` is drawn as button content, reached through children and not through a prop. */
function isInButtonLabel(node, tree) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current) || ts.isFunctionLike(current)) {
      return false
    }
    if (isJsxTag(current)) {
      const tag = tagName(current, tree)
      if (RESERVING_TAG.test(tag)) {
        return false
      }
      if (BUTTON_TAG.test(tag)) {
        return true
      }
    }
  }
  return false
}

function showsProgress(node, tree) {
  return some(node, (part) => {
    if (isJsxTag(part)) {
      return SPINNER.test(tagName(part, tree))
    }
    return (
      (ts.isStringLiteralLike(part) || ts.isJsxText(part)) &&
      (PROGRESS_TEXT.test(part.text) || /\banimate-spin\b/.test(part.text))
    )
  })
}

/** `{saving ? 'Saving…' : 'Save'}`: the button is as wide as whichever label shows. */
function busyLabelSwap(node, tree) {
  const parts = branches(node)
  if (!parts.some((part) => showsProgress(part, tree)) || !isInButtonLabel(node, tree)) {
    return false
  }
  // One icon for another keeps the width; one icon for nothing does not.
  return !isIconChoice(node)
}

function isIconChoice(node) {
  const parts = branches(node)
  return parts.length === 2
    ? parts.every((part) => isIconChoice(part))
    : ts.isJsxSelfClosingElement(node)
}

/** Whether the condition is about the row's state: named like one, or the row compared with a chosen id. */
function isStateCondition(node, tree) {
  const condition = ts.isConditionalExpression(node) ? node.condition : node.left
  return (
    STATE_CONDITION.test(condition.getText(tree)) ||
    some(
      condition,
      (part) =>
        ts.isBinaryExpression(part) &&
        part.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        !ts.isStringLiteralLike(part.left) &&
        !ts.isStringLiteralLike(part.right)
    )
  )
}

function weights(node) {
  const found = new Set()
  some(node, (part) => {
    if (ts.isStringLiteralLike(part) || ts.isTemplateLiteralToken(part)) {
      part.text.split(/\s+/).forEach((token) => WEIGHT_TOKEN.test(token) && found.add(token))
    }
    return false
  })
  return [...found].sort().join(' ')
}

function topLevelStatement(node) {
  let current = node
  while (current.parent && !ts.isSourceFile(current.parent)) {
    current = current.parent
  }
  return current
}

function reservesWeight(node, tree) {
  const statement = topLevelStatement(node)
  // A table of classes has no markup of its own, so its file answers for it.
  const scope = some(statement, isJsxTag) ? statement : tree
  return RESERVED_WEIGHT.test(scope.getText(tree))
}

/** A label that turns bolder with its state, outside anything that keeps the bolder width free. */
function unreservedActiveWeight(node, tree) {
  if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
    return (
      node.text.split(/\s+/).some((token) => STATE_WEIGHT_TOKEN.test(token)) &&
      !reservesWeight(node, tree)
    )
  }
  const parts = branches(node)
  if (
    parts.length === 0 ||
    parts.some((part) => some(part, isJsxTag)) ||
    !isStateCondition(node, tree)
  ) {
    return false
  }
  const [first, second = ''] = parts.map(weights)
  // 'font-normal' is what text has anyway.
  const changes =
    first !== second && [first, second].some((found) => found && found !== 'font-normal')
  return changes && !reservesWeight(node, tree)
}

function enclosingClassList(node, tree) {
  let current = node
  while (
    current.parent &&
    !ts.isStatement(current.parent) &&
    !ts.isJsxAttribute(current.parent) &&
    !ts.isPropertyAssignment(current.parent)
  ) {
    current = current.parent
  }
  return current.getText(tree).replace(/['"`,()]/g, ' ')
}

function unstableScroller(node, tree) {
  return (
    (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
    SCROLLS.test(node.text) &&
    !RESERVED_LANE.test(enclosingClassList(node, tree))
  )
}

function attribute(node, name, tree) {
  return node.attributes.properties.find(
    (property) => ts.isJsxAttribute(property) && property.name.getText(tree) === name
  )
}

function nullSuspenseFallback(node, tree) {
  if (!ts.isJsxOpeningElement(node) || !/(?:^|\.)Suspense$/.test(node.tagName.getText(tree))) {
    return false
  }
  const value = attribute(node, 'fallback', tree)?.initializer
  return (
    !value ||
    (ts.isJsxExpression(value) && value.expression !== undefined && isEmpty(value.expression))
  )
}

/** An `<img>` that has no size until its file arrives. A class passed in from outside is not judged. */
function unsizedImage(node, tree) {
  if (
    !(ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) ||
    node.tagName.getText(tree) !== 'img'
  ) {
    return false
  }
  if (attribute(node, 'width', tree) && attribute(node, 'height', tree)) {
    return false
  }
  const style = attribute(node, 'style', tree)?.getText(tree) ?? ''
  if (/\baspectRatio\b/.test(style) || (/\bwidth\b/.test(style) && /\bheight\b/.test(style))) {
    return false
  }
  const className = attribute(node, 'className', tree)
  const classes = (className?.getText(tree) ?? '').replace(/['"`,(){}]/g, ' ')
  if (SIZED_CLASS.test(classes) || (HEIGHT_CLASS.test(classes) && WIDTH_CLASS.test(classes))) {
    return false
  }
  return (
    !className ||
    !some(
      className,
      (part) => ts.isIdentifier(part) && part !== className.name && /className$/i.test(part.text)
    )
  )
}

/** `const [loading, setLoading] = useState(true)`: every visit starts from nothing. */
function loadingFromTrue(node, tree) {
  return (
    ts.isVariableDeclaration(node) &&
    ts.isArrayBindingPattern(node.name) &&
    LOADING_NAME.test(node.name.getText(tree)) &&
    node.initializer !== undefined &&
    /^(?:React\.)?useState(?:<boolean>)?\(true\)$/.test(node.initializer.getText(tree))
  )
}

export const PATTERNS = {
  'busy-label-swap': {
    label: 'buttons whose label is swapped while busy',
    fix: 'Give the Button `busy` and `busyLabel`, or put the labels in a SwapLabel.',
    applies: () => true,
    matches: busyLabelSwap
  },
  'unreserved-active-weight': {
    label: 'labels that turn bolder without reserved width',
    fix: 'Wrap the label in WeightStableLabel.',
    applies: () => true,
    matches: unreservedActiveWeight
  },
  'unstable-shared-scroller': {
    label: 'shared scrollers without a reserved scrollbar lane',
    fix: 'Add `scroll-stable` (or `scroll-stable-both` for centred content).',
    applies: (file) => SHARED_SCROLLER_DIRS.some((dir) => file.startsWith(dir)),
    matches: unstableScroller
  },
  'null-suspense-fallback': {
    label: 'Settings Suspense boundaries that draw nothing while loading',
    fix: 'Use a Skeleton as tall as the loaded content.',
    applies: (file) => file.startsWith(SETTINGS),
    matches: nullSuspenseFallback
  },
  'unsized-image': {
    label: 'images without a size before they load',
    fix: 'Use AspectMedia, or set width and height.',
    applies: () => true,
    matches: unsizedImage
  },
  'loading-from-true': {
    label: 'Settings values that load from nothing on every visit',
    fix: 'Load through useCachedAsync and draw SettingsAsyncRows.',
    applies: (file) => file.startsWith(SETTINGS),
    matches: loadingFromTrue
  }
}

/** How often each pattern occurs in one file, whose path starts below `src/renderer/src/`. */
export function countPatterns(file, source) {
  if (!CANDIDATE.test(source)) {
    return {}
  }
  const active = Object.entries(PATTERNS).filter(([, pattern]) => pattern.applies(file))
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const counts = {}
  const visit = (node, open) => {
    // A condition inside one that already counts is the same change of width.
    const next = open.filter(([name, pattern]) => {
      if (!pattern.matches(node, tree)) {
        return true
      }
      counts[name] = (counts[name] ?? 0) + 1
      return false
    })
    ts.forEachChild(node, (child) => visit(child, next))
  }
  visit(tree, active)
  return counts
}
