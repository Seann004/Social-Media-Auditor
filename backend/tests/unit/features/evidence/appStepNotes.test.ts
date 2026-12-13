import { describe, expect, it } from 'vitest'
import { SECRET_PLACEHOLDER } from '../../../../src/features/evidence/appSecrets.js'
import { errorPageNote, newMessageOf, pageDetail } from '../../../../src/features/evidence/appStepNotes.js'
import type { AppView } from '../../../../src/features/evidence/appTypes.js'

const view = (text: string, url = 'http://app.test/login', title = 'T'): AppView => ({ url, title, text, elements: [], frameUrls: [], hasPasswordField: false })

// The view's text is the page's innerText normalised: blocks are joined by single spaces.
describe('newMessageOf', () => {
  it('finds the text the page gained, between what stayed the same', () => {
    const before = view('Social Share moments with friends. Username Password Sign in Social, a test app.')
    const after = view('Social Share moments with friends. Username Password Sign in Invalid e-mail address or password. Social, a test app.')
    expect(newMessageOf(before, after)).toBe('Invalid e-mail address or password.')
  })

  it('finds a message that replaced another one', () => {
    expect(newMessageOf(view('Sign in Wrong password Help'), view('Sign in Too many attempts, wait a minute Help'))).toBe('Too many attempts, wait a minute')
  })

  it('finds nothing when nothing new was shown', () => {
    expect(newMessageOf(view('Social Hello'), view('Social Hello'))).toBeNull()
    expect(newMessageOf(view('Social Hello there'), view('Social Hello'))).toBeNull()
  })

  it('a change with no words is not a message', () => {
    expect(newMessageOf(view('Cart 1 item'), view('Cart 2 item'))).toBeNull()
  })

  it('a whole new page of content at the same address is not a message', () => {
    const content = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
    expect(newMessageOf(view('Sign in Username Password'), view(content))).toBeNull()
  })

  it('a short page that replaced most of the old one is new content, not a message', () => {
    const signInPage = view('Social Share moments with friends. Username Password Show password Sign in Social, a test app.')
    expect(newMessageOf(signInPage, view('Settings Messages Profile Help centre @stranger Anyone up for the game tonight?'))).toBeNull()
  })

  it('cuts a long message to about 100 characters', () => {
    const long = `Error: ${'a long explanation '.repeat(8).trim()}`
    const found = newMessageOf(view('Home Help'), view(`Home ${long} Help`))!
    expect(found.length).toBeLessThanOrEqual(101)
    expect(found.endsWith('…')).toBe(true)
  })

  it('drops the message when it holds a secret, so a typed password or login never reaches a line', () => {
    expect(newMessageOf(view('Home'), view(`Home No account for ${SECRET_PLACEHOLDER}`))).toBeNull()
    expect(newMessageOf(view('Home'), view('Home See https://x.test/?token=redacted'))).toBeNull()
  })

  it('drops a message that repeats any text the AI typed in the check', () => {
    expect(newMessageOf(view('Search'), view('Search Results for private accounts'), ['private accounts'])).toBeNull()
    expect(newMessageOf(view('Feed Help'), view('Feed Your post: Hello Teen Help'), ['other', 'hello teen'])).toBeNull()
    expect(newMessageOf(view('Feed Help'), view('Feed Post shared Help'), ['hello teen'])).toBe('Post shared')
  })

  it('a short typed text, or one inside a longer word, does not drop the message', () => {
    expect(newMessageOf(view('Sign in Help'), view('Sign in Wrong password Help'), ['a', 'or'])).toBe('Wrong password')
    expect(newMessageOf(view('Sign in Help'), view('Sign in Wrong password Help'), ['pass'])).toBe('Wrong password')
    expect(newMessageOf(view('Sign in Help'), view('Sign in Wrong password Help'), ['wrong'])).toBeNull()
  })

  it('a clock, a counter or a swapped word is not a message', () => {
    expect(newMessageOf(view('Inbox Last seen Monday Help'), view('Inbox Last seen Tuesday Help'))).toBeNull()
    expect(newMessageOf(view('Inbox Updated 10:41 Help'), view('Inbox Updated 10:42 Help'))).toBeNull()
    expect(newMessageOf(view('Status: Online Help'), view('Status: Away Help'))).toBeNull()
  })

  it('a change that replaced more than 5 words of the old page is not a message', () => {
    const before = view('Home one two three four five six seven eight nine ten eleven twelve thirteen fourteen Help')
    const after = view('Home Saved now Help one two three four five six seven eight nine ten eleven twelve thirteen fourteen Help'.replace('Help one two three four five six', 'x y'))
    expect(newMessageOf(before, after)).toBeNull()
  })
})

describe('errorPageNote', () => {
  it.each([
    ['the whole text', view('Not found.'), 'Not found'],
    ['the title', view('This page could not be found Back home', 'http://app.test/x', '404'), '404'],
    ['the title, any case', view('Sorry about that', 'http://app.test/x', 'Page Not Found'), 'Page Not Found'],
    ['the first sentence', view('FORBIDDEN. You may not see this.'), 'FORBIDDEN'],
    ['a status title', view('Ask the owner for access', 'http://app.test/x', 'Access denied'), 'Access denied'],
  ])('names the error when it is %s', (_, page, said) => {
    expect(errorPageNote(page)).toBe(said)
  })

  it('says nothing for an ordinary page, or an error phrase inside a longer title or text', () => {
    expect(errorPageNote(view('Settings Private account'))).toBeNull()
    expect(errorPageNote(view('Help What does Not found mean?'))).toBeNull()
    expect(errorPageNote(view('404s explained'))).toBeNull()
    expect(errorPageNote(view('Forbidden Planet is a 1956 film.', 'http://app.test/x', 'Forbidden Planet'))).toBeNull()
    expect(errorPageNote(view('404 Pizza Order online', 'http://app.test/x', '404 Pizza'))).toBeNull()
  })
})

describe('pageDetail', () => {
  it('says when a different address shows the very same screen: the app put a notice, limit or wall in place of the page', () => {
    const wall = "You've reached your daily limit. Now's a good time to close the app."
    const before = view(wall, 'http://app.test/direct/inbox/')
    const after = view(wall, 'http://app.test/accounts/edit/')
    expect(pageDetail(before, after, after.url)).toBe(
      'page /accounts/edit/ opened, but it shows the same screen as the page before: the app put this screen in place of the page asked for: "You\'ve reached your daily limit. Now\'s a good time to close the app."',
    )
  })

  it('a different address with different text is just opened', () => {
    const after = view('Edit profile', 'http://app.test/accounts/edit/')
    expect(pageDetail(view('Inbox', 'http://app.test/direct/inbox/'), after, after.url)).toBe('page /accounts/edit/ opened')
  })

  it('a page that stayed and gained a message says what it now shows', () => {
    const before = view('Sign in Help')
    const after = view('Sign in Wrong password Help')
    expect(pageDetail(before, after, after.url)).toBe('page unchanged, now showing: "Wrong password"')
  })

  it('a page still loading gets no fragment: what it shows may still change', () => {
    const after = view('Sign in Wrong password Help')
    expect(pageDetail(view('Sign in Help'), after, after.url, { stillLoading: true })).toBe('page unchanged')
  })

  it('a page that stayed with nothing new is only unchanged', () => {
    expect(pageDetail(view('Sign in'), view('Sign in'), 'http://app.test/login')).toBe('page unchanged')
  })

  describe('a menu or panel that opened on the same page', () => {
    const link = (name: string) => ({ ref: name, role: 'link', name, tag: 'a', inputType: null, href: null, groupId: null, state: {}, contextText: '' })
    const withLinks = (names: string[]): AppView => ({ ...view('Feed'), elements: [link('More'), ...names.map(link)] })
    const before = withLinks([])

    it('names the new entries', () => {
      const after = withLinks(['General', 'Dark mode', 'Help Center', 'TikTok Studio', 'Log out'])
      expect(pageDetail(before, after, after.url)).toBe('page unchanged; a menu or panel opened with: "General", "Dark mode", "Help Center", "TikTok Studio", "Log out"')
    })

    it('names eight and counts the rest', () => {
      const after = withLinks(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'])
      expect(pageDetail(before, after, after.url)).toBe(
        'page unchanged; a menu or panel opened with: "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8" (+2 more)',
      )
    })

    it('is only unchanged with one or two new elements', () => {
      const after = withLinks(['General', 'Help Center'])
      expect(pageDetail(before, after, after.url)).toBe('page unchanged')
    })

    it('is not a menu when the page was replaced at the same address (a sign-in form gave way to home)', () => {
      const signInForm: AppView = { ...view('Sign in'), elements: ['Username', 'Password', 'Sign in'].map(link) }
      const home: AppView = { ...view('Feed'), elements: ['Settings', 'Messages', 'Profile', 'Help centre', 'Post'].map(link) }
      expect(pageDetail(signInForm, home, home.url)).toBe(
        'page unchanged in address; it now shows: "Settings", "Messages", "Profile", "Help centre", "Post"',
      )
    })

    it('a tab that swaps its panel says what the page now shows', () => {
      const tabs = ['Account', 'Privacy', 'Family Pairing'].map((name) => ({ ...link(name), role: 'tab' }))
      const accountPanel: AppView = { ...view('Settings'), elements: [...tabs, ...['Manage account', 'Password', 'Delete account', 'Log out', 'Language'].map(link)] }
      const privacyPanel: AppView = {
        ...view('Settings'),
        elements: [...tabs, ...['Private account', 'Direct messages', 'Comments', 'Mentions', 'Download your data', 'Blocked accounts'].map(link)],
      }
      expect(pageDetail(accountPanel, privacyPanel, privacyPanel.url)).toBe(
        'page unchanged in address; it now shows: "Private account", "Direct messages", "Comments", "Mentions", "Download your data", "Blocked accounts"',
      )
    })

    it('is only unchanged when the same entries came back in another order', () => {
      const names = ['Settings', 'Messages', 'Profile', 'Help centre', 'Post']
      const first: AppView = { ...view('Feed'), elements: names.map(link) }
      const reordered: AppView = { ...view('Feed'), elements: [...names].reverse().map(link) }
      expect(pageDetail(first, reordered, reordered.url)).toBe('page unchanged')
    })

    it('is only unchanged when a swap brings fewer than three new entries', () => {
      const before: AppView = { ...view('Feed'), elements: ['A', 'B', 'C', 'D', 'E'].map(link) }
      const after: AppView = { ...view('Feed'), elements: ['A', 'X', 'Y'].map(link) }
      expect(pageDetail(before, after, after.url)).toBe('page unchanged')
    })

    it('a dialog that covers the page (only its own entries are read) is still a menu or panel', () => {
      const page: AppView = { ...view('Feed'), elements: ['Home', 'Following', 'Profile', 'More', 'Share'].map(link) }
      const inDialog = (name: string) => ({ ...link(name), role: 'menuitem', groupId: 'g1' })
      const covered: AppView = { ...view('Feed'), elements: ['Report', 'Not interested', 'Copy link'].map(inDialog) }
      expect(pageDetail(page, covered, covered.url)).toBe('page unchanged; a menu or panel opened with: "Report", "Not interested", "Copy link"')
    })

    it('lets a message the page now shows win', () => {
      const after = { ...withLinks(['General', 'Dark mode', 'Help Center']), text: 'Feed Wrong password' }
      expect(pageDetail(before, after, after.url)).toBe('page unchanged, now showing: "Wrong password"')
    })
  })

  it('a new page that says it was not found says so', () => {
    const after = view('Not found.', 'http://app.test/nope')
    expect(pageDetail(view('Home', 'http://app.test/home'), after, after.url)).toBe('page /nope opened, but it said "Not found"')
  })

  it('an ordinary new page, or one that could not be read, is only opened', () => {
    expect(pageDetail(view('Home', 'http://app.test/home'), view('Settings', 'http://app.test/settings'), 'http://app.test/settings')).toBe('page /settings opened')
    expect(pageDetail(view('Home', 'http://app.test/home'), null, 'http://app.test/settings')).toBe('page /settings opened')
    expect(pageDetail(null, null, 'http://app.test/home')).toBe('page /home opened')
  })
})
