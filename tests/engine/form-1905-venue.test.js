// M14: where a Form 1905 RDO transfer is filed. Owner decision 15 (Oct 2026)
// was "any RDO", made before RMC 91-2024 could be opened. Read on Nov 30, 2026,
// its answer 13 says: "Taxpayers engaged in business who will request for
// transfer of registration shall file it at the current RDO where the taxpayer
// is registered"; individuals not in business may use ORUS or the new RDO.
// The owner confirmed the correction on Dec 1, 2026. The Forms page and the
// Checklist item say the same and cite RMC 91-2024.
import { describe, it, expect } from 'vitest'
import obligationsData from '../../src/data/rules/obligations.json'
import { FORMS_DATA } from '../../src/data/forms.js'

const VENUE = 'files Form 1905 at its current RDO'
const ob = obligationsData.obligations.find(o => o.id === 'bir-1905-updates')
const form = FORMS_DATA.find(f => f.code === '1905')

describe('M14 Form 1905 venue', () => {
  it('checklist item: a business files at its current RDO, citing RA 11976 and RMC 91-2024', () => {
    expect(ob.notes).toContain(VENUE)
    expect(ob.notes).not.toContain('any RDO')
    expect(ob.legalBasis).toEqual(['NIRC Sec 236, as amended by RA 11976 (EOPT)', 'RMC 91-2024', 'RMC 47-2026 (closure and cancellation of registration)'])
  })
  it('Forms page says the same', () => {
    expect(form.summary).toContain('files the 1905 at its current RDO')
    expect(form.summary).toContain('RMC 91-2024')
    expect(form.summary).not.toContain('any RDO')
  })
})
