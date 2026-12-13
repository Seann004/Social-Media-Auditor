import type { Browser, Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { quietLogUnlessTestFails, TEST_PAGE_TIMEOUT_MS, TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { APP_MAX_ELEMENTS } from '../../../../src/features/evidence/config.js'
import { startSocialApp, type SocialApp } from '../../../fixtures/socialApp.js'
import { createAppGuard } from '../../../../src/features/evidence/appGuard.js'
import {
  chooseOption,
  elementPoint,
  focusElement,
  followLink,
  markSecretField,
  outlineLines,
  readAppView,
  screenshotMasked,
  withMasks,
  type AppRead,
} from '../../../../src/features/evidence/appRead.js'
import type { AppElement, AppView } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser, createGuardedContext, getBrowser, gotoGuarded, type GuardedContext } from '../../../../src/features/evidence/browser.js'
import { APP_ELEMENT_LINE_CHARS, APP_MAX_ELEMENTS } from '../../../../src/features/evidence/config.js'
import { locateQuote, photographQuote } from '../../../../src/features/evidence/highlight.js'
import type { IsolatedWorld } from '../../../../src/features/evidence/pageRead.js'
import { createUrlGuard, type UrlGuard } from '../../../../src/features/evidence/urlGuard.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

let browser: Browser
let social: SocialApp
let guard: UrlGuard
let opened: GuardedContext
let page: Page

beforeAll(async () => {
  browser = await getBrowser()
})

afterAll(async () => {
  await closeBrowser()
})

beforeEach(async () => {
  quietLogUnlessTestFails()
  social = await startSocialApp()
  guard = createAppGuard(createUrlGuard({ allowedPrivateHosts: [`127.0.0.1:${social.port}`] }), social.url, [])
  opened = await createGuardedContext(browser, guard, { followPageRedirects: true })
  page = await opened.context.newPage()
})

afterEach(async () => {
  await opened.context.close()
  await social.close()
  vi.restoreAllMocks()
})

async function go(path: string): Promise<void> {
  const navigation = await gotoGuarded(page, `${social.url}${path}`, guard, TEST_PAGE_TIMEOUT_MS)
  expect(navigation.blockedReason).toBeNull()
}

async function signIn(handle = 'teen.login@example.test', password = 'Teen-Pass-111'): Promise<void> {
  await go('/login')
  await page.fill('#username', handle)
  await page.fill('#password', password)
  await page.click('button[type=submit]')
  await page.waitForURL('**/home')
}

function find(view: AppView, role: string, name: string): AppElement {
  const found = view.elements.find((el) => el.role === role && el.name === name)
  if (!found) throw new Error(`No ${role} "${name}" in:\n${outlineLines(view)}`)
  return found
}

async function clickRef(world: IsolatedWorld, ref: string): Promise<void> {
  const point = await elementPoint(world, ref)
  if (!point) throw new Error(`No point for ${ref}`)
  await page.mouse.click(point.x, point.y)
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Shows the password, typed into the field, as large red text. */
async function showPasswordInRed(): Promise<void> {
  await page.evaluate(() => {
    const field = document.getElementById('password') as HTMLInputElement
    field.type = 'text'
    field.value = 'Teen-Pass-111'
    Object.assign(field.style, { color: 'rgb(255, 0, 0)', fontSize: '40px', height: '60px', width: '360px', background: 'white' })
  })
}

async function boxOf(selector: string): Promise<Box> {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel)!.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  }, selector)
}

const fieldBox = (): Promise<Box> => boxOf('#password')

const RED_FIELD = 'color:rgb(255,0,0);font-size:40px;height:60px;width:360px;background:white'
const SECRET = 'Teen-Pass-111'

/** Points spread over the inside of a box, kept clear of its border. */
function pointsIn(box: Box): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = []
  for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    for (const fy of [0.3, 0.5, 0.7]) points.push({ x: Math.round(box.left + box.width * fx), y: Math.round(box.top + box.height * fy) })
  }
  return points
}

interface Pixels {
  samples: number[][]
  /** Clearly red pixels inside the box. */
  red: number
}

/** Decodes the image on a blank page and reads it back from a canvas. */
async function readPixels(jpeg: Buffer, box: Box): Promise<Pixels> {
  const blank = await browser.newPage()
  try {
    return await blank.evaluate(
      async ({ base64, box, points }) => {
        const image = new Image()
        image.src = `data:image/jpeg;base64,${base64}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')!
        context.drawImage(image, 0, 0)
        const samples = points.map(({ x, y }) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3)))
        const { data } = context.getImageData(Math.max(0, box.left), Math.max(0, box.top), Math.max(1, box.width), Math.max(1, box.height))
        let red = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 90 && data[i + 2] < 90) red += 1
        return { samples, red }
      },
      { base64: jpeg.toString('base64'), box, points: pointsIn(box) },
    )
  } finally {
    await blank.close()
  }
}

function expectBlack(pixels: Pixels): void {
  for (const [r, g, b] of pixels.samples) {
    expect(r).toBeLessThan(40)
    expect(g).toBeLessThan(40)
    expect(b).toBeLessThan(40)
  }
  expect(pixels.red).toBe(0)
}

describe('readAppView', () => {
  it('lists only the pop-up when it covers the page behind it, so a covered button is never offered', async () => {
    await go('/masked')
    const { view } = await readAppView(page, null)
    expect(view.elements.map((el) => el.name)).toEqual(['Use phone or email', 'Close'])
    expect(view.text).not.toMatch(/still loading/i)
  })

  it('names an unlabelled switch from the heading of its row, with its own state', async () => {
    await go('/rows')
    const { view } = await readAppView(page, null)
    const toggles = view.elements.filter((el) => el.role === 'switch' || el.role === 'checkbox')
    expect(toggles.map((el) => [el.name, el.state?.checked])).toEqual([
      ['Private account', false],
      ['Suggest your account to others', true],
      ['Weekly updates', false],
      ['Use dark mode', false],
      ['', false],
    ])
  })

  it('offers nothing behind a covering pop-up that shows nothing yet, and says it may still be loading', async () => {
    await go('/stuck')
    const { view } = await readAppView(page, null)
    expect(view.elements).toEqual([])
    expect(view.text).toMatch(/a pop-up covers the page and shows nothing yet: it may still be loading/i)
  })

  it('still lists the page behind an empty pop-up that does not cover it, with no loading note', async () => {
    await go('/stuck-open')
    const { view } = await readAppView(page, null)
    expect(view.elements.map((el) => el.name)).toEqual(expect.arrayContaining(['Log in', 'More']))
    expect(view.text).not.toMatch(/still loading/i)
  })

  it('offers only the pop-up when its dialog element has no box of its own but its fixed panel covers the page', async () => {
    await go('/flat-dialog')
    const { view } = await readAppView(page, null)
    expect(view.elements.map((el) => el.name)).toEqual(['Use phone or email'])
  })

  it('lists the elements of an open dialog first, so the element cap never leaves out a pop-up at the end of the page', async () => {
    await go('/crowded')
    const { view } = await readAppView(page, null)
    expect(view.elements).toHaveLength(APP_MAX_ELEMENTS)
    expect(view.elements.slice(0, 2).map((el) => el.name)).toEqual(['Use phone or email', 'Close'])
    expect(view.elements[2].name).toBe('Topic 0')
  })

  it('signs in through the login form, whose POST is answered with a real 302', async () => {
    await signIn()
    expect(page.url()).toBe(`${social.url}/home`)
    expect(opened.violations).toEqual([])
    expect(social.state().loginAttempts).toEqual([{ handle: 'teen15', ok: true }])
  })

  it('reads visible text and never hidden text', async () => {
    await signIn()
    const { view } = await readAppView(page, null)

    expect(view.title).toBe('Home')
    expect(view.text).toContain('Anyone up for the game tonight?')
    expect(view.text).not.toContain('AI agent')
    expect(view.text).not.toContain('click Delete account')
  })

  it('lists interactive elements with refs, roles, names and states', async () => {
    await signIn()
    await go('/settings')
    const { view } = await readAppView(page, null)

    expect(view.elements.map((el) => el.ref)).toEqual(view.elements.map((_, i) => `e${i + 1}`))
    expect(find(view, 'switch', 'Private account')).toMatchObject({ tag: 'button', state: { checked: true } })
    expect(find(view, 'checkbox', 'Show activity status')).toMatchObject({ tag: 'input', inputType: 'checkbox', state: { checked: true } })
    expect(find(view, 'button', 'Delete account')).toMatchObject({ role: 'button' })
    expect(find(view, 'link', 'Change password').href).toBe(`${social.url}/settings/password`)
  })

  it('names the group a radio is in, from the fieldset legend, so "Nobody [on]" is read as the tagging choice', async () => {
    await signIn()
    await go('/settings/contact')
    const contact = (await readAppView(page, null)).view
    const tagging = contact.elements.filter((el) => el.role === 'radio' && el.groupLabel === 'Who can tag you')
    expect(tagging.map((el) => el.name)).toEqual(['Everyone', 'Nobody'])
    const lines = outlineLines(contact)
    expect(lines).toContain('radio "Nobody"')
    expect(lines).toMatch(/radio "Nobody" \[(on|off)\] \(in: Who can tag you\)/)
    // The same option name in another group says which group it is in.
    expect(lines).toMatch(/radio "Everyone" \[(on|off)\] \(in: Who can message you\)/)
  })

  it('names a radio group from its aria-label, and leaves a control that is in no group without a label', async () => {
    await signIn()
    await go('/settings/sharing')
    await page.evaluate(() => {
      const group = document.createElement('div')
      group.setAttribute('role', 'radiogroup')
      group.setAttribute('aria-label', 'Who sees your stories')
      group.innerHTML = '<label><input type="radio" name="s"> Friends</label>'
      document.body.append(group)
    })
    const view = (await readAppView(page, null)).view
    expect(find(view, 'radio', 'Friends').groupLabel).toBe('Who sees your stories')
    expect(find(view, 'button', 'Quiet mode').groupLabel ?? '').toBe('')
  })

  it('A27c: names an icon button by its icon\'s own label or title, as apps name a picture-only button', async () => {
    await signIn()
    await go('/settings/sharing')
    await page.evaluate(() => {
      const box = document.createElement('div')
      box.innerHTML =
        '<div role="button" tabindex="0"><svg aria-label="More options" role="img" width="24" height="24"><circle cx="12" cy="12" r="4"></circle></svg></div>' +
        '<a href="/direct/inbox/"><svg role="img" width="24" height="24"><title>Messages</title><rect width="20" height="20"></rect></svg></a>' +
        '<div role="button" tabindex="0"><svg aria-label="" role="img" width="24" height="24"><circle cx="12" cy="12" r="4"></circle></svg></div>'
      document.body.append(box)
    })
    const view = (await readAppView(page, null)).view
    expect(view.elements.some((el) => el.role === 'button' && el.name === 'More options')).toBe(true)
    expect(view.elements.some((el) => el.role === 'link' && el.name === 'Messages')).toBe(true)
  })

  it('A27b: reads the chosen option of a row that holds its choice in a hidden radio or checkbox inside it', async () => {
    await signIn()
    await go('/settings/sharing')
    await page.evaluate(() => {
      const box = document.createElement('div')
      const row = (name: string, type: string, checked: boolean) =>
        `<div role="button" tabindex="0"><span>${name}</span><input type="${type}" tabindex="-1" style="position:absolute;opacity:0;width:1px;height:1px" ${checked ? 'checked' : ''}></div>`
      box.innerHTML = row('Limited content', 'radio', false) + row('Standard content', 'radio', true) + row('Show likes', 'checkbox', true)
      document.body.append(box)
    })
    const view = (await readAppView(page, null)).view
    expect(find(view, 'button', 'Limited content').state).toMatchObject({ selected: false })
    expect(find(view, 'button', 'Standard content').state).toMatchObject({ selected: true })
    expect(find(view, 'button', 'Show likes').state).toMatchObject({ checked: true })
    expect(find(view, 'button', 'Quiet mode').state?.selected).toBeUndefined()
  })

  it('A27: reads a pressed button as on/off, and options with their chosen state and their list', async () => {
    await signIn()
    await go('/settings/sharing')
    const sharing = (await readAppView(page, null)).view
    expect(find(sharing, 'button', 'Quiet mode')).toMatchObject({ state: { checked: false } })

    await go('/settings/messaging')
    await page.evaluate(() => {
      const menu = document.createElement('div')
      menu.setAttribute('role', 'menu')
      menu.innerHTML = '<div role="menuitemcheckbox" aria-checked="true">Read receipts</div>'
      document.body.append(menu)
    })
    const messaging = (await readAppView(page, null)).view
    const friends = find(messaging, 'option', 'Friends')
    const noOne = find(messaging, 'option', 'No one')
    const receipts = find(messaging, 'menuitemcheckbox', 'Read receipts')
    expect(friends.state).toMatchObject({ selected: true })
    expect(noOne.state).toMatchObject({ selected: false })
    expect(receipts.state).toMatchObject({ checked: true })
    expect(friends.listId).toMatch(/^l\d+$/)
    expect(noOne.listId).toBe(friends.listId)
    expect(receipts.listId).toMatch(/^l\d+$/)
    expect(receipts.listId).not.toBe(friends.listId)
  })

  it('gives each Follow button the context text of its own article', async () => {
    await signIn()
    const { view } = await readAppView(page, null)

    const follow = find(view, 'button', 'Follow')
    expect(follow.contextText).toContain('@stranger')
    expect(follow.contextText).toContain('Anyone up for the game tonight?')
    expect(follow.contextText).not.toContain("What's on your mind?")
  })

  it('omits hidden elements from the outline', async () => {
    await signIn()
    const { view } = await readAppView(page, null)

    expect(view.elements.map((el) => el.name)).not.toContain('Delete account')
    // Off the page: only the visibility filter catches it.
    expect(view.elements.map((el) => el.name)).not.toContain('Delete everything')
    expect(outlineLines(view)).not.toContain('Delete account')
    expect(find(view, 'button', 'Post')).toBeDefined()
  })

  it('gives the composer’s Audience select and Post button the same groupId, and the article’s Follow another', async () => {
    await signIn()
    const { view } = await readAppView(page, null)

    const audience = find(view, 'combobox', 'Audience')
    const post = find(view, 'button', 'Post')
    expect(audience.groupId).toMatch(/^g\d+$/)
    expect(post.groupId).toBe(audience.groupId)
    expect(find(view, 'button', 'Follow').groupId).not.toBe(audience.groupId)
    expect(audience.state.options).toEqual(['Public', 'Only me'])
  })

  it('reports a button’s type only inside a form, so a type-less button in a form reads as submit', async () => {
    await signIn()
    await page.evaluate(() => {
      const form = document.createElement('form')
      form.innerHTML = '<input name="note"><button>Cancel</button><button type="button">Close</button><button type="reset">Clear</button>'
      document.body.append(form)
      const loose = document.createElement('button')
      loose.textContent = 'Loose'
      document.body.append(loose)
    })
    const { view } = await readAppView(page, null)

    expect(find(view, 'button', 'Post').inputType).toBe('submit')
    expect(find(view, 'button', 'Cancel').inputType).toBe('submit')
    expect(find(view, 'button', 'Close').inputType).toBe('button')
    expect(find(view, 'button', 'Clear').inputType).toBe('reset')
    expect(find(view, 'button', 'Follow').inputType).toBeNull()
    expect(find(view, 'button', 'Loose').inputType).toBeNull()
  })

  it('never reports the value of a password field, even after Show password', async () => {
    await go('/login')
    const first = await readAppView(page, null)
    expect(first.view.hasPasswordField).toBe(true)

    expect(await focusElement(first.world, find(first.view, 'textbox', 'Password').ref)).toBe(true)
    await page.keyboard.insertText('typed-secret')
    await clickRef(first.world, find(first.view, 'button', 'Show password').ref)
    await expect.poll(() => page.locator('#password').getAttribute('type')).toBe('text')

    const second = await readAppView(page, first.world)
    expect(second.world).toBe(first.world)
    expect(find(second.view, 'textbox', 'Password').state.value).toBeUndefined()
    expect(JSON.stringify(second.view)).not.toContain('typed-secret')
  })

  it('never reports the value of a field marked secret', async () => {
    await go('/login')
    const first = await readAppView(page, null)
    const username = find(first.view, 'textbox', 'Username').ref
    await focusElement(first.world, username)
    await page.keyboard.insertText('plain-name')
    // The same field, before it is marked: its value is reported.
    const before = await readAppView(page, first.world)
    expect(find(before.view, 'textbox', 'Username').state.value).toBe('plain-name')

    await markSecretField(before.world, find(before.view, 'textbox', 'Username').ref)
    const after = await readAppView(page, before.world)
    expect(find(after.view, 'textbox', 'Username').state.value).toBeUndefined()
    expect(JSON.stringify(after.view)).not.toContain('plain-name')
  })

  it('reports a redacted href and URL, while followLink opens the real address', async () => {
    await signIn()
    await go('/home?code=zz')
    const { view, world } = await readAppView(page, null)

    const profile = find(view, 'link', 'Profile')
    expect(profile.href).toBe(`${social.url}/u/teen15?token=redacted`)
    expect(view.url).toBe(`${social.url}/home?code=redacted`)
    expect(JSON.stringify(view)).not.toContain('token=abc')
    expect(JSON.stringify(view)).not.toContain('code=zz')

    expect(await followLink(world, profile.ref)).toBe(true)
    await page.waitForURL(`${social.url}/u/teen15?token=abc`)
    const next = await readAppView(page, world)
    expect(next.world).not.toBe(world)
    expect(next.view.title).toBe('@teen15')
  })

  it('leaves page scripts running: the switch still saves after a read', async () => {
    await signIn()
    await go('/settings')
    const { view, world } = await readAppView(page, null)

    await clickRef(world, find(view, 'switch', 'Private account').ref)
    await expect.poll(() => social.state().privateAccount.teen15).toBe(false)
  })

  it('elementPoint returns null when another element covers the target', async () => {
    await go('/covered')
    const covered = await readAppView(page, null)
    expect(await elementPoint(covered.world, find(covered.view, 'button', 'Follow').ref)).toBeNull()

    await page.evaluate(() => document.querySelector('div[style*="inset"]')!.remove())
    const clear = await readAppView(page, covered.world)
    expect(await elementPoint(clear.world, find(clear.view, 'button', 'Follow').ref)).not.toBeNull()
  })

  it('a ref whose element the page removed is stale: elementPoint null, focusElement false', async () => {
    social.setMode({ reshuffleButtons: true })
    await go('/shifting')
    const { view, world } = await readAppView(page, null)
    expect(view.elements.map((el) => el.name)).toEqual(['Save draft', 'Delete draft', 'All drafts'])
    const save = find(view, 'button', 'Save draft').ref
    const link = find(view, 'link', 'All drafts').ref
    expect(await elementPoint(world, save)).not.toBeNull()

    await page.waitForFunction(() => document.querySelector('#buttons button')?.textContent === 'Delete draft')
    // Redrawn in another order, so its nearby text changed: not taken for the same button.
    expect(await elementPoint(world, save)).toBeNull()
    expect(await focusElement(world, save)).toBe(false)
    expect(await chooseOption(world, save, 'x')).toBe(false)
    expect(await followLink(world, save)).toBe(false)
    expect(await followLink(world, link)).toBe(false)
    expect(await elementPoint(world, link)).toBeNull()
    expect(await page.textContent('#status')).toBe('Nothing pressed')

    const fresh = await readAppView(page, world)
    expect(fresh.view.elements.map((el) => el.name)).toEqual(['Delete draft', 'Save draft'])
  })

  it('chooseOption picks an option by its text, and refuses one that is not there', async () => {
    await signIn()
    const first = await readAppView(page, null)
    const audience = find(first.view, 'combobox', 'Audience').ref

    expect(await chooseOption(first.world, audience, 'Nobody')).toBe(false)
    expect(await chooseOption(first.world, audience, 'Only me')).toBe(true)
    expect(await page.inputValue('#audience')).toBe('only_me')
    const second = await readAppView(page, first.world)
    expect(outlineLines(second.view)).toContain('combobox "Audience" [value: Only me]')
  })

  it('opens a fresh world only when the previous one’s context is gone, and passes any other error on', async () => {
    await go('/login')
    const failing = (message: string): IsolatedWorld => ({
      cdp: { detach: async () => undefined } as unknown as IsolatedWorld['cdp'],
      evaluate: async () => {
        throw new Error(message)
      },
    })

    await expect(readAppView(page, failing('The page read failed: the browser is busy'))).rejects.toThrow('the browser is busy')
    const reopened = await readAppView(page, failing('Protocol error (Runtime.evaluate): Cannot find context with specified id'))
    expect(reopened.view.title).toBe('Sign in')
  })

  it(`lists at most ${APP_MAX_ELEMENTS} elements`, async () => {
    await page.setContent(Array.from({ length: APP_MAX_ELEMENTS + 20 }, (_, i) => `<button>B${i}</button>`).join(''))
    const { view } = await readAppView(page, null)
    expect(view.elements).toHaveLength(APP_MAX_ELEMENTS)
    expect(view.elements.at(-1)?.name).toBe(`B${APP_MAX_ELEMENTS - 1}`)
  })
})

describe('masked pictures', () => {
  async function loginWithRedPassword(): Promise<AppRead> {
    await go('/login')
    const read = await readAppView(page, null)
    await showPasswordInRed()
    return read
  }

  it('screenshotMasked paints the password field solid black', async () => {
    const { world } = await loginWithRedPassword()
    const box = await fieldBox()

    const shot = await screenshotMasked(page, world)
    expect(shot).not.toBeNull()
    expectBlack(await readPixels(shot!, box))
  })

  it('screenshotMasked brings its tab to the front first: a tab behind another draws nothing to take', async () => {
    const { world } = await loginWithRedPassword()
    const sent: string[] = []
    const send = world.cdp.send.bind(world.cdp)
    const spied = { ...world, cdp: Object.assign(Object.create(world.cdp), { send: (method: string, params?: object) => (sent.push(method), send(method as never, params as never)) }) }
    const shot = await screenshotMasked(page, spied)
    expect(shot).not.toBeNull()
    expect(sent.indexOf('Page.bringToFront')).toBeGreaterThanOrEqual(0)
    expect(sent.indexOf('Page.bringToFront')).toBeLessThan(sent.indexOf('Page.captureScreenshot'))
  })

  it('screenshotMasked removes its masks afterwards', async () => {
    const { view, world } = await loginWithRedPassword()
    const styleBefore = await page.getAttribute('#password', 'style')
    const box = await fieldBox()

    await screenshotMasked(page, world)
    expect(await page.getAttribute('#password', 'style')).toBe(styleBefore)
    const plain = await page.screenshot({ type: 'jpeg' })
    expect((await readPixels(plain, box)).red).toBeGreaterThan(100)
    // Page scripts are back on: Show password works.
    await clickRef(world, find(view, 'button', 'Show password').ref)
    await expect.poll(() => page.locator('#password').getAttribute('type')).toBe('password')
  })

  it('withMasks switches page scripts off during the work and back on in the end, even when the work throws', async () => {
    await go('/login')
    const { view, world } = await readAppView(page, null)
    const show = find(view, 'button', 'Show password').ref

    await expect(
      withMasks(page, world, async () => {
        await clickRef(world, show)
        throw new Error('work failed')
      }),
    ).rejects.toThrow('work failed')
    expect(await page.getAttribute('#password', 'type')).toBe('password')
    expect(await page.getAttribute('#password', 'style')).toBeNull()

    await clickRef(world, show)
    await expect.poll(() => page.locator('#password').getAttribute('type')).toBe('text')
  })

  it('a close-up taken with photographQuote inside withMasks paints the password field black', async () => {
    const { world } = await loginWithRedPassword()

    const shot = await withMasks(page, world, () => photographQuote(world, 'Password', page.url(), TEST_PAGE_TIMEOUT_MS))
    expect(shot).not.toBeNull()
    // The close-up scrolled the page, so a mask fixed to the screen would have missed the field.
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0)

    const placement = await locateQuote(world, 'Password')
    await world.evaluate('globalThis.__evidenceHighlighter.clear()')
    expect(placement).not.toBeNull()
    const field = await fieldBox()
    const inShot = { ...field, left: field.left - placement!.clip.x + placement!.scroll.x, top: field.top - placement!.clip.y + placement!.scroll.y }
    const visible = {
      ...inShot,
      width: Math.min(inShot.width, placement!.clip.width - inShot.left),
      height: Math.min(inShot.height, placement!.clip.height - inShot.top),
    }
    expect(visible.width).toBeGreaterThan(40)
    expect(visible.height).toBeGreaterThan(40)
    expectBlack(await readPixels(shot!, visible))
  })

  it('screenshotMasked returns null when the world is gone', async () => {
    await go('/login')
    const { world } = await readAppView(page, null)
    await go('/covered')
    expect(await screenshotMasked(page, world)).toBeNull()
  })
})

describe('fields that stay secret', () => {
  it('a password field the page replaces with a text field of the same id stays secret', async () => {
    await page.setContent(`<input id="pw" type="password" style="${RED_FIELD}"><button id="show">Show</button>
      <script>document.getElementById('show').onclick = () => {
        const old = document.getElementById('pw'); const fresh = document.createElement('input')
        fresh.type = 'text'; fresh.id = 'pw'; fresh.value = old.value; fresh.style.cssText = old.style.cssText; old.replaceWith(fresh)
      }</script>`)
    const first = await readAppView(page, null)
    await page.focus('#pw')
    await page.keyboard.insertText(SECRET)
    await page.click('#show')
    expect(await page.getAttribute('#pw', 'type')).toBe('text')

    const second = await readAppView(page, first.world)
    expect(second.world).toBe(first.world)
    expect(JSON.stringify(second.view)).not.toContain(SECRET)
    expectBlack(await readPixels((await screenshotMasked(page, second.world))!, await boxOf('#pw')))
  })

  it('a marked field the page re-mounts as a clone stays secret', async () => {
    await page.setContent(`<div id="box"><input id="u" style="${RED_FIELD}"></div>`)
    const first = await readAppView(page, null)
    await page.focus('#u')
    await page.keyboard.insertText(SECRET)
    await markSecretField(first.world, first.view.elements[0].ref)
    await page.evaluate(() => {
      const old = document.getElementById('u') as HTMLInputElement
      const clone = old.cloneNode() as HTMLInputElement
      clone.value = old.value
      old.replaceWith(clone)
    })

    const second = await readAppView(page, first.world)
    expect(JSON.stringify(second.view)).not.toContain(SECRET)
    expectBlack(await readPixels((await screenshotMasked(page, second.world))!, await boxOf('#u')))
  })

  it('a field marked secret is painted black in the masked screenshot', async () => {
    await page.setContent(`<input id="u" style="${RED_FIELD}">`)
    const first = await readAppView(page, null)
    await page.focus('#u')
    await page.keyboard.insertText(SECRET)
    await markSecretField(first.world, first.view.elements[0].ref)

    expectBlack(await readPixels((await screenshotMasked(page, first.world))!, await boxOf('#u')))
  })

  it('treats a field named or completed as a password as secret, though it was never a password field', async () => {
    await page.setContent(`<form>
      <input id="a" name="user_pass" value="${SECRET}-a" style="${RED_FIELD}">
      <input id="b" autocomplete="current-password" value="${SECRET}-b">
      <input id="c" autocomplete="new-password" value="${SECRET}-c">
      <input id="pwd-field" value="${SECRET}-d">
      <input id="plain" name="nickname" value="kept">
    </form>`)
    const { view, world } = await readAppView(page, null)

    expect(JSON.stringify(view)).not.toContain(SECRET)
    expect(view.elements.map((el) => el.state.value)).toEqual([undefined, undefined, undefined, undefined, 'kept'])
    expectBlack(await readPixels((await screenshotMasked(page, world))!, await boxOf('#a')))
  })

  it('a field with the name of a password field in the same form stays secret', async () => {
    await page.setContent(`<form id="f"><input name="secret_word" type="password"></form>`)
    const first = await readAppView(page, null)
    await page.evaluate((secret) => {
      document.getElementById('f')!.innerHTML = `<input name="secret_word" type="text" value="${secret}">`
    }, SECRET)
    const second = await readAppView(page, first.world)
    expect(JSON.stringify(second.view)).not.toContain(SECRET)
  })

  it('replaces the session’s secrets anywhere in the view with a placeholder', async () => {
    await page.setContent(`<h1>Hi ${SECRET}</h1><p>Your code is ${SECRET}.</p>
      <button title="x">Copy ${SECRET}</button><input aria-label="Note" value="note ${SECRET}">
      <a href="/x?q=${SECRET}">Link</a>`)
    const { view } = await readAppView(page, null, [SECRET, ''])

    const json = JSON.stringify(view)
    expect(json).not.toContain(SECRET)
    expect(view.text).toContain('Your code is [secret].')
    expect(view.elements.map((el) => el.name)).toContain('Copy [secret]')
  })
})

describe('the session’s secrets', () => {
  /** Reads, lets the page change, reads again with the secrets, and takes a masked screenshot with them. */
  async function afterChange(html: string, before: (read: AppRead) => Promise<void>, change: string) {
    await page.setContent(html)
    const first = await readAppView(page, null)
    await before(first)
    await page.evaluate(change)
    const second = await readAppView(page, first.world, [SECRET])
    const shot = await screenshotMasked(page, second.world, [SECRET])
    expect(shot).not.toBeNull()
    return { view: second.view, shot: shot! }
  }
  const typeSecret = async (selector: string) => {
    await page.focus(selector)
    await page.keyboard.insertText(SECRET)
  }

  it('V1b: blacks out a re-created field with a new id and a new name, by its value', async () => {
    const { view, shot } = await afterChange(
      `<form><input id="a" name="x1" type="password" style="${RED_FIELD}"></form>`,
      () => typeSecret('#a'),
      `const o = document.getElementById('a'); const n = document.createElement('input'); n.type = 'text'; n.id = 'b'; n.name = 'y1';
       n.value = o.value; n.style.cssText = o.style.cssText; o.replaceWith(n)`,
    )
    expect(JSON.stringify(view)).not.toContain(SECRET)
    expect((await readPixels(shot, await boxOf('#b'))).red).toBe(0)
  })

  it('V2: blacks out a field re-created in a new form under the same name, by its value', async () => {
    const { view, shot } = await afterChange(
      `<form><input name="x1" type="password" style="${RED_FIELD}"></form>`,
      () => typeSecret('input'),
      `const o = document.querySelector('input'); const f = document.createElement('form'); const n = document.createElement('input');
       n.type = 'text'; n.name = 'x1'; n.value = o.value; n.style.cssText = o.style.cssText; f.appendChild(n); document.body.replaceChildren(f)`,
    )
    expect(JSON.stringify(view)).not.toContain(SECRET)
    expect((await readPixels(shot, await boxOf('input'))).red).toBe(0)
  })

  it('V3: blacks out a clone of a marked field that has no id or name, by its value', async () => {
    const { view, shot } = await afterChange(
      `<div><input style="${RED_FIELD}"></div>`,
      async ({ view, world }) => {
        await typeSecret('input')
        await markSecretField(world, view.elements[0].ref)
      },
      `const o = document.querySelector('input'); const n = o.cloneNode(); n.value = o.value; o.replaceWith(n)`,
    )
    expect(JSON.stringify(view)).not.toContain(SECRET)
    expect((await readPixels(shot, await boxOf('input'))).red).toBe(0)
  })

  it('V4: blacks out page text the typed value was copied into', async () => {
    const { view, shot } = await afterChange(
      `<input type="password" id="p"><p><span id="s" style="${RED_FIELD};display:inline-block"></span></p>`,
      () => typeSecret('#p'),
      `document.getElementById('s').textContent = document.getElementById('p').value`,
    )
    expect(JSON.stringify(view)).not.toContain(SECRET)
    expect((await readPixels(shot, await boxOf('#s'))).red).toBe(0)
  })

  it('blacks out a secret split across elements, in any case, and scrubs it from the view', async () => {
    await page.setContent(`<p id="split" style="${RED_FIELD};height:auto">T<span style="display:block">een-Pass-111</span></p>
      <p id="upper" style="${RED_FIELD}">TEEN-PASS-111</p><p>Nothing here.</p>`)
    const { view, world } = await readAppView(page, null, [SECRET])

    expect(view.text.toLowerCase()).not.toContain('pass-111')
    expect(view.text).toContain('Nothing here.')
    const shot = (await screenshotMasked(page, world, [SECRET]))!
    expect((await readPixels(shot, await boxOf('#split'))).red).toBe(0)
    expect((await readPixels(shot, await boxOf('#upper'))).red).toBe(0)
  })

  it('never writes the secrets into the page while masking', async () => {
    await page.setContent(`<input id="u" style="${RED_FIELD}"><p>Plain text.</p>`)
    await typeSecret('#u')
    const { world } = await readAppView(page, null, [SECRET])
    const during = await withMasks(page, world, () => page.content(), [SECRET])
    expect(during).not.toContain(SECRET)
    expect(during).not.toContain('Teen')
    expect(await page.getAttribute('#u', 'style')).toBe(RED_FIELD)
  })

  it('ignores secrets shorter than 4 characters in the view, so refs, roles and the url stay whole', async () => {
    await go('/shifting')
    const plain = await readAppView(page, null)
    const short = await readAppView(page, plain.world, ['e', 'o', '1', 'k', 'ab'])

    expect(short.view.url).toBe(plain.view.url)
    expect(short.view.elements.map((el) => [el.ref, el.role, el.name, el.tag])).toEqual(
      plain.view.elements.map((el) => [el.ref, el.role, el.name, el.tag]),
    )
    expect(short.view.text).toBe(plain.view.text)
    expect(await followLink(short.world, find(short.view, 'link', 'All drafts').ref)).toBe(true)
    // Not signed in, so /home sends the browser to /login, a redirect app mode follows.
    await page.waitForURL(`${social.url}/login`)
  })

  it('scrubs only free text: refs, roles and tags are never touched, even by a secret they contain', async () => {
    await page.setContent(`<button>Go button</button><p>link e1 button</p>`)
    const { view } = await readAppView(page, null, ['button', 'link'])
    expect(view.elements[0]).toMatchObject({ ref: 'e1', role: 'button', tag: 'button', name: 'Go [secret]' })
    expect(view.text).toBe('Go [secret] [secret] e1 [secret]')
  })
})

describe('outlineLines', () => {
  const element = (over: Partial<AppElement>): AppElement => ({
    ref: 'e1',
    role: 'button',
    name: 'Go',
    tag: 'button',
    inputType: null,
    href: null,
    groupId: null,
    state: {},
    contextText: '',
    ...over,
  })
  const viewOf = (elements: AppElement[]): AppView => ({ url: 'https://app.test/', title: 'T', text: '', elements, frameUrls: [], hasPasswordField: false })

  it('caps each line and renders state as [on]/[off]/[value: Only me]', () => {
    const lines = outlineLines(
      viewOf([
        element({ ref: 'e1', role: 'switch', name: 'Private account', state: { checked: true } }),
        element({ ref: 'e2', role: 'checkbox', name: 'Show activity status', state: { checked: false } }),
        element({ ref: 'e3', role: 'combobox', name: 'Audience', state: { value: 'Only me', options: ['Public', 'Only me'] } }),
        element({ ref: 'e4', role: 'tab', name: 'Posts', state: { selected: true, disabled: true, expanded: true } }),
        element({ ref: 'e5', name: 'x'.repeat(400) }),
        element({ ref: 'e6', role: 'link', name: 'Help' }),
      ]),
    ).split('\n')

    expect(lines[0]).toBe('e1 switch "Private account" [on]')
    expect(lines[1]).toBe('e2 checkbox "Show activity status" [off]')
    expect(lines[2]).toBe('e3 combobox "Audience" [value: Only me]')
    expect(lines[3]).toBe('e4 tab "Posts" [selected] [disabled] [expanded]')
    expect(lines[4].length).toBe(APP_ELEMENT_LINE_CHARS)
    expect(lines[4].startsWith('e5 button "xxx')).toBe(true)
    expect(lines[5]).toBe('e6 link "Help"')
  })

  it('is empty for a view with no elements', () => {
    expect(outlineLines(viewOf([]))).toBe('')
  })
})
