// Finds the requests a component, hook or module makes, what runs when one fails, and whether it reads
// something or changes it. Names decide the last part, as source alone can't say what a call does.
import ts from 'typescript-api'

const EFFECT_HOOK = /^use(?:Layout|Insertion)?Effect$/
const FUNCTION_HOOK = /^use(?:Callback|EffectEvent|Memo)$/
const STORE_HOOK = /^use\w*Store$/
const CHAIN_METHODS = new Set(['then', 'catch', 'finally'])
const GATHERED = new Set(['all', 'allSettled', 'race', 'any'])
const CHANGES =
  /^(?:accept|add|allow|apply|approve|archive|attach|cancel|checkout|cleanup|clear|clone|commit|connect|convert|copy|create|decline|delete|deny|detach|disable|disconnect|dismiss|download|duplicate|edit|enable|export|fork|generate|grant|import|install|invite|join|kill|launch|leave|link|mark|merge|move|open|organize|pair|patch|pause|persist|pick|post|publish|pull|push|put|reassign|redo|remove|rename|reorder|replace|reply|request|reset|restart|restore|resume|revert|revoke|rotate|run|save|select|send|set|setup|share|sign|start|stop|submit|switch|sync|toggle|transfer|undo|uninstall|unlink|update|upgrade|upload|wait|watch|write)(?![a-z])/
const READS =
  /^(?:check|discover|fetch|find|get|inspect|list|load|preview|probe|query|read|recheck|refresh|reload|reread|scan|search|show|status)(?![a-z])/
// `callRuntimeRpc(target, 'bots.list', …)`: the method says more than the function.
const RPC_METHOD = /^\w+(?:\.\w+)+$/

export function each(node, visit) {
  visit(node)
  ts.forEachChild(node, (child) => each(child, visit))
}

export function some(node, test) {
  return test(node) || ts.forEachChild(node, (child) => some(child, test) || undefined) === true
}

/** The expression itself, without the parentheses or types around it. */
export function unwrap(node) {
  let current = node
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

export function calledName(call) {
  const callee = unwrap(call.expression)
  if (ts.isPropertyAccessExpression(callee)) {
    return callee.name.text
  }
  return ts.isIdentifier(callee) ? callee.text : ''
}

export function isAssignment(node) {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
}

/** `ref` in `ref.current`. */
function refName(node) {
  return ts.isPropertyAccessExpression(node) &&
    node.name.text === 'current' &&
    ts.isIdentifier(node.expression)
    ? node.expression.text
    : null
}

/** Whether `node` uses a variable, rather than naming a property or a key. */
export function isVariable(node) {
  const { parent } = node
  return (
    ts.isIdentifier(node) &&
    !(ts.isPropertyAccessExpression(parent) && parent.name === node) &&
    !(ts.isPropertyAssignment(parent) && parent.name === node) &&
    !(ts.isBindingElement(parent) && parent.propertyName === node) &&
    !(ts.isJsxAttribute(parent) && parent.name === node)
  )
}

export function enclosingFunction(node) {
  return ts.findAncestor(node.parent, ts.isFunctionLike) ?? null
}

function outermostFunction(node) {
  let outermost = null
  for (let current = node; current; current = current.parent) {
    outermost = ts.isFunctionLike(current) ? current : outermost
  }
  return outermost
}

/** The state a component or hook keeps, its functions by name, and what its effects run. */
class Component {
  /** State variable by its setter. A setter taken from a store has none. */
  setters = new Map()
  refs = new Set()
  #values = new Map()
  #effects = new Set()

  constructor(root) {
    this.root = root
    const effects = []
    each(root, (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        this.#declare(node.name, unwrap(node.initializer))
      } else if (ts.isFunctionDeclaration(node) && node.name && node !== root) {
        this.#name(node.name.text, node)
      } else if (isAssignment(node) && refName(node.left)) {
        this.#name(refName(node.left), unwrap(node.right))
      } else if (ts.isCallExpression(node) && EFFECT_HOOK.test(calledName(node))) {
        effects.push(...node.arguments.slice(0, 1))
      }
    })
    this.#follow(effects)
  }

  #declare(name, value) {
    const hook = ts.isCallExpression(value) ? calledName(value) : ''
    if (ts.isArrayBindingPattern(name)) {
      const [state, setter] = name.elements
      if (/^use(?:State|Reducer)$/.test(hook) && setter && ts.isBindingElement(setter)) {
        this.setters.set(setter.name.getText(), state.name?.getText())
      }
    } else if (ts.isIdentifier(name)) {
      if (hook === 'useRef') {
        this.refs.add(name.text)
      }
      if (STORE_HOOK.test(hook) && /^set[A-Z]/.test(name.text)) {
        this.setters.set(name.text, undefined)
      }
      const wraps = hook === 'useRef' || FUNCTION_HOOK.test(hook)
      this.#name(name.text, wraps && value.arguments[0] ? unwrap(value.arguments[0]) : value)
    }
  }

  #name(name, value) {
    this.#values.set(name, [...(this.#values.get(name) ?? []), value])
  }

  /** What a name stands for in this component. */
  valuesOf(name) {
    return this.#values.get(name) ?? []
  }

  #follow(effects) {
    const queue = [...effects]
    while (queue.length > 0) {
      const code = queue.pop()
      if (this.#effects.has(code)) {
        continue
      }
      this.#effects.add(code)
      each(code, (node) => {
        if (isVariable(node)) {
          const named = this.valuesOf(node.text)
          queue.push(...named.filter((value) => ts.isFunctionLike(value) || ts.isIdentifier(value)))
        }
      })
    }
  }

  isRunByEffect(node) {
    return ts.findAncestor(node, (part) => this.#effects.has(part)) !== undefined
  }

  /** Whether `node` is `setX`, or a function of this component that calls it. */
  setsState(node) {
    return (
      isVariable(node) &&
      (this.setters.has(node.text) ||
        this.valuesOf(node.text).some(
          (value) => ts.isFunctionLike(value) && this.callsSetter(value)
        ))
    )
  }

  callsSetter(node) {
    return some(
      node,
      (part) =>
        ts.isCallExpression(part) &&
        isVariable(part.expression) &&
        this.setters.has(part.expression.text)
    )
  }

  /** Whether `node` changes this component's own state or refs, itself or through its functions. */
  keepsState(node) {
    return some(
      node,
      (part) => this.setsState(part) || (isAssignment(part) && this.refs.has(refName(part.left)))
    )
  }
}

function isChainCall(node) {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    CHAIN_METHODS.has(node.expression.name.text)
  )
}

/** The names of what `node` asks for: the call itself, and not the calls that make its arguments. */
function askedNames(node, component, seen = []) {
  const asked = unwrap(node)
  if (ts.isConditionalExpression(asked)) {
    return [asked.whenTrue, asked.whenFalse].flatMap((part) => askedNames(part, component, seen))
  }
  if (ts.isIdentifier(asked)) {
    // A promise may be named after the one it continues.
    const calls = seen.includes(asked.text)
      ? []
      : component.valuesOf(asked.text).filter(ts.isCallExpression)
    return calls.flatMap((call) => askedNames(call, component, [...seen, asked.text]))
  }
  if (!ts.isCallExpression(asked)) {
    return []
  }
  if (isChainCall(asked)) {
    return askedNames(asked.expression.expression, component, seen)
  }
  const name = calledName(asked)
  const [first] = asked.arguments
  if (GATHERED.has(name) && first && ts.isArrayLiteralExpression(first)) {
    return first.elements.flatMap((part) => askedNames(part, component, seen))
  }
  const method = asked.arguments.find(
    (part) => ts.isStringLiteralLike(part) && RPC_METHOD.test(part.text)
  )
  return [method ? method.text : name]
}

function kindOf(name) {
  const last = name.slice(name.lastIndexOf('.') + 1)
  if (CHANGES.test(last)) {
    return 'change'
  }
  // A method named for what it lists, such as `bots.servers`, reads it.
  const isListing = name.includes('.') && /[^s]s$/.test(last)
  return isListing || READS.test(last) ? 'read' : 'unknown'
}

/** The awaited expressions of `node`, outside the functions in it. */
function awaited(node) {
  const found = []
  const visit = (part) => {
    if (ts.isFunctionLike(part)) {
      return
    }
    if (ts.isAwaitExpression(part)) {
      found.push(part.expression)
    }
    ts.forEachChild(part, visit)
  }
  ts.forEachChild(node, visit)
  return found
}

/** What is asked for in `node` and what runs on failure, or null when it asks for nothing. */
function requestParts(node) {
  if (ts.isTryStatement(node)) {
    const asked = awaited(node.tryBlock)
    const failure = [node.catchClause, node.finallyBlock].filter(Boolean)
    return asked.length > 0 ? { asked, failure } : null
  }
  if (ts.isAwaitExpression(node)) {
    return { asked: [node.expression], failure: [] }
  }
  // A chain is one request, read from its last call.
  if (
    !isChainCall(node) ||
    (node.parent.parent.expression === node.parent && isChainCall(node.parent.parent))
  ) {
    return null
  }
  const failure = []
  const asked = []
  let current = node
  while (isChainCall(current)) {
    const isThen = current.expression.name.text === 'then'
    const [next] = isThen ? current.arguments : []
    asked.push(...(next && ts.isFunctionLike(next) ? awaited(next.body) : []))
    failure.push(...current.arguments.slice(isThen ? 1 : 0))
    current = current.expression.expression
  }
  return { asked: [current, ...asked], failure }
}

/** Every request in the file that waits for an answer, with its component. */
export function findRequests(tree) {
  const components = new Map()
  const requests = []
  each(tree, (node) => {
    const parts = requestParts(node)
    const root = parts && outermostFunction(node)
    if (!root) {
      return
    }
    if (!components.has(root)) {
      components.set(root, new Component(root))
    }
    const component = components.get(root)
    const kinds = parts.asked.flatMap((part) => askedNames(part, component)).map(kindOf)
    const mayRead = !kinds.includes('change')
    requests.push({
      node,
      component,
      failure: parts.failure,
      mayRead,
      // An effect runs by itself, and what runs by itself reads.
      isRead: mayRead && (kinds.includes('read') || component.isRunByEffect(node))
    })
  })
  return requests
}
