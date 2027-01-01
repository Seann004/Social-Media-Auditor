import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { MAX_APP_ITEMS, toPickItems } from '../../../../../src/features/evidence/appState'
import type { ChecklistItem, Severity } from '../../../../../src/types'
import { makeItemPlace } from '../../../../../src/features/evidence/testFixtures'
import type { ItemKindView } from '../../../../../src/features/evidence/types'
import AppItemPicker from '../../../../../src/features/evidence/components/AppItemPicker'

const item = (n: number, category = 'Privacy', severity: Severity = 'major'): ChecklistItem => ({
  id: `i${n}`,
  guidelineId: 'g1',
  category,
  text: `Text ${n}`,
  itemName: `Item ${n}`,
  itemCode: `P-${n}`,
  severity,
})

function Picker({ count = 3, limit }: { count?: number; limit?: number }) {
  const all = Array.from({ length: count }, (_, i) => item(i + 1, i < 8 ? 'Privacy' : 'Safety', i === 0 ? 'critical' : 'major'))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  return <AppItemPicker items={toPickItems(all)} picked={picked} onChange={setPicked} limit={limit} />
}

describe('AppItemPicker', () => {
  it('shows the item code and a severity chip beside each item, keeping the checkbox named by the item text', () => {
    render(<Picker />)
    const box = screen.getByRole('checkbox', { name: 'Item 1' })
    const row = box.closest('li')!
    expect(within(row).getByText('P-1')).toBeInTheDocument()
    expect(within(row).getByText('Critical')).toBeInTheDocument()
    expect(within(screen.getByRole('checkbox', { name: 'Item 2' }).closest('li')!).getByText('Major')).toBeInTheDocument()
  })

  it('counts against the real limit and gives no free-plan tip', async () => {
    const user = userEvent.setup()
    render(<Picker />)
    expect(screen.getByText(`0 of ${MAX_APP_ITEMS} picked`)).toBeInTheDocument()
    // An app check needs Claude, so the free plan's tip isn't for it.
    expect(screen.queryByText("About 3 items works best on Groq's free plan")).toBeNull()
    await user.click(screen.getByRole('checkbox', { name: 'Item 1' }))
    await user.click(screen.getByRole('checkbox', { name: 'Item 3' }))
    expect(screen.getByText(`2 of ${MAX_APP_ITEMS} picked`)).toBeInTheDocument()
  })

  it('Select all picks every item, and Clear empties the pick', async () => {
    const user = userEvent.setup()
    render(<Picker />)
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getAllByRole('checkbox').every((b) => (b as HTMLInputElement).checked)).toBe(true)
    expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getAllByRole('checkbox').some((b) => (b as HTMLInputElement).checked)).toBe(false)
    expect(screen.getByText(`0 of ${MAX_APP_ITEMS} picked`)).toBeInTheDocument()
  })

  it('Select all stops at the limit and shows the cap note', async () => {
    const user = userEvent.setup()
    render(<Picker count={12} />)
    await user.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByText('5 of 5 picked')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Item 5' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Item 6' })).toBeDisabled()
    expect(screen.getByText('Up to 5 items per app run.')).toBeInTheDocument()
  })

  it('folds a category away and back, keeping its picks; categories start open', async () => {
    const user = userEvent.setup()
    render(<Picker count={10} />)
    const privacy = screen.getByRole('button', { name: 'Privacy' })
    expect(privacy).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('checkbox', { name: 'Item 2' }))
    await user.click(privacy)
    expect(privacy).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox', { name: 'Item 2' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Privacy' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Item 9' })).toBeInTheDocument()
    expect(screen.getByText('1 of 5 picked')).toBeInTheDocument()
    await user.click(privacy)
    expect(screen.getByRole('checkbox', { name: 'Item 2' })).toBeChecked()
  })

  describe('guideline headings', () => {
    const guidelines = [
      { id: 'g1', name: 'Demo Child Safety Checklist', shortName: 'DEMO', version: '1.0' },
      { id: 'g2', name: 'Online Safety Code', shortName: 'OSC', version: '2.1 (Llama PDF)' },
    ]
    const two: ChecklistItem[] = [
      { ...item(1, 'Privacy'), guidelineId: 'g1' },
      { ...item(2, 'Reporting'), guidelineId: 'g2' },
      { ...item(3, 'Safety'), guidelineId: 'g1' },
    ]

    function WithGuidelines({ all, known }: { all: ChecklistItem[]; known?: typeof guidelines }) {
      const [picked, setPicked] = useState<Set<string>>(new Set())
      return <AppItemPicker items={toPickItems(all)} picked={picked} onChange={setPicked} guidelines={known} />
    }

    it('names each guideline with its short name and version above its categories, in checklist order', () => {
      render(<WithGuidelines all={two} known={guidelines} />)
      const headings = screen.getAllByRole('heading', { level: 4 })
      expect(headings.map((h) => h.textContent)).toEqual(['Demo Child Safety Checklist · DEMO v1.0', 'Online Safety Code · OSC v2.1'])
    })

    it('keeps every category under the guideline it belongs to, even when guidelines interleave', async () => {
      render(<WithGuidelines all={two} known={guidelines} />)
      await userEvent.click(screen.getByRole('button', { name: /Demo Child Safety Checklist/ }))
      const first = screen.getByRole('heading', { name: /Demo Child Safety Checklist/ }).closest('section')!
      expect(within(first).getByRole('button', { name: 'Privacy' })).toBeInTheDocument()
      expect(within(first).getByRole('button', { name: 'Safety' })).toBeInTheDocument()
      expect(within(first).queryByRole('button', { name: 'Reporting' })).toBeNull()
    })

    it('shows a count of items per guideline', () => {
      render(<WithGuidelines all={two} known={guidelines} />)
      const first = screen.getByRole('heading', { name: /Demo Child Safety Checklist/ }).closest('section')!
      expect(within(first).getByText('2 items')).toBeInTheDocument()
    })

    describe('folding a whole guideline', () => {
      const demo = () => screen.getByRole('button', { name: 'Demo Child Safety Checklist · DEMO v1.0' })
      const osc = () => screen.getByRole('button', { name: 'Online Safety Code · OSC v2.1' })

      it('starts open when there is one guideline', async () => {
        render(<WithGuidelines all={[two[0], two[2]]} known={guidelines} />)
        expect(demo()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeInTheDocument()
        await userEvent.click(demo())
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      })

      it('starts folded when there are more, and each opens on its own', async () => {
        render(<WithGuidelines all={two} known={guidelines} />)
        expect(demo()).toHaveAttribute('aria-expanded', 'false')
        expect(osc()).toHaveAttribute('aria-expanded', 'false')
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
        await userEvent.click(osc())
        expect(osc()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getAllByRole('checkbox')).toHaveLength(1)
      })

      it('opens and closes with Enter and Space', async () => {
        const user = userEvent.setup()
        render(<WithGuidelines all={two} known={guidelines} />)
        demo().focus()
        await user.keyboard('{Enter}')
        expect(demo()).toHaveAttribute('aria-expanded', 'true')
        await user.keyboard(' ')
        expect(demo()).toHaveAttribute('aria-expanded', 'false')
      })

      it('says how many are picked inside, and keeps the picks and the folded categories', async () => {
        const user = userEvent.setup()
        render(<WithGuidelines all={two} known={guidelines} />)
        await user.click(demo())
        await user.click(screen.getByRole('checkbox', { name: 'Item 1' }))
        await user.click(screen.getByRole('button', { name: 'Safety' }))
        await user.click(demo())
        const section = demo().closest('section')!
        expect(within(section).getByText('1 picked · 2 items')).toBeInTheDocument()
        expect(within(osc().closest('section')!).getByText('1 item')).toBeInTheDocument()
        await user.click(demo())
        expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'Safety' })).toHaveAttribute('aria-expanded', 'false')
      })

      it('cannot fold a guideline without a known name, and leaves the only named one open', () => {
        render(<WithGuidelines all={two} known={[guidelines[0]]} />)
        expect(screen.getByRole('checkbox', { name: 'Item 2' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /Online Safety Code/ })).not.toBeInTheDocument()
        expect(demo()).toHaveAttribute('aria-expanded', 'true')
      })
    })

    it('shows no heading when the guideline is not known', () => {
      render(<WithGuidelines all={two} known={[]} />)
      expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0)
      expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeInTheDocument()
    })
  })

  describe('evidence kind chips', () => {
    const TEXTS = {
      app: 'Accounts of users under 16 are private by default.',
      neither: 'The privacy policy for younger users is easy to find.',
      code: 'Passwords are stored hashed, never in plain text.',
      both: 'Users must enter their date of birth when they sign up.',
      unknown: 'Teens are kept safe.',
    }
    const all: ChecklistItem[] = Object.values(TEXTS).map((text, n) => ({ ...item(n + 1, 'Privacy by default'), itemName: undefined, text }))
    // The AI's high-confidence kinds, by item id; the fifth item has none.
    const KINDS = new Map<string, ItemKindView>([
      ['i1', { kind: 'app', reason: 'A setting a user can see.' }],
      ['i2', { kind: 'neither', reason: 'A company policy, not a screen.' }],
      ['i3', { kind: 'code', reason: 'Only the server shows it.' }],
      ['i4', { kind: 'both', reason: 'Seen in the app and set in the code.' }],
    ])

    function WithSource({ source, kinds = KINDS }: { source?: 'app' | 'repo'; kinds?: ReadonlyMap<string, ItemKindView> }) {
      const [picked, setPicked] = useState<Set<string>>(new Set())
      return <AppItemPicker items={toPickItems(all)} picked={picked} onChange={setPicked} guidelines={[]} source={source} kinds={kinds} />
    }
    const rowOf = (text: string) => screen.getByRole('checkbox', { name: text }).closest('li')!
    const CHIP = /^(App|Code|App \+ Code|Policy \/ process)$/

    it('shows a chip with the AI kind beside each item that has one, with the reason as a tooltip and for screen readers', () => {
      render(<WithSource />)
      const chips: [string, string][] = [
        [TEXTS.app, 'App'],
        [TEXTS.neither, 'Policy / process'],
        [TEXTS.code, 'Code'],
        [TEXTS.both, 'App + Code'],
      ]
      for (const [text, label] of chips) expect(within(rowOf(text)).getByText(label)).toBeInTheDocument()
      const chip = within(rowOf(TEXTS.neither)).getByText('Policy / process')
      expect(chip).toHaveAttribute('title', 'A company policy, not a screen.')
      expect(chip).toHaveTextContent('Suggested source: Policy / process. A company policy, not a screen.')
      expect(within(chip).getByText('. A company policy, not a screen.')).toHaveClass('sr-only')
      expect(within(rowOf(TEXTS.unknown)).queryByText(CHIP)).toBeNull()
    })

    it('keeps each checkbox named by its item text alone', () => {
      render(<WithSource source="app" />)
      for (const text of Object.values(TEXTS)) {
        const box = screen.getByRole('checkbox', { name: text })
        expect(box).toHaveAccessibleName(text)
        expect(box).toBeEnabled()
      }
    })

    it('on the App source, marks the items that suit another source, and blocks none of them', async () => {
      const user = userEvent.setup()
      render(<WithSource source="app" />)
      expect(within(rowOf(TEXTS.code)).getByText('Better checked with Code')).toBeInTheDocument()
      expect(within(rowOf(TEXTS.neither)).getByText("Usually can't be shown by an app or code")).toBeInTheDocument()
      for (const text of [TEXTS.app, TEXTS.both, TEXTS.unknown]) expect(within(rowOf(text)).queryByText(/Better checked|Usually can't/)).toBeNull()
      await user.click(screen.getByRole('checkbox', { name: TEXTS.code }))
      await user.click(screen.getByRole('checkbox', { name: TEXTS.neither }))
      expect(screen.getByText(`2 of ${MAX_APP_ITEMS} picked`)).toBeInTheDocument()
    })

    it('on the Code repository source, points app items to the App', () => {
      render(<WithSource source="repo" />)
      expect(within(rowOf(TEXTS.app)).getByText('Better checked with the App')).toBeInTheDocument()
      expect(within(rowOf(TEXTS.neither)).getByText("Usually can't be shown by an app or code")).toBeInTheDocument()
      for (const text of [TEXTS.code, TEXTS.both, TEXTS.unknown]) expect(within(rowOf(text)).queryByText(/Better checked|Usually can't/)).toBeNull()
    })

    it('shows no hint without a source', () => {
      render(<WithSource />)
      expect(screen.queryByText(/Better checked|Usually can't/)).toBeNull()
    })

    it('shows no chip and no hint without kinds: while they load, or when they could not be had', () => {
      render(<WithSource source="app" kinds={new Map()} />)
      expect(screen.queryByText(CHIP)).toBeNull()
      expect(screen.queryByText(/Better checked|Usually can't/)).toBeNull()
    })
  })

  describe('select all per category', () => {
    const three = (limit?: number) => {
      const all = [
        { ...item(1, 'Privacy'), guidelineId: 'g1' },
        { ...item(2, 'Privacy'), guidelineId: 'g1' },
        { ...item(3, 'Safety'), guidelineId: 'g1' },
        { ...item(4, 'Safety'), guidelineId: 'g1' },
      ]
      function Wrapper() {
        const [picked, setPicked] = useState<Set<string>>(new Set())
        return <AppItemPicker items={toPickItems(all)} picked={picked} onChange={setPicked} limit={limit} guidelines={[]} />
      }
      return render(<Wrapper />)
    }

    it('picks every item of that category only, and leaves the other category alone', async () => {
      const user = userEvent.setup()
      three()
      await user.click(screen.getByRole('button', { name: 'Select all in Privacy' }))
      expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Item 2' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Item 3' })).not.toBeChecked()
      expect(screen.getByText(`2 of ${MAX_APP_ITEMS} picked`)).toBeInTheDocument()
    })

    it('turns into Clear once the whole category is picked, and clears only that category', async () => {
      const user = userEvent.setup()
      three()
      await user.click(screen.getByRole('button', { name: 'Select all in Privacy' }))
      await user.click(screen.getByRole('button', { name: 'Select all in Safety' }))
      expect(screen.queryByRole('button', { name: 'Select all in Privacy' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Clear Privacy' }))
      expect(screen.getByRole('checkbox', { name: 'Item 1' })).not.toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Item 3' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Item 4' })).toBeChecked()
    })

    it('stops at the limit, in checklist order, and is disabled when nothing more fits', async () => {
      const user = userEvent.setup()
      three(3)
      await user.click(screen.getByRole('button', { name: 'Select all in Privacy' }))
      await user.click(screen.getByRole('button', { name: 'Select all in Safety' }))
      expect(screen.getByRole('checkbox', { name: 'Item 3' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Item 4' })).not.toBeChecked()
      expect(screen.getByText('3 of 3 picked')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Select all in Safety' })).toBeDisabled()
    })

    it('does not fold the category when the button is pressed', async () => {
      const user = userEvent.setup()
      three()
      await user.click(screen.getByRole('button', { name: 'Select all in Privacy' }))
      expect(screen.getByRole('checkbox', { name: 'Item 1' })).toBeVisible()
    })
  })
})

describe('items that cannot be picked', () => {
  const LOCK = "Needs the company's own documents. Answer it by hand."
  const places = new Map([
    ['i1', makeItemPlace({ group: 'documents', lock: LOCK })],
    ['i2', makeItemPlace({ missing: ["an adult's account"] })],
    ['i3', makeItemPlace({ group: 'word' })],
  ])
  function Sorted({ count = 5, known = places }: { count?: number; known?: typeof places }) {
    const [picked, setPicked] = useState<Set<string>>(new Set())
    return <AppItemPicker items={toPickItems(Array.from({ length: count }, (_, i) => item(i + 1)))} picked={picked} onChange={setPicked} places={known} source="app" kinds={new Map([['i1', { kind: 'neither', reason: 'A policy.' }]])} />
  }
  const box = (n: number) => screen.getByRole('checkbox', { name: `Item ${n}` })

  it('stay in their category, disabled, with the reason beside them and read out with them', () => {
    render(<Sorted />)
    expect(box(1)).toBeDisabled()
    expect(box(1)).toHaveAccessibleDescription(LOCK)
    expect(box(2)).toBeDisabled()
    expect(box(2)).toHaveAccessibleDescription("Needs an adult's account")
    // The guess of the older sorting would only say the same again.
    expect(screen.queryByText('Policy / process')).toBeNull()
  })

  it("an item that rests on the platform's word can be picked, and says so; one that is not sorted yet just can", async () => {
    const user = userEvent.setup()
    render(<Sorted />)
    expect(box(3)).toHaveAccessibleDescription("Only the platform's own word can answer this.")
    await user.click(box(3))
    await user.click(box(4))
    expect(screen.getByText('2 of 5 picked')).toBeInTheDocument()
  })

  it('are left out of both kinds of Select all', async () => {
    const user = userEvent.setup()
    render(<Sorted />)
    await user.click(screen.getByRole('button', { name: 'Select all in Privacy' }))
    expect(screen.getByText('3 of 5 picked')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear Privacy' }))
    expect(screen.getByText('0 of 5 picked')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByText('3 of 5 picked')).toBeInTheDocument()
  })

  it('leave nothing to select in a category where all are locked', () => {
    render(<Sorted count={2} />)
    expect(screen.getByRole('button', { name: 'Select all in Privacy' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled()
  })
})
