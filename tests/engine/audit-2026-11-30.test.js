// Full audit of November 30, 2026 (AUDIT-2026-11-30.md). Every rule here was
// read from the source text on that date; each test names the finding it covers.
import { describe, it, expect } from 'vitest'
import obligationsData from '../../src/data/rules/obligations.json'
import penalties from '../../src/data/rules/penalties.json'
import corporate from '../../src/data/rules/corporate.json'
import incomeTax from '../../src/data/rules/income-tax.json'
import businessTax from '../../src/data/rules/business-tax.json'
import attachments from '../../src/data/rules/attachments.json'
import holidays from '../../src/data/rules/holidays.json'
import { OBLIGATIONS, HOLIDAY_SET } from '../../src/lib/deadlineData.js'
import { generateDeadlines } from '../../src/engine/deadlines.js'
import { estimatePenalty, compromiseFor, compromiseForNoTaxDue, NO_TAX_DUE_RANGE } from '../../src/engine/estimators/penalties.js'
import { estimateCorporation } from '../../src/engine/estimators/corporation.js'
import { defaultProfile } from '../../src/engine/profile.js'
import { fromISO, iso } from '../../src/engine/dates.js'

const gen = (p, from, to) => generateDeadlines(OBLIGATIONS, p, { from: fromISO(from), to: fromISO(to), holidays: HOLIDAY_SET, refDate: fromISO(from) })
const of = (list, id) => list.filter(d => d.obligation.id === id)
const dates = (list, id) => of(list, id).map(d => iso(d.date))
const ob = id => obligationsData.obligations.find(o => o.id === id)
const freelancer = { ...defaultProfile('individual'), name: 'F', regime: 'graduated_osd' }
const employer = { ...freelancer, hasEmployees: true }

describe('P1: compromise penalty, the three rows of RMO 7-2015 Annex A', () => {
  const late = { dueDate: '2026-04-15', paymentDate: '2026-05-15' }
  it('a tax return with tax due: by the tax unpaid (unchanged)', () => {
    expect(compromiseFor(30000)).toBe(10000)
    expect(estimatePenalty({ ...late, taxDue: 30000 })).toMatchObject({ compromise: 10000, compromiseBasis: 'tax-unpaid', compromiseNeedsSales: false })
  })
  it('a return with no tax due: by the gross sales on the return (was a flat ₱1,000)', () => {
    expect([50000, 50000.01, 100000, 500000, 600000, 5000000, 10000000, 25000000, 25000000.01].map(compromiseForNoTaxDue))
      .toEqual([1000, 3000, 3000, 5000, 10000, 10000, 15000, 20000, 25000])
    expect(NO_TAX_DUE_RANGE).toEqual({ min: 1000, max: 25000 })
    const r = estimatePenalty({ ...late, taxDue: 0, grossSales: 600000 })
    expect(r).toMatchObject({ surcharge: 0, interest: 0, compromise: 10000, total: 10000, compromiseBasis: 'gross-sales', compromiseNeedsSales: false })
  })
  it('no tax due and no sales entered: the lowest amount, flagged', () => {
    expect(estimatePenalty({ ...late, taxDue: 0 })).toMatchObject({ compromise: 1000, compromiseBasis: 'gross-sales', compromiseNeedsSales: true })
  })
  it('a withholding tax return: its own row (₱200,000 not remitted: ₱15,000, not ₱20,000)', () => {
    expect([5000, 12000, 20000, 50000, 200000, 1000000, 1000000.01].map(x => compromiseFor(x, 'withholding')))
      .toEqual([1000, 3000, 5000, 10000, 15000, 20000, 25000])
    expect(compromiseFor(200000)).toBe(20000)
    expect(estimatePenalty({ ...late, taxDue: 12000, returnKind: 'withholding' })).toMatchObject({ compromise: 3000, compromiseBasis: 'withholding' })
    expect(estimatePenalty({ ...late, taxDue: 12000 }).compromise).toBe(5000)
  })
  it('micro and small: the full amount stays in the total; the 50% of the BIR return guidelines is shown beside it (owner to decide)', () => {
    // ₱30,000 due Apr 15, 2026, paid May 15: surcharge 3,000; interest 30,000 × 6% × 30/365 = 147.95.
    const r = estimatePenalty({ ...late, taxDue: 30000, microSmall: true })
    expect(r).toMatchObject({ surcharge: 3000, interest: 147.95, compromise: 10000, total: 43147.95, compromiseAtHalf: 5000, totalWithHalfCompromise: 38147.95 })
    expect(estimatePenalty({ ...late, taxDue: 30000 }).compromiseAtHalf).toBe(null) // medium / large
    expect(estimatePenalty({ dueDate: '2023-04-17', paymentDate: '2023-05-17', taxDue: 30000, microSmall: true }).compromiseAtHalf).toBe(null) // before EOPT
    expect(penalties.compromiseMicroSmall.confidence).toBe('needs_review')
    expect(penalties.compromiseMicroSmall.legalBasis.join(' ')).toContain('BIR Form 2550Q guidelines (April 2024)')
  })
  it('interest counts days over 365 also across Feb 29: the RR 21-2018 example, now confirmed', () => {
    // 442 days from Apr 16, 2019 to Jun 30, 2020 at 12% on ₱1,000,000 = ₱145,315.07.
    const r = estimatePenalty({ taxDue: 1000000, dueDate: '2019-04-15', paymentDate: '2020-06-30' })
    expect(r.daysLate).toBe(442)
    expect(r.interest).toBe(145315.07)
    expect(penalties.interestDayCount.confidence).toBe('verified')
  })
})

describe('C1: calendar corrections', () => {
  it('PhilHealth for the self-paying: one date a year, December 31, never moved later (Circular 2026-0011)', () => {
    const list = gen(freelancer, '2026-11-30', '2028-01-31')
    expect(of(list, 'philhealth-self').map(d => [iso(d.date), d.rollOver, d.period])).toEqual([
      ['2026-12-31', 'never_later', '2026'], ['2027-12-31', 'never_later', '2027'],
    ])
    expect(ob('philhealth-self').notes).toContain('without interest until January 31 of the next year')
    expect(ob('philhealth-self').notes).toContain('from January 1, 2027 a valid SPA is required for every payment')
    expect(ob('philhealth-self').confidence).toBe('verified')
  })
  it('Pag-IBIG employers: the 7th (earliest last day of the three windows of HDMF Circular 499-2026), still unconfirmed', () => {
    expect(dates(gen(employer, '2026-12-01', '2027-02-28'), 'pagibig-employer')).toEqual(['2026-12-07', '2027-01-07', '2027-02-08'])
    expect(ob('pagibig-employer').notes).toContain('A to F, the 1st to the 7th; G to N, the 5th to the 11th; O to Z, numbers and special characters, the 9th to the 15th')
    expect(ob('pagibig-employer').confidence).toBe('needs_review')
  })
  it('SSS for the self-employed: a missed month cannot be paid late', () => {
    expect(ob('sss-self').notes).toContain('does not accept retroactive payments from self-employed and voluntary members')
  })
  it('Form 2306: 20 days after each quarter, the earlier of the two dates the BIR gives', () => {
    expect(ob('bir-2306-issue').schedule).toEqual({ kind: 'quarterly_offset', quarters: [1, 2, 3, 4], daysAfterEnd: 20, calendarBasis: true })
    expect(ob('bir-2306-issue').notes).toContain('January 31 of the following year')
  })
  it('SEC: audited FS only above ₱3,000,000 of total assets or liabilities (MC 4-2026), not ₱600,000', () => {
    for (const id of ['sec-afs-calendar', 'sec-afs-fiscal']) {
      expect(ob(id).title).toBe('File annual financial statements with the SEC')
      expect(ob(id).notes).toContain('more than ₱3,000,000 (SEC MC 4-2026')
      expect(ob(id).notes).not.toContain('under ₱600,000')
    }
    expect(JSON.stringify(attachments)).not.toMatch(/below ₱600,000|under ₱600k/)
    expect(attachments.financialStatements.value.corporations).toContain('more than ₱3,000,000 (SEC MC 4-2026')
  })
  it('loose-leaf books are registered in ORUS; no trip to the RDO (RMC 91-2024)', () => {
    expect(ob('bir-looseleaf-books').notes).toContain('After registering in ORUS there is no need to go to the RDO')
    expect(dates(gen({ ...freelancer, booksType: 'looseleaf' }, '2027-01-01', '2027-01-31'), 'bir-looseleaf-books')).toEqual(['2027-01-15'])
  })
  it('the NCR extension of Nov 16-18, 2026 names the offices in the BIR advisory', () => {
    expect(holidays.regionalExtensions.notes).toContain('RDOs 24, 26 to 34, 38 to 45')
    expect(holidays.notes2027.confidence).toBe('verified')
    expect(holidays.shiftRule.legalBasis.join(' ')).not.toContain('RR 26-2002')
  })
  it('the DTI business name law is Act No. 3883, not RA 3883', () => {
    expect(ob('dti-bn-renewal').legalBasis[0]).toBe('Act No. 3883 (Business Name Law), as amended')
  })
})

describe('T1: corporate and VAT rules', () => {
  it('the ₱100M asset test leaves out only the land under the office, plant and equipment (RMC 62-2021)', () => {
    expect(corporate.rcit.notes).toContain('only the land where the office, plant and equipment stand is left out')
    const r = estimateCorporation({ grossSales: 10000000, costOfSales: 6000000, opex: 2000000, totalAssets: 50000000, taxYear: 2026, registrationYear: 2015 })
    expect(JSON.stringify(r.rows)).toContain('leaving out only the land under the office, plant and equipment')
  })
  it('the excess-MCIT credit is confirmed; the OSD cites Sec 34(K) and RR 2-2010', () => {
    expect(corporate.excessMcitCredit.confidence).toBe('verified')
    expect(corporate.osdCorporate.legalBasis.join(' ')).toContain('RR 2-2010')
    expect(incomeTax.osd.legalBasis[0]).toContain('Sec 34(K), formerly Sec 34(L)')
  })
  it('NOLCO: 5 years for 2020 and 2021 losses is confirmed (RR 25-2020, RMC 81-2026)', () => {
    expect(incomeTax.netOperatingLossCarryOver.value).toMatchObject({ carryOverYears: 3, pandemicLossYears: [2020, 2021], pandemicCarryOverYears: 5 })
    expect(incomeTax.netOperatingLossCarryOver.legalBasis.join(' ')).toContain('RMC 81-2026')
  })
  it('VAT registration: Sec 236(F), past twelve months; VAT from the first day of the next month', () => {
    expect(businessTax.vatRegistrationDeadline.legalBasis[0]).toContain('Sec 236(F)(1)(a)')
    expect(businessTax.vatRegistrationDeadline.notes).toContain('gross sales of the past twelve months')
    expect(businessTax.vatThreshold.notes).toContain('first adjustment falls due January 22, 2027')
  })
})
