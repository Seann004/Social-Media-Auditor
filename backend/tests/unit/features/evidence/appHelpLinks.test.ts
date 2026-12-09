import { describe, expect, it } from 'vitest'
import { helpLinksOf, withHelpLinks } from '../../../../src/features/evidence/appHelpLinks.js'
import type { AppElement, AppView } from '../../../../src/features/evidence/appTypes.js'
import { APP_MAX_HELP_LINKS } from '../../../../src/features/evidence/config.js'

const link = (name: string, href: string | null = `https://help.example.test/${encodeURIComponent(name)}`, role = 'link'): AppElement => ({
  ref: name, role, name, tag: role === 'link' ? 'a' : 'button', inputType: null, href, groupId: null, state: {}, contextText: '',
})
const view = (elements: AppElement[]): AppView => ({ url: 'https://app.example.test/home', title: 'Home', text: '', elements, frameUrls: [], hasPasswordField: false })
const names = (v: AppView) => helpLinksOf(v).map((l) => l.name)

describe('helpLinksOf', () => {
  it('notes help, safety and policy links, with their full address', () => {
    const help = ['Help Center', 'Help centre', 'Support', 'Safety Center', 'Privacy Policy', 'Community Guidelines', "Parents' guide", 'Family guide', 'Teen safety']
    expect(names(view(help.map((n) => link(n))))).toEqual(help)
    expect(helpLinksOf(view([link('Help Center', 'https://support.example.test/en#top')]))[0]?.url).toBe('https://support.example.test/en')
  })

  it('leaves out ordinary links, and a setting such as Family Pairing', () => {
    const ordinary = ['Home', 'Messages', 'Profile', 'Settings', 'Log out', 'Careers', 'Get Coins', 'Family Pairing']
    expect(names(view(ordinary.map((n) => link(n))))).toEqual([])
  })

  it('ignores a "Help" with no web address, and a javascript: link', () => {
    expect(names(view([link('Help', null, 'button'), link('Help', 'javascript:void(0)')]))).toEqual([])
  })
})

describe('withHelpLinks', () => {
  it('keeps each address once', () => {
    const seen = helpLinksOf(view([link('Help Center', 'https://support.example.test/')]))
    let known = withHelpLinks([], seen)
    for (let i = 0; i < 5; i++) known = withHelpLinks(known, seen)
    expect(known).toHaveLength(1)
  })

  it('keeps no more than the set number', () => {
    const footer = Array.from({ length: 20 }, (_, i) => link(`Help topic ${i}`, `https://help.example.test/topic-${i}`))
    expect(withHelpLinks([], helpLinksOf(view(footer)))).toHaveLength(APP_MAX_HELP_LINKS)
  })
})
