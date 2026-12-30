// What makes a control change size when it is pressed, selected or loaded, read from the source. Each
// pattern has a shared primitive that avoids it; `fix` names it.
import ts from 'typescript-api'
import { holdsInEveryBranch, possibleValues, unwrap } from './class-list-branches.mjs'

const SETTINGS = 'components/settings/'
const SHARED_SCROLLER_DIRS = ['components/ui/', 'components/settings/section-layout/']

const BUTTON_TAG = /(?:^|\.)(?:button|\w*Button)$/
// These lay every state out at once, so a condition inside them moves nothing.
const RESERVING_TAG = /^(?:BusyButtonLabel|SwapLabel|SwapSlot)$/
const SPINNER = /^(?:LoadingSpinner|SpinnerFrame)$/
// Only turning ones: the same glyph also stands still, as the mark of a pending count.
const SPINNER_GLYPH = /^(?:Loader2?|LoaderCircle)$/
// "Saving…", not a menu's "Remove…".
const PROGRESS_TEXT = /^\W*\w+ing\b[^]*(?:…|\.\.\.)\s*$/i

const WEIGHT_TOKEN = /^font-(?:normal|medium|semibold|bold|extrabold)$/
// A weight that arrives with a state. `[&_strong]:`, `data-[variant=…]:` or a breakpoint is not one.
const STATE_WEIGHT_TOKEN =
  /^(?:\S*:)?(?:(?:group|peer|in|has|not)-)*(?:data-\[(?:state|active|selected|current|unread)|aria-(?:\[)?(?:selected|current|pressed|checked|expanded)|hover|focus|active|checked)\S*:font-(?:medium|semibold|bold|extrabold)$/
// Conditions that change while the label is on screen, unlike `compact`, `canOpen` or
// `variant === 'title'`.
const STATE_CONDITION =
  /active|select|current|checked|pressed|(?<!can)open(?!s\b)|unread|read\b|visit|emphasi|highlight|progress|done|playing/i
// The same for an icon, which also comes with work under way or just finished.
const WORK_CONDITION =
  /load|pending|busy|waiting|(?:sav|send|submitt|copy|fetch)ing|copied|saved|sent\b/i
const FILLS_ROW = /(?:^|\s)(?:flex-1|w-full|inset-x-0)(?:$|\s)/
const ONE_LINE = /(?:^|\s)truncate(?:$|\s)/
// These draw their text on one line without being told to.
const ONE_LINE_TAG = /^(?:FadeText|SidebarRowName)$/
const RESERVED_WEIGHT =
  /\b(?:WeightStableLabel|withWeightStableText|boldestWeight|weight-reserve(?:-block)?)\b/

const SCROLLS = /(?:^|\s|:)overflow(?:-y)?-(?:auto|scroll)(?:$|\s)/
const RESERVED_LANE =
  /(?:^|\s)(?:scroll-stable(?:-both)?|\[scrollbar-gutter:stable\S*\]|scrollbar-none|[\w-]+-(?:sidebar|list)-scrollbar)(?:$|\s)/

// `size-` and its like are a height and a width at once.
const HEIGHT_CLASS = /(?:^|\s)(?:h-(?!auto|fit)|size-|aspect-)/
const WIDTH_CLASS = /(?:^|\s)(?:w-(?!auto|fit)|size-|aspect-)/
// `size-4`, not `size-auto` or an `[&_svg]:size-4` for what is inside.
const FIXED_BOX_CLASS = /(?:^|\s)size-(?:\d|full|\[)/
// Takes no room from what is around it.
const OUT_OF_FLOW = /(?:^|\s)(?:absolute|fixed)(?:$|\s)/

// A dialog that sets its own top edge or height does not move with its content.
const OWN_PLACE_CLASS = /(?:^|\s)(?:h|top)-(?:\d|\[)/

/** Cheap text test: most files can hold none of the patterns and are not parsed. */
const CANDIDATE =
  /font-(?:medium|semibold|bold|extrabold)|Spinner|Loader|animate-spin|ing\b[^'"`<\n]*(?:…|\.\.\.)|<img\b|<DialogContent\b|Suspense|useState(?:<boolean>)?\(true\)|overflow(?:-y)?-(?:auto|scroll)|(?:&&|[?:])\s*\(?\s*<[\w.]+/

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
  return ['null', 'undefined', 'false', "''"].includes(node.getText())
}

/** Whether the element has a class that `pattern` finds, in every state. */
function alwaysHasClass(tag, pattern, tree) {
  const opening = ts.isJsxElement(tag) ? tag.openingElement : tag
  const classes = attribute(opening, 'className', tree)?.initializer
  return Boolean(classes && holdsInEveryBranch(classes, (text) => pattern.test(text)))
}

/** A box of a set size keeps it whatever it holds. */
function isFixedBox(tag, tree) {
  return alwaysHasClass(tag, FIXED_BOX_CLASS, tree)
}

/** The button whose content `node` is drawn in, reached through children and not through a prop. */
function resizedButton(node, tree) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current) || ts.isFunctionLike(current)) {
      return null
    }
    if (isJsxTag(current)) {
      const tag = tagName(current, tree)
      if (RESERVING_TAG.test(tag) || isFixedBox(current, tree)) {
        return null
      }
      if (BUTTON_TAG.test(tag)) {
        return current
      }
    }
  }
  return null
}

function showsProgress(node, tree) {
  // One icon for another among other content is not what makes that content come and go.
  if (branches(node).length === 2 && isIconChoice(node, tree)) {
    return false
  }
  if (isJsxTag(node)) {
    const tag = tagName(node, tree)
    if (RESERVING_TAG.test(tag)) {
      return false
    }
    if (
      SPINNER.test(tag) ||
      (SPINNER_GLYPH.test(tag) && /\banimate-spin\b/.test(node.getText(tree)))
    ) {
      return true
    }
  }
  if (
    (ts.isStringLiteralLike(node) || ts.isJsxText(node)) &&
    (PROGRESS_TEXT.test(node.text) || /\banimate-spin\b/.test(node.text))
  ) {
    return true
  }
  return Boolean(ts.forEachChild(node, (child) => showsProgress(child, tree) || undefined))
}

/** `{saving ? 'Saving…' : 'Save'}`: the button is as wide as whichever label shows. */
function busyLabelSwap(node, tree) {
  const parts = branches(node)
  const button = parts.length > 0 && resizedButton(node, tree)
  if (!button) {
    return false
  }
  const drawn = parts.filter((part) => !isEmpty(part))
  // One icon for another keeps the width; an icon that comes and goes does not.
  return drawn.length === 1 && isIconChoice(drawn[0], tree)
    ? isStateIcon(node, drawn[0], button, tree)
    : parts.some((part) => showsProgress(part, tree)) && !isIconChoice(node, tree)
}

/** An icon beside the label only in some states: a spinner, or `{selected && <Check />}`. */
function isStateIcon(node, icon, button, tree) {
  if (isJsxTag(icon) && alwaysHasClass(icon, OUT_OF_FLOW, tree)) {
    return false
  }
  const turns = (part) =>
    isJsxTag(part) && [SPINNER, SPINNER_GLYPH].some((tag) => tag.test(tagName(part, tree)))
  return (
    some(icon, turns) ||
    // A button as wide as its row keeps that width, wherever its mark is.
    ([STATE_CONDITION, WORK_CONDITION].some((words) => isStateCondition(node, tree, words)) &&
      !alwaysHasClass(button, FILLS_ROW, tree))
  )
}

function isIconChoice(node, tree) {
  const parts = branches(node)
  if (parts.length === 2) {
    return parts.every((part) => isIconChoice(part, tree))
  }
  if (!ts.isJsxElement(node)) {
    return ts.isJsxSelfClosingElement(node)
  }
  const drawn = node.children.filter((child) => !ts.isJsxText(child) || child.text.trim())
  // A plain span around one icon only colours it.
  return (
    tagName(node, tree) === 'SpinnerFrame' ||
    (tagName(node, tree) === 'span' && drawn.length === 1 && ts.isJsxSelfClosingElement(drawn[0]))
  )
}

/** Whether the condition is about the row's state: named like one, or the row compared with a chosen id. */
function isStateCondition(node, tree, words = STATE_CONDITION) {
  const condition = ts.isConditionalExpression(node) ? node.condition : node.left
  return (
    words.test(condition.getText(tree)) ||
    some(
      condition,
      (part) =>
        ts.isBinaryExpression(part) &&
        part.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ![part.left, part.right].some(isLiteral)
    )
  )
}

function isLiteral(node) {
  return (
    ts.isLiteralExpression(node) || ['null', 'undefined', 'true', 'false'].includes(node.getText())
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
  const always = (pattern) => isAlwaysBesideClass(node, pattern)
  // Set by its own classes or by its row, the box is as wide whatever the weight, and stays one line.
  if (
    always(FIXED_BOX_CLASS) ||
    (always(FILLS_ROW) && (always(ONE_LINE) || ONE_LINE_TAG.test(styledTag(node, tree))))
  ) {
    return true
  }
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

/** Whether an element that has the class in `node` also has one that `pattern` finds. */
function isAlwaysBesideClass(node, pattern) {
  for (let part = node; ; part = part.parent) {
    if (ts.isExpression(part) && holdsInEveryBranch(part, (text) => pattern.test(text))) {
      return true
    }
    // The end of the class list: an attribute, a constant, a table's entry or what a function returns.
    if (
      !part.parent ||
      ts.isStatement(part.parent) ||
      ts.isJsxAttribute(part.parent) ||
      ts.isPropertyAssignment(part.parent) ||
      ts.isVariableDeclaration(part.parent) ||
      ts.isFunctionLike(part.parent)
    ) {
      return false
    }
  }
}

/** The name of the element whose attribute `node` is part of. */
function styledTag(node, tree) {
  const attributeNode = ts.findAncestor(node, ts.isJsxAttribute)
  return attributeNode ? attributeNode.parent.parent.tagName.getText(tree) : ''
}

function unstableScroller(node) {
  return (
    (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
    SCROLLS.test(node.text) &&
    !isAlwaysBesideClass(node, RESERVED_LANE)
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
  const style = attribute(node, 'style', tree)?.initializer
  if (
    style &&
    possibleValues(style).every((value) => {
      const text = value.getText(tree)
      return /\baspectRatio\b/.test(text) || (/\bwidth\b/.test(text) && /\bheight\b/.test(text))
    })
  ) {
    return false
  }
  const always = (pattern) => alwaysHasClass(node, pattern, tree)
  if (always(OUT_OF_FLOW) || (always(HEIGHT_CLASS) && always(WIDTH_CLASS))) {
    return false
  }
  const className = attribute(node, 'className', tree)
  return (
    !className ||
    !some(
      className,
      (part) => ts.isIdentifier(part) && part !== className.name && /className$/i.test(part.text)
    )
  )
}

/** A dialog that can show an error, centred by its height: the title and buttons move when one appears. */
function driftingDialog(node, tree) {
  if (!ts.isJsxElement(node) || tagName(node, tree) !== 'DialogContent') {
    return false
  }
  return (
    !isAlwaysOn(attribute(node.openingElement, 'steadyTop', tree)) &&
    !alwaysHasClass(node, OWN_PLACE_CLASS, tree) &&
    node.children.some((child) => some(child, (part) => isErrorNotice(part, tree)))
  )
}

/** `steadyTop` or `steadyTop={true}`: under a condition it comes and goes, as the dialog would. */
function isAlwaysOn(flag) {
  return Boolean(
    flag && (!flag.initializer || unwrap(flag.initializer).kind === ts.SyntaxKind.TrueKeyword)
  )
}

function isErrorNotice(node, tree) {
  if (isJsxTag(node)) {
    return tagName(node, tree) === 'DialogError'
  }
  return (
    ts.isJsxAttribute(node) &&
    node.name.getText(tree) === 'role' &&
    node.initializer !== undefined &&
    // `role={failed ? 'alert' : 'status'}` reports an error too.
    possibleValues(node.initializer).some(
      (value) => ts.isStringLiteralLike(value) && value.text === 'alert'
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
    label: 'buttons whose label or icon comes and goes with their state',
    fix: 'Give the Button `busy` and `busyLabel`, put the labels in a SwapLabel, or keep the icon mounted and `invisible`.',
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
    fix: 'Use AspectMedia, or SizedImage in flowing text, or set width and height.',
    applies: () => true,
    matches: unsizedImage
  },
  'drifting-dialog': {
    label: 'dialogs that move when an error appears in them',
    fix: 'Add `steadyTop` to the DialogContent.',
    applies: () => true,
    matches: driftingDialog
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
