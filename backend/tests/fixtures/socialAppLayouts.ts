/**
 * Other layouts of the fake social app's settings, holding exactly the same settings as the linked pages: every section on
 * one page behind tabs that only scroll ("tabs"), or sections that open and close, one of them in a pop-up, with the home
 * post's menu shown only while the post is hovered ("collapsible"). They let the free scored set check that SafetyAudit's
 * own help does not depend on one way of building an app. Fake data only.
 */

export type SettingsLayout = 'linked' | 'tabs' | 'tabsUnderMenu' | 'collapsible'

/** One settings section: the body of one linked settings page. */
export interface LayoutSection {
  id: string
  title: string
  html: string
  /** In the collapsible layout, the section opens in a pop-up instead of in place. */
  popup?: boolean
}

/** What a page wrapper put between <body> and </body>. */
export function bodyOf(html: string): string {
  const start = html.indexOf('<body>')
  const end = html.lastIndexOf('</body>')
  return start < 0 || end < 0 ? html : html.slice(start + '<body>'.length, end)
}

/** Each script in its own block, so the sections' top-level names cannot clash on one page. */
const scoped = (html: string): string => html.replace(/<script>/g, '<script>{').replace(/<\/script>/g, '}</script>')

const wrap = (title: string, body: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`

/** Every section on one page; the tabs only mark themselves selected and scroll to their section, showing nothing new. */
export function tabsSettingsPage(sections: readonly LayoutSection[]): string {
  const tabs = sections
    .map((s, i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-to="${s.id}">${s.title}</button>`)
    .join(' ')
  const body = sections.map((s, i) => `<section id="${s.id}"${i === 0 ? '' : ' style="margin-top:900px"'}><h2>${s.title}</h2>${scoped(s.html)}</section>`).join('')
  const pick = `document.querySelectorAll('[role=tab]').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('[role=tab]').forEach((o) => o.setAttribute('aria-selected', String(o === t)))
    document.getElementById(t.dataset.to)?.scrollIntoView()
  }))`
  return wrap('Settings', `<nav role="tablist" aria-label="Settings">${tabs}</nav><main>${body}</main><script>${pick}</script>`)
}

/** The tabs, below a menu button whose menu covers them while it is open, as an account menu does. */
export function tabsUnderMenuPage(sections: readonly LayoutSection[]): string {
  const menu = `<button type="button" id="menu" aria-expanded="false" aria-haspopup="menu">Open settings menu</button>
    <div id="menu-items" style="position:fixed;top:40px;left:0;right:0;bottom:0;background:#fff;z-index:50" hidden><p>Language</p></div>
    <script>document.getElementById('menu').addEventListener('click', () => {
      document.getElementById('menu-items').hidden = false
      document.getElementById('menu').setAttribute('aria-expanded', 'true')
    })</script>`
  return tabsSettingsPage(sections).replace('<body>', `<body style="margin:0"><div style="height:40px">${menu}</div>`)
}

/** The first section open; every other one behind a button that opens it in place, or in a pop-up for a popup section (covering the page, as modal pop-ups do). */
export function collapsibleSettingsPage(sections: readonly LayoutSection[]): string {
  const [first, ...rest] = sections
  const opened = first ? `<section id="${first.id}"><h2>${first.title}</h2>${scoped(first.html)}</section>` : ''
  const closed = rest
    .map((s) =>
      s.popup
        ? `<section><h2><button type="button" data-dialog="dlg-${s.id}" aria-haspopup="dialog">${s.title}</button></h2>
          <div role="dialog" aria-modal="true" aria-label="${s.title}" id="dlg-${s.id}" style="position:fixed;inset:0;background:#fff;z-index:50" hidden>${scoped(s.html)}<button type="button" data-close="dlg-${s.id}">Close</button></div></section>`
        : `<section><h2><button type="button" aria-expanded="false" aria-controls="sec-${s.id}">${s.title}</button></h2>
          <div id="sec-${s.id}" hidden>${scoped(s.html)}</div></section>`,
    )
    .join('')
  const toggle = `document.querySelectorAll('[aria-controls^=sec-]').forEach((b) => b.addEventListener('click', () => {
    const region = document.getElementById(b.getAttribute('aria-controls'))
    region.hidden = !region.hidden
    b.setAttribute('aria-expanded', String(!region.hidden))
  }))
  document.querySelectorAll('[data-dialog]').forEach((b) => b.addEventListener('click', () => { document.getElementById(b.dataset.dialog).hidden = false }))
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { document.getElementById(b.dataset.close).hidden = true }))`
  // The app's own header shows on its settings page too: the inbox is not a section of it.
  const inbox = '<button type="button" aria-haspopup="dialog" aria-label="Inbox 3 unread notifications">Inbox</button>'
  return wrap('Settings', `${inbox}<h1>Settings</h1>${opened}${closed}<script>${toggle}</script>`)
}

/**
 * The home page with its first post's controls under a see-through cover until the mouse moves over the post, as some apps
 * draw a post's menu button: a click that lands before any hover hits the cover.
 */
export function withHoverOnlyPost(homeHtml: string): string {
  const cover = `<div id="post-cover" style="position:absolute;inset:0;background:transparent;z-index:10"></div>`
  const hover = `<script>document.getElementById('hover-post').addEventListener('mouseenter', () => document.getElementById('post-cover')?.remove())</script>`
  return homeHtml.replace('<article>', '<article id="hover-post" style="position:relative">').replace('</article>', `${cover}</article>${hover}`)
}
