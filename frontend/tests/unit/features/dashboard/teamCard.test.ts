import { describe, expect, it } from 'vitest'
import { TEAM_CARD_LIMIT, teamCardRows } from '../../../../src/features/dashboard/teamCard'

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i + 1}` }))
const ids = (rows: { user: { id: string } }[]) => rows.map((r) => r.user.id)

describe('teamCardRows', () => {
  it('keeps the team order and counts nobody when no one is online', () => {
    const r = teamCardRows(people(3), [], false)
    expect(ids(r.rows)).toEqual(['u1', 'u2', 'u3'])
    expect(r.onlineCount).toBe(0)
  })

  it('puts online people first, each group in its original order', () => {
    const r = teamCardRows(people(4), ['u4', 'u2'], false)
    expect(ids(r.rows)).toEqual(['u2', 'u4', 'u1', 'u3'])
    expect(r.onlineCount).toBe(2)
  })

  it('shows only the first five of seven when folded, with the control', () => {
    const r = teamCardRows(people(7), ['u7'], false)
    expect(TEAM_CARD_LIMIT).toBe(5)
    expect(ids(r.rows)).toEqual(['u7', 'u1', 'u2', 'u3', 'u4'])
    expect(r.hasMore).toBe(true)
  })

  it('shows all seven when opened', () => {
    const r = teamCardRows(people(7), [], true)
    expect(r.rows).toHaveLength(7)
    expect(r.hasMore).toBe(true)
  })

  it('shows exactly five with no control', () => {
    const r = teamCardRows(people(5), [], false)
    expect(r.rows).toHaveLength(5)
    expect(r.hasMore).toBe(false)
  })

  it('shows fewer than five with no control', () => {
    const r = teamCardRows(people(2), [], false)
    expect(r.rows).toHaveLength(2)
    expect(r.hasMore).toBe(false)
  })

  it('does not count online ids that are not in the team', () => {
    const r = teamCardRows(people(2), ['admin', 'u1', 'gone'], false)
    expect(r.onlineCount).toBe(1)
  })

  it('marks each row online or not', () => {
    const r = teamCardRows(people(2), ['u2'], false)
    expect(r.rows.map((x) => [x.user.id, x.online])).toEqual([['u2', true], ['u1', false]])
  })

  it('does not change the team passed in', () => {
    const team = people(3)
    const copy = team.map((u) => ({ ...u }))
    teamCardRows(team, ['u3'], false)
    expect(team).toEqual(copy)
  })
})
