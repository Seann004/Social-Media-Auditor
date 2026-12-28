import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PageMarks from '../../../../../src/features/guidelineTracking/components/PageMarks'
import type { Mark } from '../../../../../src/features/guidelineTracking/marks'
import type { Caret } from '../../../../../src/features/guidelineTracking/types'

// Fractions that are exact in binary, so the percentages read back exactly.
const caret = (over: Partial<Caret> = {}): Caret => ({ side: 'before', page: 1, x: 0.25, y: 0.5, h: 0.0625, ...over })
const mark = (carets: Caret[]): Mark => ({ changeId: 9, type: 'modified', side: carets[0].side, rects: [], carets })

function show(marks: Mark[], activeId: number | null = null) {
  const [onSelect, onHover] = [vi.fn(), vi.fn()]
  const view = render(<div className="relative"><PageMarks marks={marks} activeId={activeId} onSelect={onSelect} onHover={onHover} /></div>)
  return { spot: () => view.container.querySelector<HTMLElement>('[data-caret="9"]'), container: view.container, onSelect, onHover }
}

describe('gap marks on a page', () => {
  it('draws a gap mark at its spot, as tall as its line', () => {
    const { spot } = show([mark([caret()])])
    expect(spot()?.style.left).toBe('25%')
    expect(spot()?.style.top).toBe('50%')
    expect(spot()?.style.height).toBe('6.25%')
  })

  it('is green in the older version, saying text was added there', () => {
    const { spot } = show([mark([caret()])])
    expect(screen.getByTitle('Text was added here in the newer version')).toBe(spot())
    expect(spot()?.querySelector('i')?.className).toContain('emerald')
  })

  it('is red in the newer version, saying text was removed there', () => {
    const { spot } = show([mark([caret({ side: 'after' })])])
    expect(screen.getByTitle('Text was removed here in the newer version')).toBe(spot())
    expect(spot()?.querySelector('i')?.className).toContain('rose')
  })

  it('picks its change when clicked', () => {
    const { spot, onSelect } = show([mark([caret()])])
    fireEvent.click(spot()!)
    expect(onSelect).toHaveBeenCalledWith(9)
  })

  it('stands out while its change is picked', () => {
    expect(show([mark([caret()])]).spot()).not.toHaveAttribute('data-selected')
    expect(show([mark([caret()])], 9).spot()).toHaveAttribute('data-selected')
  })

  it('gets a bar in the margin beside its line', () => {
    const { container } = show([mark([caret()])])
    expect(container.querySelectorAll('[data-bar="9"]')).toHaveLength(1)
  })
})

describe('pointing at a change', () => {
  const box = (over = {}) => ({ page: 1, x: 0.1, y: 0.25, w: 0.5, h: 0.0625, strong: false, ...over })
  const sentence: Mark = { changeId: 9, type: 'modified', side: 'after', rects: [box(), box({ x: 0.6, w: 0.1, strong: true })], carets: [] }

  it('reports the change from anywhere in its sentence, and that the pointer left', () => {
    const { container, onHover } = show([sentence])
    const area = container.querySelector('[data-sentence]')!
    fireEvent.mouseEnter(area.parentElement!)
    expect(onHover).toHaveBeenLastCalledWith(9)
    fireEvent.mouseLeave(area.parentElement!)
    expect(onHover).toHaveBeenLastCalledWith(null)
  })

  it('reports a gap mark and a margin bar too', () => {
    const { container, spot, onHover } = show([mark([caret()])])
    for (const element of [spot()!, container.querySelector('[data-bar="9"]')!]) {
      onHover.mockClear()
      fireEvent.mouseEnter(element)
      expect(onHover).toHaveBeenCalledWith(9)
    }
  })

  it('outlines the sentence only while its change is active', () => {
    const outline = (active: number | null) => show([sentence], active).container.querySelector('[data-sentence]')!.className
    expect(outline(null)).not.toContain('ring')
    expect(outline(9)).toContain('ring')
  })
})
