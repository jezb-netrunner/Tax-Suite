// Attachments re-check of November 30, 2026 (owner: "the BIR attachments also
// have a deadline, including quarterly"). The rules were read from the BIR's
// own copies of the issuances: RR 9-2001 Sec 14, RR 2-2015, RR 16-2021,
// RR 11-2018, RMC 82-2020, RMC 43-2021, RMC 4-2021, RMC 20-2026, RMC 55-2026,
// RMC 115-2026 and RMC 118-2026.
import { describe, it, expect } from 'vitest'
import attachments from '../../src/data/rules/attachments.json'
import obligationsData from '../../src/data/rules/obligations.json'
import { OBLIGATIONS, HOLIDAY_SET } from '../../src/lib/deadlineData.js'
import { generateDeadlines, isUnconfirmed } from '../../src/engine/deadlines.js'
import { defaultProfile } from '../../src/engine/profile.js'
import { FORMS_DATA } from '../../src/data/forms.js'
import { fromISO, iso } from '../../src/engine/dates.js'

const gen = (p, from, to) => generateDeadlines(OBLIGATIONS, p, { from: fromISO(from), to: fromISO(to), holidays: HOLIDAY_SET, refDate: fromISO(from) })
const of = (list, id) => list.filter(d => d.obligation.id === id)
const dates = (list, id) => of(list, id).map(d => iso(d.date))
const ob = id => obligationsData.obligations.find(o => o.id === id)
const rows = form => attachments.perReturn.value.find(r => r.form === form).items

const freelancer = { ...defaultProfile('individual'), name: 'F', regime: 'graduated_osd' }
const freelancer2307 = { ...freelancer, receives2307: true }
const corp = { ...defaultProfile('corporation'), name: 'C', withholdsEwt: false }
const corp2307 = { ...corp, receives2307: true }
const corpJune2307 = { ...corp2307, fiscalYearEndMonth: 6 }

describe('scanned 2307s of the quarterly income tax return: 15 days after the return', () => {
  it('a freelancer who receives 2307s: 15 days after each 1701Q (May 30, Aug 30, Nov 30), moved past weekends and holidays', () => {
    const list = gen(freelancer2307, '2026-01-01', '2027-12-31')
    expect(dates(list, 'bir-1701q')).toEqual(['2026-05-15', '2026-08-17', '2026-11-16', '2027-05-17', '2027-08-16', '2027-11-15'])
    // 2026: May 30 and Aug 30 are weekend days; Nov 30 is Bonifacio Day.
    expect(dates(list, 'bir-qitr-attachments-individual')).toEqual(['2026-06-01', '2026-09-01', '2026-12-01', '2027-05-31', '2027-08-31', '2027-12-01'])
    expect(of(list, 'bir-qitr-attachments-individual').map(d => d.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q1', 'Q2', 'Q3'])
  })
  it('never earlier than the 1701Q of the same quarter, and at most 18 days after it', () => {
    // The widest gap: Nov 30, 2029 is a Friday holiday, so the date moves to Monday, Dec 3.
    const list = gen(freelancer2307, '2026-01-01', '2030-12-31')
    const q = of(list, 'bir-1701q'), a = of(list, 'bir-qitr-attachments-individual')
    expect(a).toHaveLength(q.length)
    a.forEach((d, i) => {
      const days = Math.round((d.date - q[i].date) / 86400000)
      expect(days, iso(d.date)).toBeGreaterThanOrEqual(13)
      expect(days, iso(d.date)).toBeLessThanOrEqual(18)
    })
  })
  it('a calendar-year corporation that receives 2307s: 75 days after each of the first three quarters', () => {
    const list = gen(corp2307, '2026-01-01', '2026-12-31')
    expect(dates(list, 'bir-1702q')).toEqual(['2026-06-01', '2026-09-01', '2026-12-01'])
    // Mar 31 + 75 = Jun 14 (Sunday); Jun 30 + 75 = Sep 13 (Sunday); Sep 30 + 75 = Dec 14.
    expect(dates(list, 'bir-qitr-attachments-corp')).toEqual(['2026-06-15', '2026-09-14', '2026-12-14'])
  })
  it('a fiscal-year corporation follows its own quarters', () => {
    const list = gen(corpJune2307, '2026-01-01', '2026-12-31')
    expect(of(list, 'bir-qitr-attachments-corp').map(d => [iso(d.date), d.label])).toEqual([
      ['2026-03-16', 'Q2 (Oct–Dec 2025)'], ['2026-06-15', 'Q3 (Jan–Mar 2026)'], ['2026-12-14', 'Q1 (Jul–Sep 2026)'],
    ])
  })
  it('only for taxpayers who receive 2307s', () => {
    expect(dates(gen(freelancer, '2026-01-01', '2027-12-31'), 'bir-qitr-attachments-individual')).toEqual([])
    expect(dates(gen(corp, '2026-01-01', '2027-12-31'), 'bir-qitr-attachments-corp')).toEqual([])
    expect(dates(gen(corp2307, '2026-01-01', '2027-12-31'), 'bir-qitr-attachments-individual')).toEqual([])
  })
  it('shown as unconfirmed: the 15 days are written for eFPS filers only (RR 9-2001 Sec 14)', () => {
    for (const id of ['bir-qitr-attachments-individual', 'bir-qitr-attachments-corp']) {
      expect(ob(id).confidence).toBe('needs_review')
      expect(ob(id).legalBasis[0]).toContain('RR 9-2001 Sec 14')
      expect(ob(id).notes).toContain('confirm with your RDO')
      expect(ob(id).notes).toContain('filing early brings it earlier')
    }
    expect(isUnconfirmed(of(gen(freelancer2307, '2026-11-01', '2026-12-31'), 'bir-qitr-attachments-individual')[0])).toBe(true)
    expect(attachments.quarterlyAttachmentDeadline.confidence).toBe('needs_review')
    expect(attachments.quarterlyAttachmentDeadline.value).toContain('within 15 days from the day the return is e-filed')
  })
  it('the quarterly returns point to it, and no longer call the scans optional', () => {
    expect(ob('bir-1701q').notes).toContain('the scanned 2307s follow within 15 days of filing')
    expect(ob('bir-1702q').notes).toContain('the scanned 2307s follow within 15 days of filing')
    for (const form of ['1701Q', '1702Q']) {
      const text = rows(form).map(r => `${r.doc} ${r.channel} ${r.when}`).join(' ')
      expect(text).not.toContain('optional')
      expect(text).toContain('Scanned Forms 2307 for the credits claimed on this return (required')
      expect(text).toContain('Within 15 days from e-filing')
    }
    expect(rows('2550Q').map(r => r.doc).join(' ')).toContain('Scanned Forms 2307 for the VAT withheld by government buyers')
    expect(rows('2551Q').map(r => r.doc).join(' ')).toContain('Scanned Forms 2307 for the percentage tax withheld')
    expect(ob('bir-2550q').notes).toContain('the SAWT goes with this return')
    expect(ob('bir-2551q').notes).toContain('the SAWT goes with this return')
  })
})

describe('eAFS file names (RMC 82-2020 and RMC 43-2021)', () => {
  const g = attachments.eafsFileGroups
  it('quarterly files carry the month the quarter ends, not the month the year ends', () => {
    expect(g.value.conventions).toContain('Quarterly files: <Q> = the quarter number, <MM> = the calendar month the quarter ends (03, 06 or 09 for a calendar year)')
    expect(g.notes).toContain('First quarter of 2026: EAFS123456789ITR1Q032026 · EAFS123456789OTH1Q032026-01')
  })
  it('the annual return has five files; 2307s, 2306s and 2316s go in the Tax Credits file', () => {
    expect(g.value.annual.map(x => x.name)).toEqual([
      'EAFS<TIN>ITRTY<MM><YYYY>', 'EAFS<TIN>AFSTY<MM><YYYY>', 'EAFS<TIN>RPTTY<MM><YYYY>',
      'EAFS<TIN>TCRTY<MM><YYYY>-01 … -99', 'EAFS<TIN>OTHTY<MM><YYYY>',
    ])
    const [, , , credits, other] = g.value.annual
    expect(credits.contains).toContain('Forms 2307, 2306 and 2316')
    expect(other.contains).not.toMatch(/2307|2316/)
    expect(other.contains).toContain('Form 2304')
    expect(rows('1700')[0].channel).toBe('eAFS (Tax Credits file)')
    expect(rows('1701')[1].channel).toBe('eAFS (Tax Credits file)')
  })
})

describe('other attachment rules re-read on Nov 30, 2026', () => {
  it('the 15 days for annual attachments cite the annual circulars; RMC 44-2021 is the Form 1709 circular', () => {
    const basis = attachments.itrAttachmentDeadline.legalBasis
    expect(basis[0]).toContain('RMC 20-2026 (CY2025: within 15 days from the deadline of filing; for a late return, within 15 days from filing)')
    expect(basis).toContain('RMC 44-2021 (the same 15 days for Form 1709)')
    expect(ob('bir-eafs-itr-attachments-individual').legalBasis.join(' ')).not.toContain('RMC 44-2021')
  })
  it('RMC 55-2026 is cited for the alphalists, due on the same date as their returns', () => {
    expect(attachments.qapAlphalists.legalBasis.join(' ')).toContain('RMC 55-2026')
    expect(ob('bir-qap').legalBasis.join(' ')).toContain('RMC 55-2026')
  })
  it('the fringe benefits return no longer says "no attachments": RR 11-2018 has it accompanied by the QAP (not confirmed in practice)', () => {
    expect(rows('1603Q')[0].doc).toContain('accompanied by the Quarterly Alphalist of Payees')
    expect(rows('1603Q')[0].doc).toContain('ask your RDO')
    expect(FORMS_DATA.find(f => f.code === '1603Q').summary).not.toContain('No attachments ride this return')
  })
  it('RMC 115-2026 and RMC 118-2026 are recorded as read from the BIR copies', () => {
    const notes = basis => obligationsData.overrides.filter(o => o.basis === basis).map(o => o.notes)
    expect(notes('RMC 115-2026')).toHaveLength(2)
    notes('RMC 115-2026').forEach(n => expect(n).toContain('Its title covers the required attachments as well'))
    expect(notes('RMC 118-2026')).toHaveLength(3)
    expect(obligationsData.overrides.some(o => o.coverageConfirmed === false)).toBe(false)
  })
})

describe('withholding agents: sworn declaration with the list of payees (RR 11-2018)', () => {
  const payor = { ...freelancer, withholdsEwt: true }
  it('January 31 of each year, moved to the next working day', () => {
    const list = gen(payor, '2026-01-01', '2028-12-31')
    // Jan 31 is a Saturday in 2026 and a Sunday in 2027.
    expect(dates(list, 'bir-payor-sworn-declaration')).toEqual(['2026-02-02', '2027-02-01', '2028-01-31'])
    expect(of(list, 'bir-payor-sworn-declaration').map(d => d.period)).toEqual(['2026', '2027', '2028'])
  })
  it('only for those who withhold expanded tax', () => {
    expect(dates(gen(freelancer, '2026-01-01', '2027-12-31'), 'bir-payor-sworn-declaration')).toEqual([])
    expect(ob('bir-payor-sworn-declaration').confidence).toBe('verified')
    expect(ob('bir-payor-sworn-declaration').title).toContain('(only if any did)')
  })
})
