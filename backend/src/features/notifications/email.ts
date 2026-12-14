export interface Email {
  to: { name: string; email: string }
  subject: string
  html: string
}

/** Sends one email. Rejects when it was not accepted. */
export type Mailer = (email: Email) => Promise<void>

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
const TIMEOUT_MS = 20_000
const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => ENTITIES[c])

/** Names kept for tests and examples: nobody can receive email there, and bounces harm the sender's good name. */
const NOWHERE = /@(?:.+\.)?(?:test|example|invalid|localhost|local)$|@(?:.+\.)?example\.(?:com|org|net)$/i
export const canReceive = (address: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) && !NOWHERE.test(address)

/** The email of a notice, in the style of the app's other emails. */
export function noticeEmail({ to, title, body, url }: { to: Email['to']; title: string; body: string; url: string }): Email {
  return {
    to,
    subject: title.replace(/\s+/g, ' ').trim(),
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; color: #1e293b;">
        <h2 style="color: #1e3a8a; margin-top: 0; margin-bottom: 16px;">${safe(title)}</h2>
        <p>Hello <strong>${safe(to.name)}</strong>,</p>
        <p style="line-height: 1.5;">${safe(body).replace(/\n/g, '<br />')}</p>
        <p style="margin: 24px 0;"><a href="${safe(url)}" style="background-color: #2563eb; color: #ffffff; text-decoration: none; font-weight: bold; padding: 10px 18px; border-radius: 8px;">Open in SafetyAudit</a></p>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">This is an automated notification from SafetyAudit. Please do not reply directly to this email.</p>
      </div>`,
  }
}

/** Sends through Brevo, like the app's other emails. Null when it is not set up, or NOTIFICATION_EMAILS=off. */
export function createBrevoMailer(env: Record<string, string | undefined>): Mailer | null {
  const { BREVO_API_KEY: key, BREVO_SENDER_EMAIL: sender } = env
  if (!key || !sender || env.NOTIFICATION_EMAILS === 'off') return null
  return async ({ to, subject, html }) => {
    const res = await fetch(env.BREVO_API_URL || BREVO_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/json', accept: 'application/json', 'api-key': key },
      body: JSON.stringify({ sender: { name: 'SafetyAudit', email: sender }, to: [to], subject, htmlContent: html }),
    })
    await res.body?.cancel()
    if (!res.ok) throw new Error(`Brevo answered with status ${res.status}`)
  }
}
