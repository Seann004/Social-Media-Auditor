/** Where a regulator publishes a guideline. Only a suggestion: an admin opens it and chooses. */
export interface KnownSource {
  /** The official name of the document. */
  title: string
  publisher: string
  url: string
  /** What its link on that page is called, when that differs much from the official name. */
  listedAs?: string
  /** Words that its file name or title is likely to have, to match an uploaded PDF. */
  words: readonly string[]
  /** What to look out for. */
  note: string | null
  /** It is a set of web pages, not a PDF with editions. */
  webPages?: boolean
  /** Its website keeps automated visitors out: see newsWatch.ts. */
  refusesApps?: boolean
}

/** Lists both codes. A new edition can get a new file name, and this page still leads to it. */
const MCMC_CODES = 'https://www.mcmc.gov.my/en/onsa/information-hub/regulatory-legal'

const SOURCES: readonly (KnownSource & { matches: RegExp })[] = [
  {
    matches: /\bedpb\b|deceptive design|dark patterns?/i,
    title: 'Guidelines 03/2022 on deceptive design patterns in social media platform interfaces',
    publisher: 'European Data Protection Board',
    url: 'https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-032022-deceptive-design-patterns-social-media_en',
    words: ['edpb', 'deceptive', 'dark patterns'],
    note: null,
  },
  {
    matches: /\bico\b|age.appropriate design|children'?s code/i,
    title: 'Age appropriate design: a code of practice for online services',
    publisher: "UK Information Commissioner's Office",
    url: 'https://ico.org.uk/media/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services-2-1.pdf',
    words: ['age appropriate design', 'ico', 'childrens code'],
    note: null,
    refusesApps: true,
  },
  {
    matches: /child protection code/i,
    title: 'Online Safety Act 2025: Child Protection Code',
    publisher: 'Malaysian Communications and Multimedia Commission',
    url: MCMC_CODES,
    listedAs: 'Child Protection Code (CPC)',
    words: ['child protection code'],
    note: null,
  },
  {
    matches: /risk mitigation code/i,
    title: 'Online Safety Act 2025: Risk Mitigation Code',
    publisher: 'Malaysian Communications and Multimedia Commission',
    url: MCMC_CODES,
    listedAs: 'Risk Mitigation Code (RMC)',
    words: ['risk mitigation code'],
    note: null,
  },
  {
    matches: /basic online safety expectations|\bbose\b/i,
    title: 'Basic Online Safety Expectations: regulatory guidance',
    publisher: 'Australian eSafety Commissioner',
    url: 'https://www.esafety.gov.au/industry/basic-online-safety-expectations',
    words: ['basic online safety expectations'],
    note: null,
    refusesApps: true,
  },
  {
    // After the entry above: a name with only "eSafety" in it means this one.
    matches: /\besafety\b|safety by design/i,
    title: 'Safety by Design',
    publisher: 'Australian eSafety Commissioner',
    url: 'https://www.esafety.gov.au/industry/safety-by-design',
    words: ['esafety', 'safety by design'],
    note: 'These are web pages, not a PDF. eSafety also publishes other documents, so check that this checklist was made from these pages.',
    webPages: true,
    refusesApps: true,
  },
]

/** The official address of a guideline this app knows, by its name. Null for any other. */
export function knownSourceFor(guidelineName: string): KnownSource | null {
  const name = guidelineName.replace(/_/g, ' ')
  const found = SOURCES.find((s) => s.matches.test(name))
  if (!found) return null
  const { matches: _matches, ...source } = found
  return source
}
