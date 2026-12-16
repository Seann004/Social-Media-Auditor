import { describe, expect, it } from 'vitest'
import { knownSourceFor } from '../../../../src/features/guidelineTracking/knownSources.js'

describe('knownSourceFor', () => {
  it.each([
    ['EDPB_audit_checklist_v3', /edpb\.europa\.eu/],
    ['UK_ICO_checklist', /ico\.org\.uk/],
    ['Age appropriate design_ a code of practice for online services (4)', /ico\.org\.uk/],
    ['1.2 Malaysian Online Safety Act (ONSA)-Child Protection Code', /mcmc\.gov\.my\/en\/onsa\/information-hub\/regulatory-legal$/],
    ['Risk Mitigation Code', /mcmc\.gov\.my\/en\/onsa\/information-hub\/regulatory-legal$/],
    ['Australia_eSafety_checklist_v1', /esafety\.gov\.au\/industry\/safety-by-design$/],
    ['Safety by Design principles', /esafety\.gov\.au\/industry\/safety-by-design$/],
    ['eSafety Basic Online Safety Expectations', /esafety\.gov\.au\/industry\/basic-online-safety-expectations$/],
  ])('knows where %s is published', (name, address) => expect(knownSourceFor(name)?.url).toMatch(address))

  it.each(['Demo Child Safety Checklist', 'Overlap Test A (Code)', 'Medico forms', 'Auto-audit test (Mastodon)'])('does not guess for %s', (name) => expect(knownSourceFor(name)).toBeNull())
})
