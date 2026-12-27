import { describe, expect, it } from 'vitest'

import { librarySections } from '../../../../src/features/guidelines/librarySections'

const row = (category: string, label: string) => ({ category, label })

describe('librarySections: one-level sections', () => {
  it('keeps a section\'s own number and shows each one-level section as a row, with no titles', () => {
    expect(librarySections(['1. Best interests of the child', '7. Default settings', '12. Profiling'])).toEqual([
      {
        kind: 'rows',
        rows: [
          row('1. Best interests of the child', '1. Best interests of the child'),
          row('7. Default settings', '7. Default settings'),
          row('12. Profiling', '12. Profiling'),
        ],
      },
    ])
  })

  it('adds the position number when a one-level section has none', () => {
    expect(librarySections(['Age', 'Privacy'])).toEqual([
      { kind: 'rows', rows: [row('Age', '1. Age'), row('Privacy', '2. Privacy')] },
    ])
  })

  it('keeps a number that follows a label word', () => {
    expect(librarySections(['Standard 7: Default settings'])).toEqual([
      { kind: 'rows', rows: [row('Standard 7: Default settings', 'Standard 7: Default settings')] },
    ])
  })

  it('keeps a dotted number', () => {
    expect(librarySections(['3.1 Opening an account'])).toEqual([
      { kind: 'rows', rows: [row('3.1 Opening an account', '3.1 Opening an account')] },
    ])
  })

  it('puts one-level sections that follow each other in one block', () => {
    const blocks = librarySections(['Age', '7. Default settings', 'Privacy'])
    expect(blocks).toHaveLength(1)
    expect(blocks[0].rows.map((r) => r.label)).toEqual(['1. Age', '7. Default settings', '3. Privacy'])
  })
})

describe('librarySections: two-level sections, as today', () => {
  it('titles each section and numbers its rows', () => {
    expect(librarySections(['Accounts > Default settings', 'Accounts > Sign-up', 'Messaging > Requests'])).toEqual([
      {
        kind: 'section',
        title: '1. Accounts',
        rows: [row('Accounts > Default settings', '1.1 Default settings'), row('Accounts > Sign-up', '1.2 Sign-up')],
      },
      { kind: 'section', title: '2. Messaging', rows: [row('Messaging > Requests', '2.1 Requests')] },
    ])
  })

  it('joins deeper levels with an arrow', () => {
    expect(librarySections(['Rules > Accounts > Sign-up'])).toEqual([
      { kind: 'section', title: '1. Rules', rows: [row('Rules > Accounts > Sign-up', '1.1 Accounts → Sign-up')] },
    ])
  })

  it('keeps a section that holds both kinds in two levels', () => {
    expect(librarySections(['Privacy', 'Privacy > Settings'])).toEqual([
      { kind: 'section', title: '1. Privacy', rows: [row('Privacy', '1.1 Privacy'), row('Privacy > Settings', '1.2 Settings')] },
    ])
  })
})

describe('librarySections: mixed guidelines and empty input', () => {
  it('carries position numbers on across both kinds', () => {
    expect(librarySections(['Accounts > Default settings', 'Messaging'])).toEqual([
      { kind: 'section', title: '1. Accounts', rows: [row('Accounts > Default settings', '1.1 Default settings')] },
      { kind: 'rows', rows: [row('Messaging', '2. Messaging')] },
    ])
  })

  it('splits one-level rows around a two-level section, keeping the order', () => {
    expect(librarySections(['Age', 'Accounts > Sign-up', 'Privacy'])).toEqual([
      { kind: 'rows', rows: [row('Age', '1. Age')] },
      { kind: 'section', title: '2. Accounts', rows: [row('Accounts > Sign-up', '2.1 Sign-up')] },
      { kind: 'rows', rows: [row('Privacy', '3. Privacy')] },
    ])
  })

  it('gives nothing for no categories', () => {
    expect(librarySections([])).toEqual([])
  })
})
