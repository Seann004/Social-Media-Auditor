import { APP_CONTEXT_TEXT_CHARS, APP_MAX_ELEMENTS } from './config.js'

/** Longest accessible name kept for an element. */
const NAME_CHARS = 120
/** Longest field value kept for an element. */
const VALUE_CHARS = 100
/** Longest option text, and most options, kept for a select. */
const OPTION_CHARS = 60
const MAX_OPTIONS = 30
/** Raw characters gathered for a context text before an ancestor counts as too long. */
const CONTEXT_RAW_LIMIT = APP_CONTEXT_TEXT_CHARS * 20

const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  ...['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'option', 'combobox'].map((role) => `[role="${role}"]`),
  '[contenteditable=""]',
  '[contenteditable="true"]',
].join(', ')

/**
 * Source for the app's isolated world, run once per world. It installs
 * `globalThis.__evidenceApp = { read, point, hoverPoint, focus, choose, follow, markSecret, mask, unmask }`.
 *
 * `read` must run in the same evaluate as DECIDE_HIDDEN_SOURCE and HIGHLIGHT_SOURCE, just before
 * it, so that what is hidden and the page text are decided at the very moment of the read. One
 * synchronous evaluate leaves page scripts no room to change anything halfway.
 *
 * `secretFields` lasts as long as the world, which is as long as the document. Every read adds
 * each password field it sees, and `markSecret` adds a field a credential was typed into. Nothing
 * is ever taken out, so a field stays secret after "Show password" turns it into a text field.
 * A page can also re-create a field (a framework's "Show password", a re-mount), so the id of
 * every secret field, and its name within its form, are kept too: a field with either is secret.
 * So is any field whose autocomplete says it holds a password, or whose name or id says so.
 * The value of a secret field is never read, and `mask` paints every one of them black.
 * Fields inside iframes and shadow roots are not reached (ruling A4).
 *
 * The real address of every link stays in `entries`, next to its element. `follow` navigates to it
 * from here. Each read returns addresses for the caller to redact, and replaces `entries`, so refs
 * are renumbered on every read. A ref whose element has left the page is stale: nothing acts on it.
 *
 * Every DOM read and write goes through the prototypes, as in DECIDE_SOURCE: a named form field
 * shadows the property of that name on its form. Sent as a source string for the same __name
 * reason as HIGHLIGHT_SOURCE.
 */
export const APP_READ_SOURCE = String.raw`(() => {
  const NAME_CHARS = ${NAME_CHARS}
  const VALUE_CHARS = ${VALUE_CHARS}
  const OPTION_CHARS = ${OPTION_CHARS}
  const MAX_OPTIONS = ${MAX_OPTIONS}
  const CONTEXT_CHARS = ${APP_CONTEXT_TEXT_CHARS}
  const CONTEXT_RAW_LIMIT = ${CONTEXT_RAW_LIMIT}
  const CONTEXT_LEVELS = 5
  // Words in a test id (run together, any case) that hint at an action with an effect; such an id gives no name.
  const RISKY_TEST_ID = /send|post|submit|publish|share|delete|del|remov|trash|reply|comment|message|chat|dm|like|follow|subscri|buy|pay|purchas|order|checkout|report|block|bookmark|fav|save|vote|react|collect|upload|invite|join|add|gift|tip|donat|logout|signout|confirm|accept|agree|apply|edit|create|new/i
  const MAX_ELEMENTS = ${APP_MAX_ELEMENTS}
  const SELECTOR = ${JSON.stringify(INTERACTIVE_SELECTOR)}
  // Entries a page's script may make clickable, as a document's section menu with no link address is drawn: list entries,
  // and links with no address (one inside a list entry is offered in its place).
  const ENTRY_SELECTOR = 'li, [role="listitem"], [role="treeitem"], a:not([href])'
  const GROUP_SELECTOR = 'form, dialog, [role="dialog"], [role="form"]'
  const SET_SELECTOR = 'fieldset, [role="radiogroup"], [role="group"]'
  const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]'
  const LIST_SELECTOR ='[role="listbox"], [role="menu"], [role="menubar"]'
  const NOT_PAGE_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'TITLE', 'SELECT', 'OPTION'])
  const FORM_CONTROLS = new Set(['INPUT', 'SELECT', 'TEXTAREA'])
  const BUTTON_INPUTS = new Set(['button', 'submit', 'reset', 'image'])
  const VALUELESS_INPUTS = new Set(['password', 'checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'hidden', 'range', 'color'])
  const INPUT_ROLES = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button', range: 'slider', search: 'searchbox', number: 'spinbutton' }
  // Painted on a secret field while a picture is taken. A transition outranks !important, so it goes first.
  const MASK_STYLE = [
    ['transition', 'none'],
    ['animation', 'none'],
    ['background', '#000'],
    ['color', '#000'],
    ['-webkit-text-fill-color', '#000'],
    ['caret-color', '#000'],
    ['text-shadow', 'none'],
    ['box-shadow', 'none'],
    ['opacity', '1'],
    ['filter', 'brightness(0)'],
  ]

  const descriptorOf = (proto, name) => {
    for (let at = proto; at; at = Object.getPrototypeOf(at)) {
      const found = Object.getOwnPropertyDescriptor(at, name)
      if (found) return found
    }
  }
  const getter = (proto, name) => {
    const { get } = descriptorOf(proto, name)
    return (target) => get.call(target)
  }
  const setter = (proto, name) => {
    const { set } = descriptorOf(proto, name)
    return (target, value) => set.call(target, value)
  }
  const method = (proto, name) => {
    const fn = proto[name]
    return (target, ...args) => fn.apply(target, args)
  }
  const dom = {
    nodeType: getter(Node.prototype, 'nodeType'),
    childNodes: getter(Node.prototype, 'childNodes'),
    parentElement: getter(Node.prototype, 'parentElement'),
    isConnected: getter(Node.prototype, 'isConnected'),
    contains: method(Node.prototype, 'contains'),
    data: getter(CharacterData.prototype, 'data'),
    textContent: getter(Node.prototype, 'textContent'),
    tagName: getter(Element.prototype, 'tagName'),
    getAttribute: method(Element.prototype, 'getAttribute'),
    setAttribute: method(Element.prototype, 'setAttribute'),
    removeAttribute: method(Element.prototype, 'removeAttribute'),
    closest: method(Element.prototype, 'closest'),
    matches: method(Element.prototype, 'matches'),
    querySelector: method(Element.prototype, 'querySelector'),
    querySelectorAllIn: method(Element.prototype, 'querySelectorAll'),
    rect: method(Element.prototype, 'getBoundingClientRect'),
    checkVisibility: method(Element.prototype, 'checkVisibility'),
    scrollIntoView: method(Element.prototype, 'scrollIntoView'),
    dispatchEvent: method(EventTarget.prototype, 'dispatchEvent'),
    focus: method(HTMLElement.prototype, 'focus'),
    style: getter(HTMLElement.prototype, 'style'),
    setProperty: method(CSSStyleDeclaration.prototype, 'setProperty'),
    getPropertyValue: method(CSSStyleDeclaration.prototype, 'getPropertyValue'),
    getPropertyPriority: method(CSSStyleDeclaration.prototype, 'getPropertyPriority'),
    inputType: getter(HTMLInputElement.prototype, 'type'),
    buttonType: getter(HTMLButtonElement.prototype, 'type'),
    buttonForm: getter(HTMLButtonElement.prototype, 'form'),
    inputValue: getter(HTMLInputElement.prototype, 'value'),
    inputChecked: getter(HTMLInputElement.prototype, 'checked'),
    inputLabels: getter(HTMLInputElement.prototype, 'labels'),
    textareaValue: getter(HTMLTextAreaElement.prototype, 'value'),
    textareaLabels: getter(HTMLTextAreaElement.prototype, 'labels'),
    selectOptions: getter(HTMLSelectElement.prototype, 'options'),
    selectLabels: getter(HTMLSelectElement.prototype, 'labels'),
    selectMultiple: getter(HTMLSelectElement.prototype, 'multiple'),
    selectSize: getter(HTMLSelectElement.prototype, 'size'),
    setSelectedIndex: setter(HTMLSelectElement.prototype, 'selectedIndex'),
    optionText: getter(HTMLOptionElement.prototype, 'text'),
    optionValue: getter(HTMLOptionElement.prototype, 'value'),
    optionSelected: getter(HTMLOptionElement.prototype, 'selected'),
    optionDisabled: getter(HTMLOptionElement.prototype, 'disabled'),
    anchorHref: getter(HTMLAnchorElement.prototype, 'href'),
    iframeSrc: getter(HTMLIFrameElement.prototype, 'src'),
    root: getter(Document.prototype, 'documentElement'),
    body: getter(Document.prototype, 'body'),
    title: getter(Document.prototype, 'title'),
    activeElement: getter(Document.prototype, 'activeElement'),
    getElementById: method(Document.prototype, 'getElementById'),
    elementFromPoint: method(Document.prototype, 'elementFromPoint'),
    querySelectorAll: method(Document.prototype, 'querySelectorAll'),
  }
  // Location's members are unforgeable: they live on the object itself, and no script can replace them.
  const tagOf = (el) => dom.tagName(el).toUpperCase()
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim()
  const cap = (text, max) => (text.length > max ? text.slice(0, max) : text)

  const secretFields = new WeakSet()
  const secretIds = new Set()
  // Names per form; a field outside any form is filed under the document.
  const secretNames = new WeakMap()
  const PASSWORD_AUTOCOMPLETE = /(^|\s)(current|new)-password(\s|$)/i
  const PASSWORD_NAME = /pass|pwd/i
  let entries = new Map()
  let painted = []

  const hiddenNow = () => globalThis.__evidenceHidden || { elements: new Set(), textNodes: new Set() }
  const isPasswordInput = (el) => el instanceof HTMLInputElement && dom.inputType(el) === 'password'
  const isTextField = (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
  const formOf = (el) => dom.closest(el, 'form') || document
  const namesIn = (form) => {
    if (!secretNames.has(form)) secretNames.set(form, new Set())
    return secretNames.get(form)
  }
  const addSecret = (el) => {
    secretFields.add(el)
    const id = dom.getAttribute(el, 'id')
    const name = dom.getAttribute(el, 'name')
    if (id) secretIds.add(id)
    if (name) namesIn(formOf(el)).add(name)
  }
  const saysPassword = (el) => {
    const autocomplete = dom.getAttribute(el, 'autocomplete') || ''
    const id = dom.getAttribute(el, 'id') || ''
    const name = dom.getAttribute(el, 'name') || ''
    return PASSWORD_AUTOCOMPLETE.test(autocomplete) || PASSWORD_NAME.test(id) || PASSWORD_NAME.test(name)
  }
  const sharesSecretKey = (el) => {
    const id = dom.getAttribute(el, 'id')
    const name = dom.getAttribute(el, 'name')
    return Boolean((id && secretIds.has(id)) || (name && namesIn(formOf(el)).has(name)))
  }
  // Once secret, always secret: a field that matches is added, so its own id and name count from then on.
  const isSecret = (el) => {
    if (secretFields.has(el)) return true
    if (!isTextField(el) || !(isPasswordInput(el) || saysPassword(el) || sharesSecretKey(el))) return false
    addSecret(el)
    return true
  }
  const notePasswordFields = () => {
    for (const field of dom.querySelectorAll(document, 'input, textarea')) isSecret(field)
  }

  // What a person sees inside an element: the filter's hidden elements and text are left out.
  const visibleText = (start, hidden) => {
    const parts = []
    let length = 0
    const walk = (node, parentVisible) => {
      if (length > CONTEXT_RAW_LIMIT) return
      const type = dom.nodeType(node)
      if (type === Node.TEXT_NODE) {
        if (parentVisible && !hidden.textNodes.has(node)) {
          const data = dom.data(node)
          parts.push(data)
          length += data.length
        }
        return
      }
      if (type !== Node.ELEMENT_NODE || hidden.elements.has(node) || NOT_PAGE_TEXT.has(tagOf(node))) return
      const style = getComputedStyle(node)
      if (style.display === 'none') return
      const breaks = !/^(inline|contents)/.test(style.display)
      if (breaks) parts.push(' ')
      for (const child of Array.from(dom.childNodes(node))) walk(child, style.visibility === 'visible')
      if (breaks) parts.push(' ')
    }
    walk(start, true)
    return length > CONTEXT_RAW_LIMIT ? null : clean(parts.join(''))
  }

  // What a screen reader reads inside an element: visually hidden text (an icon's "sr-only" label)
  // counts, as it does for an aria-label; text hidden from everyone (display none, visibility hidden,
  // aria-hidden) does not. Only ever used for a control's name, never for the page text.
  const screenReaderText = (start) => {
    const parts = []
    let length = 0
    const walk = (node) => {
      if (length > CONTEXT_RAW_LIMIT) return
      const type = dom.nodeType(node)
      if (type === Node.TEXT_NODE) {
        const data = dom.data(node)
        parts.push(data)
        length += data.length
        return
      }
      if (type !== Node.ELEMENT_NODE || NOT_PAGE_TEXT.has(tagOf(node)) || dom.getAttribute(node, 'aria-hidden') === 'true') return
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility !== 'visible') return
      for (const child of Array.from(dom.childNodes(node))) walk(child)
    }
    walk(start)
    return length > CONTEXT_RAW_LIMIT ? '' : parts.join(' ')
  }

  const labelsOf = (el) => {
    if (el instanceof HTMLInputElement) return Array.from(dom.inputLabels(el) || [])
    if (el instanceof HTMLSelectElement) return Array.from(dom.selectLabels(el) || [])
    if (el instanceof HTMLTextAreaElement) return Array.from(dom.textareaLabels(el) || [])
    return []
  }

  const isHiddenByFilter = (el, hidden) => {
    for (let at = el; at; at = dom.parentElement(at)) if (hidden.elements.has(at)) return true
    return false
  }
  const hasBox = (el) => {
    const r = dom.rect(el)
    return r.width > 0 && r.height > 0
  }
  const isShown = (el) => dom.checkVisibility(el, { opacityProperty: true, visibilityProperty: true }) && hasBox(el)
  const isToggleInput = (el) => el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(dom.inputType(el))
  // A custom toggle hides its input and shows its label.
  const shownLabelOf = (el) => (isToggleInput(el) ? labelsOf(el).find(isShown) : undefined)
  const isListed = (el, hidden) => !isHiddenByFilter(el, hidden) && (isShown(el) || shownLabelOf(el) !== undefined)
  // A list entry with nothing clickable in or around it (and no entries of its own) that shows a hand cursor or can take focus:
  // its script opens a section. An entry holding a link is offered as that link, and a plain bullet point not at all.
  const isScriptEntry = (el) =>
    dom.closest(el, SELECTOR) === null &&
    dom.querySelector(el, SELECTOR + ', ' + ENTRY_SELECTOR) === null &&
    (getComputedStyle(el).cursor === 'pointer' || dom.getAttribute(el, 'tabindex') !== null)
  const clickables = () =>
    Array.from(dom.querySelectorAll(document, SELECTOR + ', ' + ENTRY_SELECTOR)).filter((el) => dom.matches(el, SELECTOR) || isScriptEntry(el))

  const roleOf = (el, tag) => {
    const explicit = clean(dom.getAttribute(el, 'role')).split(' ')[0]
    if (explicit) return explicit
    if (tag === 'A') return 'link'
    if (tag === 'BUTTON') return 'button'
    if (tag === 'SELECT') return dom.selectMultiple(el) || dom.selectSize(el) > 1 ? 'listbox' : 'combobox'
    if (tag === 'INPUT') return INPUT_ROLES[dom.inputType(el)] || 'textbox'
    if (tag === 'LI') return 'listitem'
    return 'textbox'
  }

  // A switch or checkbox with no name of its own, as some apps draw their settings: the setting is named only by the text of
  // its row. The name is the first piece of text in the nearest enclosing row that has any, the control's own excluded.
  const isUnnamedToggle = (el, tag) => {
    const role = clean(dom.getAttribute(el, 'role')).split(' ')[0]
    return role === 'switch' || role === 'checkbox' || (tag === 'INPUT' && dom.inputType(el) === 'checkbox')
  }
  const rowHeadingOf = (el, hidden) => {
    let at = el
    for (let level = 0; level < CONTEXT_LEVELS; level += 1) {
      at = dom.parentElement(at)
      if (!at || at === dom.root(document)) return ''
      const whole = visibleText(at, hidden)
      if (whole === null || whole.length > CONTEXT_CHARS) return ''
      if (!whole) continue
      for (const child of Array.from(dom.querySelectorAllIn(at, '*'))) {
        if (child === el || dom.contains(child, el)) continue
        const own = Array.from(dom.childNodes(child)).some((node) => dom.nodeType(node) === Node.TEXT_NODE && clean(dom.data(node)))
        const text = own ? visibleText(child, hidden) : ''
        if (text) return text
      }
      return ''
    }
    return ''
  }

  const nameOf = (el, tag, hidden) => {
    const labelledBy = () =>
      clean(dom.getAttribute(el, 'aria-labelledby'))
        .split(' ')
        .map((id) => (id ? dom.getElementById(document, id) : null))
        .filter(Boolean)
        .map((label) => visibleText(label, hidden) || '')
        .join(' ')
    const ownText = () => {
      if (!FORM_CONTROLS.has(tag)) return visibleText(el, hidden) || ''
      return tag === 'INPUT' && BUTTON_INPUTS.has(dom.inputType(el)) ? dom.inputValue(el) : ''
    }
    const image = () => {
      const img = dom.querySelector(el, 'img[alt]')
      return img ? dom.getAttribute(img, 'alt') : ''
    }
    // A picture-only button named by its icon: the icon's own label, or the title inside it.
    const icon = () => {
      for (const svg of Array.from(dom.querySelectorAllIn(el, 'svg'))) {
        const label = clean(dom.getAttribute(svg, 'aria-label'))
        if (label) return label
        const title = dom.querySelector(svg, 'title')
        const text = title ? clean(dom.textContent(title)) : ''
        if (text) return text
      }
      return ''
    }
    // Last of all: the test id an app leaves on a control for its own tests, as plain words ("browse-more" reads "browse more").
    // A test id that hints at an action with an effect (even run together, as "postcomment") gives no name: the button stays
    // nameless, and the safety rules refuse it. Other test ids are judged by the safety rules like any name.
    const testIdName = () => {
      for (const attribute of ['data-testid', 'data-test-id', 'data-test', 'data-e2e']) {
        const id = clean(dom.getAttribute(el, attribute))
        if (id && RISKY_TEST_ID.test(id.replace(/[^a-z]/gi, ''))) return ''
        if (id) return id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_.\s]+/g, ' ').toLowerCase()
      }
      return ''
    }
    const candidates = [
      () => dom.getAttribute(el, 'aria-label'),
      labelledBy,
      () => labelsOf(el).map((label) => visibleText(label, hidden) || '').join(' '),
      ownText,
      () => dom.getAttribute(el, 'title'),
      () => dom.getAttribute(el, 'placeholder'),
      () => dom.getAttribute(el, 'alt'),
      image,
      icon,
      () => (FORM_CONTROLS.has(tag) ? '' : screenReaderText(el)),
      () => (isUnnamedToggle(el, tag) ? rowHeadingOf(el, hidden) : ''),
      testIdName,
    ]
    for (const candidate of candidates) {
      const name = clean(candidate())
      if (name) return cap(name, NAME_CHARS)
    }
    return ''
  }

  // The nearest ancestor, up to five levels up, that says more than the element itself and still fits.
  const contextOf = (el, hidden, cache) => {
    const textOf = (at) => {
      if (!cache.has(at)) cache.set(at, visibleText(at, hidden))
      return cache.get(at)
    }
    const own = textOf(el) || ''
    let at = el
    for (let level = 0; level < CONTEXT_LEVELS; level += 1) {
      at = dom.parentElement(at)
      if (!at || at === dom.root(document)) return ''
      const text = textOf(at)
      if (text === null || text.length > CONTEXT_CHARS) return ''
      if (text.length > own.length) return text
    }
    return ''
  }

  const valueOf = (el, tag) => {
    if (isSecret(el)) return ''
    if (tag === 'INPUT') return VALUELESS_INPUTS.has(dom.inputType(el)) ? '' : dom.inputValue(el)
    if (tag === 'TEXTAREA') return dom.textareaValue(el)
    if (tag === 'SELECT') {
      return Array.from(dom.selectOptions(el))
        .filter((option) => dom.optionSelected(option))
        .map((option) => clean(dom.optionText(option)))
        .join(', ')
    }
    return ''
  }

  const stateOf = (el, tag) => {
    const state = {}
    const aria = (name) => dom.getAttribute(el, name)
    const checked = aria('aria-checked') ?? aria('aria-pressed')
    if (isToggleInput(el)) state.checked = dom.inputChecked(el)
    else if (checked === 'true' || checked === 'false') state.checked = checked === 'true'
    else {
      // A row that keeps its choice in one hidden radio or checkbox inside it (a custom option list).
      const inner = Array.from(dom.querySelectorAllIn(el, 'input[type=radio], input[type=checkbox]'))
      if (inner.length === 1) {
        if (dom.inputType(inner[0]) === 'radio') state.selected = dom.inputChecked(inner[0])
        else state.checked = dom.inputChecked(inner[0])
      }
    }
    const selected = aria('aria-selected')
    if (selected === 'true' || selected === 'false') state.selected = selected === 'true'
    if (dom.matches(el, ':disabled') || aria('aria-disabled') === 'true') state.disabled = true
    const expanded = aria('aria-expanded')
    if (expanded === 'true' || expanded === 'false') state.expanded = expanded === 'true'
    const popup = aria('aria-haspopup')
    if (popup === 'dialog' || popup === 'true') state.opensPopup = true
    const value = valueOf(el, tag)
    if (value) state.value = cap(value, VALUE_CHARS)
    if (tag === 'SELECT') {
      state.options = Array.from(dom.selectOptions(el))
        .slice(0, MAX_OPTIONS)
        .map((option) => cap(clean(dom.optionText(option)), OPTION_CHARS))
    }
    return state
  }

  // A button reports its type only inside a form, where the browser would submit (or reset) with it.
  const inputTypeOf = (el) => {
    if (el instanceof HTMLInputElement) return dom.inputType(el)
    if (el instanceof HTMLButtonElement && dom.buttonForm(el) !== null) return dom.buttonType(el)
    return null
  }

  // What the safety rules and the step's record say of an element, as one string: two elements that give the same one are the same
  // control to them. Nearby text and state keep a button of another row, or a switch in the other position, from passing as it.
  const lookOf = (el, seen) =>
    JSON.stringify([seen.tag, seen.href, seen.role, seen.name, seen.inputType, seen.contextText, seen.state, dom.closest(el, GROUP_SELECTOR) !== null])

  // Whether something covers the page behind an open pop-up: of the shown elements behind it that are in view, at least
  // COVERED_MIN are, and at least COVERED_SHARE of them, have something else on top at their centre. Elements out of view
  // cannot be tested without scrolling, so they are left out of the count.
  const STILL_LOADING_NOTE = '[A pop-up covers the page and shows nothing yet: it may still be loading.]'
  const COVERED_MIN = 3
  const COVERED_SHARE = 0.8
  const coversPage = (behind, hidden) => {
    const inView = behind.filter((el) => el instanceof HTMLElement && isListed(el, hidden) && hasBox(el) && isInView(dom.rect(el)))
    const covered = inView.filter((el) => {
      const r = dom.rect(el)
      const top = dom.elementFromPoint(document, (r.left + r.right) / 2, (r.top + r.bottom) / 2)
      return !top || ![el, ...labelsOf(el)].some((owner) => owner === top || dom.contains(owner, top))
    })
    return covered.length >= COVERED_MIN && covered.length >= inView.length * COVERED_SHARE
  }

  const read = () => {
    const hidden = hiddenNow()
    notePasswordFields()
    const groups = new Map()
    const groupOf = (el) => {
      const group = dom.closest(el, GROUP_SELECTOR)
      if (!group) return null
      if (!groups.has(group)) groups.set(group, 'g' + (groups.size + 1))
      return groups.get(group)
    }
    const lists = new Map()
    const listOf = (el) => {
      const list = dom.closest(el, LIST_SELECTOR)
      if (!list) return null
      if (!lists.has(list)) lists.set(list, 'l' + (lists.size + 1))
      return lists.get(list)
    }
    // The name of the set a control belongs to (a fieldset's legend, or a group's label): "Who can tag you".
    const setLabelOf = (el) => {
      const set = dom.closest(el, SET_SELECTOR)
      if (!set) return ''
      const label = clean(dom.getAttribute(set, 'aria-label'))
      if (label) return cap(label, 60)
      const by = clean(dom.getAttribute(set, 'aria-labelledby'))
      if (by) {
        const named = by.split(' ').map((id) => dom.getElementById(document, id)).filter((node) => node)
        const text = clean(named.map((node) => visibleText(node, hidden)).join(' '))
        if (text) return cap(text, 60)
      }
      const legend = tagOf(set) === 'FIELDSET' ? dom.querySelector(set, 'legend') : null
      return legend ? cap(clean(visibleText(legend, hidden)), 60) : ''
    }
    const textCache = new Map()
    const next = new Map()
    const elements = []
    // An open dialog's elements come first: a pop-up drawn at the end of the page (a sign-in pop-up, say) is what the person sees, and
    // the cap on elements must leave out the page behind it, not the pop-up. Elements of a hidden dialog are left out below anyway.
    const all = clickables()
    const inDialog = all.filter((el) => dom.closest(el, DIALOG_SELECTOR) !== null)
    const behind = all.filter((el) => dom.closest(el, DIALOG_SELECTOR) === null)
    // A pop-up that covers the page behind it (a mask over everything): only the pop-up can be used, so the page behind is not
    // offered, or the AI keeps pressing a covered button.
    // A pop-up that covers the page but has nothing to use yet (a sign-in pop-up stuck on its spinner) offers nothing either:
    // its page text says so, so the AI does not press covered buttons that change nothing.
    const shownInDialog = inDialog.filter((el) => el instanceof HTMLElement && isListed(el, hidden))
    // A dialog is open when something in it shows, or (an empty pop-up) when it shows itself. Its own element may have no box:
    // a Headless UI modal draws its mask and panel as fixed children of a dialog element with no height.
    const dialogOpen = shownInDialog.length > 0 || Array.from(dom.querySelectorAll(document, DIALOG_SELECTOR)).some((d) => d instanceof HTMLElement && isShown(d))
    const covering = dialogOpen && coversPage(behind, hidden)
    const stillLoading = covering && shownInDialog.length === 0
    const ordered = covering ? inDialog : [...inDialog, ...behind]
    for (const el of ordered) {
      if (elements.length >= MAX_ELEMENTS) break
      if (!(el instanceof HTMLElement) || !isListed(el, hidden)) continue
      const tag = tagOf(el)
      const ref = 'e' + (elements.length + 1)
      const href = el instanceof HTMLAnchorElement && dom.getAttribute(el, 'href') !== null ? dom.anchorHref(el) : null
      const role = roleOf(el, tag)
      const name = nameOf(el, tag, hidden)
      const inputType = inputTypeOf(el)
      const contextText = contextOf(el, hidden, textCache)
      const state = stateOf(el, tag)
      next.set(ref, { el, href, look: lookOf(el, { tag, href, role, name, inputType, contextText, state }) })
      elements.push({
        ref,
        role,
        name,
        tag: tag.toLowerCase(),
        inputType,
        href,
        groupId: groupOf(el),
        listId: listOf(el),
        state,
        contextText,
        groupLabel: setLabelOf(el),
      })
    }
    entries = next
    return {
      url: location.href,
      title: dom.title(document),
      text: (stillLoading ? STILL_LOADING_NOTE + '\n' : '') + globalThis.__evidenceHighlighter.builtText(),
      elements,
      frameUrls: Array.from(dom.querySelectorAll(document, 'iframe'))
        .map((frame) => dom.iframeSrc(frame))
        .filter((src) => src !== ''),
      hasPasswordField: Array.from(dom.querySelectorAll(document, 'input')).some(isPasswordInput),
    }
  }

  const live = (ref) => {
    const entry = entries.get(ref)
    return entry && dom.isConnected(entry.el) ? entry : null
  }

  const isInView = (r) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth

  // The centre of the element, in viewport coordinates, if that is where a click would land on it.
  const pointOf = (el) => {
    const target = hasBox(el) ? el : shownLabelOf(el)
    if (!target) return null
    if (!isInView(dom.rect(target))) dom.scrollIntoView(target, { block: 'center', inline: 'center', behavior: 'instant' })
    const r = dom.rect(target)
    const x = (r.left + r.right) / 2
    const y = (r.top + r.bottom) / 2
    if (r.width <= 0 || r.height <= 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null
    const top = dom.elementFromPoint(document, x, y)
    if (!top) return null
    const owners = [el, ...labelsOf(el)]
    return owners.some((owner) => owner === top || dom.contains(owner, top)) ? { x, y } : null
  }

  // The page drew the element again since it was read (it replaced it, or hid it and showed a copy): the one shown element that
  // the safety rules would judge alike (same tag, address, role, name, input type, nearby text, state, and in a form or dialog or not),
  // or null when there is none or more than one. The read element itself is counted while it is still shown, so a match next
  // to it is never chosen.
  const findAgain = (entry) => {
    const hidden = hiddenNow()
    const same = clickables().filter((el) => {
      if (!(el instanceof HTMLElement) || !isListed(el, hidden)) return false
      const tag = tagOf(el)
      const href = el instanceof HTMLAnchorElement && dom.getAttribute(el, 'href') !== null ? dom.anchorHref(el) : null
      const seen = { tag, href, role: roleOf(el, tag), name: nameOf(el, tag, hidden), inputType: inputTypeOf(el), contextText: contextOf(el, hidden, new Map()), state: stateOf(el, tag) }
      return lookOf(el, seen) === entry.look
    })
    return same.length === 1 && same[0] !== entry.el ? same[0] : null
  }

  const point = (ref) => {
    const entry = entries.get(ref)
    if (!entry) return null
    const at = dom.isConnected(entry.el) ? pointOf(entry.el) : null
    if (at) return at
    const again = findAgain(entry)
    if (!again) return null
    entries = new Map(entries).set(ref, { ...entry, el: again })
    return pointOf(again)
  }

  // Where to rest the mouse so a page that shows controls on hover shows them: the centre of the element, or of its nearest
  // ancestor with a box when it has none. What sits on top is not checked: a hover never clicks.
  const hoverPoint = (ref) => {
    const entry = entries.get(ref)
    if (!entry) return null
    let target = dom.isConnected(entry.el) ? entry.el : findAgain(entry)
    while (target && !hasBox(target)) target = dom.parentElement(target)
    if (!target) return null
    if (!isInView(dom.rect(target))) dom.scrollIntoView(target, { block: 'center', inline: 'center', behavior: 'instant' })
    const r = dom.rect(target)
    const x = (r.left + r.right) / 2
    const y = (r.top + r.bottom) / 2
    return r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? { x, y } : null
  }

  // Where to rest the mouse to show the controls of the card the element sits on (a video, a post): the centre of its nearest
  // ancestor, up to eight levels up, at least four times its size. A hover never clicks.
  const cardPoint = (ref) => {
    const entry = live(ref)
    if (!entry) return null
    const own = dom.rect(entry.el)
    const area = Math.max(own.width * own.height, 1)
    let target = dom.parentElement(entry.el)
    for (let level = 0; target && level < 8; level++, target = dom.parentElement(target)) {
      const r = dom.rect(target)
      if (r.width * r.height >= area * 4) break
    }
    if (!target || target === dom.body(document) || target === dom.root(document)) return null
    if (!isInView(dom.rect(target))) dom.scrollIntoView(target, { block: 'center', inline: 'center', behavior: 'instant' })
    const r = dom.rect(target)
    const x = (r.left + r.right) / 2
    const y = (r.top + r.bottom) / 2
    return r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? { x, y } : null
  }

  // Lets the events of a person's press reach the judged element or nothing: what took its place may agree to something. Clicks
  // that the page's own scripts make are left alone. Returns what ends the watch and says whether the press landed.
  const watchPress = (types, el, isOn) => {
    const landed = new Set()
    const onPress = (event) => {
      if (!event.isTrusted) return
      if (isOn(event)) return landed.add(event.type)
      landed.add('missed ' + event.type)
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    for (const type of types) addEventListener(type, onPress, true)
    return () => {
      for (const type of types) removeEventListener(type, onPress, true)
      // A tab may open as the mouse goes down and be drawn again, so that the click finds it gone.
      // An opener that passed the focus on at keydown opened only if it says so.
      const byKey = landed.has('keydown') && (!landed.has('missed keypress') || dom.getAttribute(el, 'aria-expanded') === 'true')
      return landed.has('click') || byKey || (landed.has('mousedown') && !dom.isConnected(el))
    }
  }
  let endPress = null
  // Whether the press that setAside or focusOpener waited for landed on its element. Puts the page back as it was.
  const pressLanded = () => {
    const end = endPress
    endPress = null
    return end !== null && end()
  }

  // Focuses the element for a keyboard press, only when the page marks it as opening a menu or a section: such a press shows more
  // and changes nothing. Any other covered control stays unpressed.
  const focusOpener = (ref) => {
    const entry = live(ref)
    if (!entry) return false
    const popup = clean(dom.getAttribute(entry.el, 'aria-haspopup')).toLowerCase()
    const opensMore = (popup !== '' && popup !== 'false') || dom.getAttribute(entry.el, 'aria-expanded') !== null
    const editable =
      dom.matches(entry.el, 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [type="submit"], form *') ||
      ['textbox', 'combobox', 'searchbox'].includes(clean(dom.getAttribute(entry.el, 'role')).toLowerCase())
    if (!opensMore || editable) return false
    dom.focus(entry.el)
    if (dom.activeElement(document) !== entry.el) return false
    pressLanded()
    // A button is pressed at keypress: one that took the focus at keydown would get it.
    endPress = watchPress(['keydown', 'keypress'], entry.el, (event) => event.composedPath()[0] === entry.el)
    return true
  }

  // Where to click a tab that a notice covers: the mouse passes through the notice until pressLanded, and the notice itself is
  // neither pressed nor closed. Null for any other control (a tab only shows more), and under a modal pop-up or a mask over the
  // page, which want an answer first. Null under a frame too: what is pressed inside one cannot be watched.
  const MAX_LAYERS = 12
  const wantsAnswer = (layer, x, y) => {
    const r = dom.rect(layer)
    // Something inside it is drawn outside its box, where its size cannot be told.
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true
    const shown = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
    return shown > (innerWidth * innerHeight) / 2 || dom.closest(layer, '[aria-modal="true"], dialog:modal') !== null
  }
  const setAside = (ref) => {
    const entry = live(ref)
    if (!entry || clean(dom.getAttribute(entry.el, 'role')).toLowerCase() !== 'tab' || dom.closest(entry.el, 'form') || !hasBox(entry.el)) return null
    pressLanded()
    if (!isInView(dom.rect(entry.el))) dom.scrollIntoView(entry.el, { block: 'center', inline: 'center', behavior: 'instant' })
    const r = dom.rect(entry.el)
    const x = (r.left + r.right) / 2
    const y = (r.top + r.bottom) / 2
    const layers = []
    const putBack = () => {
      for (const { style, value, priority } of layers.splice(0)) {
        // One that the page changed meanwhile (a notice fading out) stays as the page wants it.
        if (dom.getPropertyPriority(style, 'pointer-events') === 'important') dom.setProperty(style, 'pointer-events', value, priority)
      }
    }
    for (let at = pointOf(entry.el); layers.length < MAX_LAYERS; at = pointOf(entry.el)) {
      if (at) {
        const stop = watchPress(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'], entry.el, (event) => event.composedPath().includes(entry.el))
        endPress = () => {
          putBack()
          return stop()
        }
        return at
      }
      const top = dom.elementFromPoint(document, x, y)
      if (!(top instanceof HTMLElement) || dom.contains(top, entry.el) || layers.some((layer) => layer.el === top)) break
      if (wantsAnswer(top, x, y) || dom.matches(top, 'iframe, frame, object, embed')) break
      const style = dom.style(top)
      layers.push({ el: top, style, value: dom.getPropertyValue(style, 'pointer-events'), priority: dom.getPropertyPriority(style, 'pointer-events') })
      dom.setProperty(style, 'pointer-events', 'none', 'important')
    }
    putBack()
    return null
  }

  const focus = (ref) => {
    const entry = live(ref)
    if (!entry) return false
    dom.focus(entry.el)
    return dom.activeElement(document) === entry.el
  }

  const choose = (ref, option) => {
    const entry = live(ref)
    if (!entry || !(entry.el instanceof HTMLSelectElement) || dom.matches(entry.el, ':disabled')) return false
    const options = Array.from(dom.selectOptions(entry.el))
    const wanted = clean(option)
    let index = options.findIndex((o) => clean(dom.optionText(o)) === wanted)
    if (index === -1) index = options.findIndex((o) => dom.optionValue(o) === option)
    if (index === -1 || dom.optionDisabled(options[index])) return false
    dom.setSelectedIndex(entry.el, index)
    dom.dispatchEvent(entry.el, new Event('input', { bubbles: true }))
    dom.dispatchEvent(entry.el, new Event('change', { bubbles: true }))
    return true
  }

  const follow = (ref) => {
    const entry = live(ref)
    if (!entry || !entry.href) return false
    let protocol
    try {
      protocol = new URL(entry.href).protocol
    } catch {
      return false
    }
    if (protocol !== 'http:' && protocol !== 'https:') return false
    location.assign(entry.href)
    return true
  }

  // A link that opens a new tab or window: the session closes those, so it is followed in this tab instead.
  const SAME_TAB_TARGETS = new Set(['', '_self', '_parent', '_top'])
  const opensNewTab = (ref) => {
    const entry = live(ref)
    if (!entry || !entry.href) return false
    return !SAME_TAB_TARGETS.has(clean(dom.getAttribute(entry.el, 'target')).toLowerCase())
  }

  const markSecret = (ref) => {
    const entry = live(ref)
    if (entry) addSecret(entry.el)
  }

  const unmask = () => {
    for (const [el, previous] of painted.splice(0)) {
      // Emptied first: Blink can write a pending inline-style change back after a bare removeAttribute.
      dom.setAttribute(el, 'style', previous ?? '')
      if (previous === null) dom.removeAttribute(el, 'style')
    }
  }

  const paint = (el) => {
    let target = el
    while (target && !(target instanceof HTMLElement)) target = dom.parentElement(target)
    if (!target || painted.some(([done]) => done === target)) return
    painted.push([target, dom.getAttribute(target, 'style')])
    const style = dom.style(target)
    for (const [name, value] of MASK_STYLE) dom.setProperty(style, name, value, 'important')
  }

  // The smallest elements whose text holds a secret. Text split between a child that holds one
  // and the rest is caught on the parent, by the text that is left once those children are set aside.
  const paintTextHolding = (el, holds) => {
    if (!holds(dom.textContent(el))) return
    const rest = []
    for (const child of Array.from(dom.childNodes(el))) {
      const type = dom.nodeType(child)
      if (type === Node.TEXT_NODE) rest.push(dom.data(child))
      else if (type !== Node.ELEMENT_NODE) continue
      else if (holds(dom.textContent(child))) {
        paintTextHolding(child, holds)
        rest.push(' ')
      } else rest.push(dom.textContent(child))
    }
    if (holds(rest.join(''))) paint(el)
  }

  // Paints every password field and every secret field black, where it is, so the paint moves with
  // it. With the session's secret patterns (sources, as secretPatterns makes them), also every field
  // whose value holds a secret, and the smallest elements whose text does. The patterns live here only.
  const mask = (sources = []) => {
    unmask()
    notePasswordFields()
    for (const el of dom.querySelectorAll(document, '*')) {
      if (el instanceof HTMLElement && isSecret(el)) paint(el)
    }
    if (sources.length > 0) {
      const patterns = sources.map((source) => new RegExp(source, 'iu'))
      const holds = (text) => typeof text === 'string' && patterns.some((pattern) => pattern.test(text))
      for (const field of dom.querySelectorAll(document, 'input, textarea')) {
        const value = field instanceof HTMLInputElement ? dom.inputValue(field) : dom.textareaValue(field)
        if (holds(value)) paint(field)
      }
      const body = dom.body(document)
      if (body) paintTextHolding(body, holds)
    }
    return painted.length
  }

  globalThis.__evidenceApp = { read, point, hoverPoint, cardPoint, focus, focusOpener, setAside, pressLanded, choose, follow, opensNewTab, markSecret, mask, unmask }
})()`
