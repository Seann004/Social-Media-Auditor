import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createBrevoMailer } from '../../../../src/features/notifications/email.js'

let server: http.Server
let url: string
let status: number
let seen: { key: unknown; body: any }[]
beforeEach(async () => {
  status = 201
  seen = []
  server = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d) => parts.push(d)).on('end', () => {
      seen.push({ key: req.headers['api-key'], body: JSON.parse(Buffer.concat(parts).toString()) })
      res.writeHead(status, { 'content-type': 'application/json' }).end('{"message":"key abc is wrong"}')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v3/smtp/email`
})
afterEach(() => new Promise((r) => server.close(r)))
const email = { to: { name: 'Ann', email: 'ann@company.com' }, subject: 'Hello', html: '<p>Hi</p>' }

it('sends an email the way Brevo expects it', async () => {
  await createBrevoMailer({ BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'app@company.com', BREVO_API_URL: url })!(email)
  expect(seen).toEqual([{ key: 'k', body: { sender: { name: 'SafetyAudit', email: 'app@company.com' }, to: [{ name: 'Ann', email: 'ann@company.com' }], subject: 'Hello', htmlContent: '<p>Hi</p>' } }])
})
it('fails when Brevo refuses, with the status only', async () => {
  status = 401
  await expect(createBrevoMailer({ BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'a@company.com', BREVO_API_URL: url })!(email)).rejects.toThrow(/^Brevo answered with status 401$/)
})
it('is off without a key, or when switched off', () => {
  expect(createBrevoMailer({ BREVO_SENDER_EMAIL: 'a@company.com' })).toBeNull()
  expect(createBrevoMailer({ BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'a@company.com', NOTIFICATION_EMAILS: 'off' })).toBeNull()
})
