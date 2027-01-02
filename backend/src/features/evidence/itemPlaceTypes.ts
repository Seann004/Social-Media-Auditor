/** Where a checklist item can be checked, and what must be set up first. Sorted once by the AI and stored with the item. */
export const PLACE_GROUPS = ['public', 'look', 'try', 'word', 'documents', 'code', 'device', 'event'] as const
export type PlaceGroup = (typeof PLACE_GROUPS)[number]

export const NEEDS = ['account', 'child', 'young', 'adult', 'parent', 'second', 'fresh', 'change', 'signup', 'signedout', 'content', 'location', 'delete'] as const
export type Need = (typeof NEEDS)[number]

/** What kind of opinion the item asks for, or none: a fact, seen or not seen. */
export const MEASURES = ['none', 'plain', 'steps', 'visual', 'other'] as const
export type Measure = (typeof MEASURES)[number]

/** The parts of an app and of its public pages, with what each holds. */
export const PLACE_PARTS: Readonly<Record<string, string>> = {
  privacy: 'privacy and safety settings: who can see, contact, tag or comment',
  data: 'data, consent, cookie and ad settings',
  rights: 'deleting the account, downloading data, other data rights',
  signup: 'the sign-up screens',
  time: 'screen time, breaks and notifications',
  parent: 'parental controls',
  location: 'location settings and sharing',
  feed: 'the feed, recommendations and search',
  report: 'reporting and blocking',
  help: 'help and safety information inside the app',
  signedout: 'pages and banners seen signed out',
  post: 'making a post or upload',
  chat: 'messages and groups',
  notice: 'the published privacy notice and privacy pages',
  rules: 'the published terms, community rules and safety policies',
  family: 'published pages for parents',
  helpcentre: 'the published help or safety centre',
  transparency: 'published transparency reports',
  product: 'product pages of a toy or device',
}

/** The parts that are published pages rather than the app itself. */
const PUBLISHED_PARTS: ReadonlySet<string> = new Set(['notice', 'rules', 'family', 'helpcentre', 'transparency', 'product'])

/** Whether using the app would show the item, so that the platform's own pages are only its claim. */
export const showsInApp = ({ group, part }: Pick<ItemPlace, 'group' | 'part'>): boolean => (group === 'look' || group === 'try') && !PUBLISHED_PARTS.has(part ?? '')

export interface ItemPlace {
  group: PlaceGroup
  /** The part of the app or the public page where it shows. */
  part: string | null
  needs: readonly Need[]
  measure: Measure
  why: string
  /** Of the text it was sorted from: an item that was changed since is sorted again. */
  textHash: string
}
