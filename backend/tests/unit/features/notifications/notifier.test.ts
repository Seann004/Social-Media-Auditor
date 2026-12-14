import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotifier, type Notifier } from '../../../../src/features/notifications/notifier.js'
import { noticeEmail, type Email } from '../../../../src/features/notifications/email.js'
import { createMemoryNotifications, type MemoryNotifications } from '../../../helpers/memoryNotifications.js'

const person = (n: number, userEmail = `p${n}@company.com`) => ({ userId: `u-${n}`, userName: `Person ${n}`, userEmail })
const notice = { guidelineId: 'g-1', kind: 'new_version' as const, title: 'New version of Code', body: 'Version 2.', link: '/guidelines/g-1/versions', eventKey: 'version:v-2' }

let memory: MemoryNotifications
let sent: Email[]
let now: Date
let notifier: Notifier
let mailDown: boolean

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  memory = createMemoryNotifications([person(1), person(2)])
  sent = []
  mailDown = false
  now = new Date('2026-12-14T08:00:00.000Z')
  notifier = createNotifier({ repo: memory.repo, appUrl: 'https://app.test', now: () => now, mailer: async (email) => { if (mailDown) throw new Error('down'); sent.push(email) } })
})
afterEach(() => vi.restoreAllMocks())

describe('notify', () => {
  it('puts a notice under everyone\'s bell and emails each of them once', async () => {
    await notifier.notify([person(1), person(2), person(1)], notice)
    expect([...memory.rows.values()].map((n) => [n.userId, n.emailStatus, n.readAt])).toEqual([['u-1', 'sent', null], ['u-2', 'sent', null]])
    expect(sent.map((e) => e.to.email)).toEqual(['p1@company.com', 'p2@company.com'])
    expect(sent[0]).toMatchObject({ subject: 'New version of Code', html: expect.stringContaining('https://app.test/guidelines/g-1/versions') })
  })
  it('never tells anyone twice about the same thing', async () => {
    await notifier.notify([person(1)], notice)
    await notifier.notify([person(1), person(2)], notice)
    expect(sent).toHaveLength(2)
    expect(memory.rows.size).toBe(2)
  })
  it('tries a failed email again later, and gives up after three tries', async () => {
    mailDown = true
    await notifier.notify([person(1)], notice)
    expect([...memory.rows.values()][0]).toMatchObject({ emailStatus: 'pending', emailTries: 1 })
    mailDown = false
    await notifier.sendWaiting()
    expect(sent).toHaveLength(1)
    mailDown = true
    await notifier.notify([person(2)], notice)
    for (let i = 0; i < 4; i += 1) await notifier.sendWaiting()
    expect([...memory.rows.values()][1]).toMatchObject({ emailStatus: 'failed', emailTries: 3 })
  })
  it('sends one email when two servers work at the same time', async () => {
    let other: Promise<void> | undefined
    const second = createNotifier({ repo: memory.repo, appUrl: 'https://app.test', now: () => now, mailer: async (email) => void sent.push(email) })
    notifier = createNotifier({
      repo: memory.repo, appUrl: 'https://app.test', now: () => now,
      mailer: async (email) => { other = second.sendWaiting(); await other; sent.push(email) },
    })
    await notifier.notify([person(1)], notice)
    expect(sent).toHaveLength(1)
    expect([...memory.rows.values()][0]).toMatchObject({ emailStatus: 'sent', emailTries: 1 })
  })
  it('takes over an email from a server that stopped halfway', async () => {
    const setStatus = memory.repo.setEmailStatus
    memory.repo.setEmailStatus = async () => { throw new Error('the server stopped') }
    await notifier.notify([person(1)], notice).catch(() => undefined)
    memory.repo.setEmailStatus = setStatus
    sent.length = 0
    await notifier.sendWaiting()
    expect(sent).toEqual([])
    now = new Date('2026-12-14T08:20:00.000Z')
    await notifier.sendWaiting()
    expect(sent).toHaveLength(1)
  })
  it('does not send an email that waited for days', async () => {
    mailDown = true
    await notifier.notify([person(1)], notice)
    mailDown = false
    now = new Date('2026-12-20T08:00:00.000Z')
    await notifier.sendWaiting()
    expect(sent).toEqual([])
  })
  it('keeps the bell when emails are off, or an address can never receive one', async () => {
    notifier = createNotifier({ repo: memory.repo, appUrl: 'https://app.test', now: () => now, mailer: null })
    await notifier.notify([person(1)], notice)
    expect([...memory.rows.values()][0].emailStatus).toBe('off')
    notifier = createNotifier({ repo: memory.repo, appUrl: 'https://app.test', now: () => now, mailer: async (e) => void sent.push(e) })
    await notifier.notify([person(3, 'admin@demo.safetyaudit.test'), person(4, 'a@example.com'), person(5, '')], notice)
    expect(sent).toEqual([])
    expect(memory.rows.size).toBe(4)
  })
})

describe('noticeEmail', () => {
  it('cannot be used to put a page inside the email', () => {
    const email = noticeEmail({ to: { name: 'A <b>', email: 'a@b.com' }, title: 'New <script>x</script>', body: 'One\nTwo & "three"', url: 'https://app.test/x?a=1&b="2"' })
    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('One<br />Two &amp; &quot;three&quot;')
    expect(email.html).not.toContain('b="2"')
    expect(noticeEmail({ to: { name: 'A', email: 'a@b.com' }, title: 'Line\r\nBcc: x', body: '', url: 'https://x.test' }).subject).toBe('Line Bcc: x')
  })
})
