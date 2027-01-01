/** What only draws a page: it may be named after anything. */
const DRAWS = new Set(['script', 'stylesheet', 'image', 'font', 'manifest'])
const LOADS = new Set(['GET', 'HEAD', 'OPTIONS'])
const ACTS = 'confirm|send|submit|verif|log-?_?out|sign-?_?out|request|cancel'
const ACTS_ANYWHERE = new RegExp(`(?:${ACTS})`, 'i')
const NAMES_ACTION = new RegExp(`(?:${ACTS}|delet|deactivat|remov|disabl|export|creat)`, 'i')
/** In a path only: a page's own parameters hold words like these all the time ("country_code"). */
const PATH_ACTS = /clos(?:e|ing|ure)|download|start|generat|archiv|otp|code|gdpr|takeout|dsar|eras|terminat|schedul/i
const IN_SETTINGS = /\/[^/]*settings?(?:\/|$)/i

/** Whether a request could do something, rather than load something. Errs on the side of yes: a page that can't be drawn isn't read. */
export function isActingRequest({ method, url, type }: { method: string; url: string; type: string }): boolean {
  if (!LOADS.has(method.toUpperCase())) return true
  if (DRAWS.has(type)) return false
  if (!URL.canParse(url)) return true
  const { pathname, search } = new URL(url)
  const address = `${pathname}${search}`
  // A page of the settings may be named after what it is about ("/settings/delete-account").
  if (type === 'document' && IN_SETTINGS.test(pathname)) return ACTS_ANYWHERE.test(address) || (search !== '' && (NAMES_ACTION.test(address) || PATH_ACTS.test(pathname)))
  return NAMES_ACTION.test(address) || PATH_ACTS.test(pathname)
}
