import { describe, it, expect } from 'vitest'
import { estimateIndividual } from '../../src/engine/estimators/individual.js'

// M04 (owner decision 16): itemized expenses above gross show the net loss and
// the NOLCO it creates (3 years, itemizing only; not usable on OSD or 8%);
// a business loss never reduces taxable compensation. An optional "NOLCO from
// prior years" applies to the itemized option only, against business income
// and other non-operating income (audit Nov 30, 2026: Form 1701 item 23 is
// item 18, net income or loss after NOLCO, plus item 22, other non-operating
// income), never compensation. Values from the exact oracle (py/oracle.py).

const opt = (r, key) => r.options.find(o => o.key === key)
const row = (rows, re) => rows.find(x => re.test(x.label))

describe('TI:WS-11 itemized loss, pure self-employed', () => {
  const r = estimateIndividual({ gross: 500000, expenses: 700000, taxYear: 2026 })
  it('shows a ₱200,000 net loss (was silently ₱0)', () => {
    expect(r.netLoss).toBe(200000)
    const rows = r.rowsFor(opt(r, 'itemized'))
    expect(row(rows, /^Net loss/).value).toBe(200000)
    expect(row(rows, /^Net taxable business income/).value).toBe(0)
  })
  it('NOLCO note: next 3 years (2027 to 2029), itemizing only', () => {
    expect(r.nolco.createdAmount).toBe(200000)
    expect(r.nolco.usableFrom).toBe(2027)
    expect(r.nolco.usableTo).toBe(2029)
    expect(r.nolco.note).toBe(
      'Net loss ₱200,000. This net operating loss (NOLCO) can be deducted from business income in the next 3 years ' +
      '(2027 to 2029), but only in years you itemize deductions. It cannot be used while on OSD or the 8% option, and ' +
      'those years still count toward the 3.'
    )
    expect(row(r.rowsFor(opt(r, 'itemized')), /^Net loss/).sub)
      .toBe('Becomes NOLCO: deductible from business income in 2027 to 2029, in years you itemize.')
  })
  it('income tax ₱0, 1701 payable ₱0, percentage tax ₱15,000', () => {
    expect(r.best.key).toBe('itemized')
    expect(r.netPayable).toBe(0)
    expect(r.percentageTax).toBe(15000)
  })
})

describe('TI:WS-14 mixed income with a business loss', () => {
  const r = estimateIndividual({
    gross: 300000, expenses: 500000, mixed: true,
    compensationTaxable: 600000, compensationWithheld: 62500, taxYear: 2026,
  })
  it('the loss does not reduce compensation: income tax ₱62,500 on ₱600,000', () => {
    expect(r.netLoss).toBe(200000)
    expect(opt(r, 'itemized').incomeTax).toBe(62500)
    expect(r.nolco.note).toMatch(/A business loss does not reduce taxable compensation\.$/)
  })
})

describe('NOLCO from prior years (itemized option only)', () => {
  it('₱1,000,000 sales, ₱400,000 expenses, ₱250,000 NOLCO: itemized 15,000 + 30,000 = ₱45,000 becomes best (8% ₱60,000)', () => {
    const before = estimateIndividual({ gross: 1000000, expenses: 400000 })
    expect(before.best.key).toBe('8pct')
    const r = estimateIndividual({ gross: 1000000, expenses: 400000, nolcoPrior: 250000 })
    expect(opt(r, 'itemized').incomeTax).toBe(15000)
    expect(opt(r, 'itemized').total).toBe(45000)
    expect(opt(r, 'osd').total).toBe(92500)   // OSD unchanged
    expect(opt(r, '8pct').total).toBe(60000)  // 8% unchanged
    expect(r.best.key).toBe('itemized')
    expect(r.nolco.applied).toBe(250000)
    expect(r.nolco.left).toBe(0)
    expect(row(r.rows, /^Less: NOLCO from prior years/).value).toBe(-250000)
  })
  it('NOLCO larger than business income: ₱200,000 used, ₱100,000 left', () => {
    const r = estimateIndividual({ gross: 500000, expenses: 300000, nolcoPrior: 300000 })
    expect(r.nolco.applied).toBe(200000)
    expect(r.nolco.left).toBe(100000)
    expect(opt(r, 'itemized').incomeTax).toBe(0)
    expect(row(r.rowsFor(opt(r, 'itemized')), /^Less: NOLCO from prior years/).sub)
      .toBe('₱100,000 of NOLCO is left. Each year\'s loss can be deducted only in the 3 years after the year it was incurred (5 years for a loss of 2020 or 2021), so part of it may expire this year: check the year of each loss.')
  })
  it('never against compensation: mixed, ₱50,000 business income absorbs ₱50,000 of ₱100,000 NOLCO; tax ₱62,500', () => {
    const r = estimateIndividual({ gross: 300000, expenses: 250000, mixed: true, compensationTaxable: 600000, nolcoPrior: 100000 })
    expect(r.nolco.applied).toBe(50000)
    expect(r.nolco.left).toBe(50000)
    expect(opt(r, 'itemized').incomeTax).toBe(62500)
    expect(opt(r, 'itemized').total).toBe(71500)
  })
  it('also against other non-operating income (Form 1701 item 23 = item 18 + item 22): break-even business, ₱400,000 other income, ₱50,000 NOLCO -> taxable ₱350,000', () => {
    // Before Nov 30, 2026 the ₱50,000 was not applied (taxable ₱400,000, tax ₱22,500).
    const r = estimateIndividual({ gross: 1000000, expenses: 1000000, otherIncome: 400000, nolcoPrior: 50000 })
    expect(r.nolco.applied).toBe(50000)
    expect(r.nolco.left).toBe(0)
    expect(r.annualReturnFor(opt(r, 'itemized')).taxable[0].value).toBe(350000)
    expect(opt(r, 'itemized').incomeTax).toBe(15000) // 15% × (350,000 − 250,000)
    const rows = r.rowsFor(opt(r, 'itemized'))
    expect(rows.filter(x => /other non-operating income/.test(x.label))).toHaveLength(1)
    expect(row(rows, /^Net taxable business income \(with other income\)/).value).toBe(350000)
  })
  it('a loss from operations is first set against other non-operating income; only the rest becomes NOLCO', () => {
    // Sales 500,000, expenses 700,000, other income 300,000: (200,000) + 300,000 = 100,000 taxable; no NOLCO.
    const a = estimateIndividual({ gross: 500000, expenses: 700000, otherIncome: 300000, taxYear: 2026 })
    expect(a.netLoss).toBe(0)
    expect(a.nolco.createdAmount).toBe(0)
    expect(a.annualReturnFor(opt(a, 'itemized')).taxable[0].value).toBe(100000)
    expect(opt(a, 'itemized').incomeTax).toBe(0) // was ₱7,500 on ₱300,000, with ₱200,000 shown as NOLCO
    const rows = a.rowsFor(opt(a, 'itemized'))
    expect(row(rows, /^Net loss from operations/).value).toBe(-200000)
    expect(row(rows, /^Net taxable business income \(with other income\)/).value).toBe(100000)
    // Other income smaller than the loss: (200,000) + 50,000 = (150,000), which becomes NOLCO.
    const b = estimateIndividual({ gross: 500000, expenses: 700000, otherIncome: 50000, taxYear: 2026 })
    expect(b.netLoss).toBe(150000)
    expect(b.nolco.createdAmount).toBe(150000)
    expect(opt(b, 'itemized').incomeTax).toBe(0)
    expect(b.nolco.note).toMatch(/^Net loss ₱150,000 \(after other non-operating income\)\./)
  })
  it('NOLCO larger than operations: the rest is set against other income (1,000,000 − 600,000 − 500,000 + 300,000 = 200,000)', () => {
    const r = estimateIndividual({ gross: 1000000, expenses: 600000, otherIncome: 300000, nolcoPrior: 500000 })
    expect(r.nolco.applied).toBe(500000)
    expect(r.nolco.left).toBe(0)
    expect(r.annualReturnFor(opt(r, 'itemized')).taxable[0].value).toBe(200000)
    expect(opt(r, 'itemized').incomeTax).toBe(0)
  })
  it('a mixed-income earner: the loss is set against other income, never against compensation', () => {
    const r = estimateIndividual({ gross: 300000, expenses: 500000, otherIncome: 50000, mixed: true, compensationTaxable: 600000 })
    expect(r.netLoss).toBe(150000)
    expect(opt(r, 'itemized').incomeTax).toBe(62500) // on the ₱600,000 compensation only
  })
  it('the 8% already paid is credited when other income, not sales, takes the total past ₱3M', () => {
    // Sales 2,900,000 + other income 200,000 = 3,100,000: no 8% this year (RR 8-2018).
    const r = estimateIndividual({ gross: 2900000, otherIncome: 200000, eightPercentPaid: 150000 })
    expect(r.lost8ByOtherIncome).toBe(true)
    expect(r.crossing).toBe(null)
    expect(opt(r, '8pct').eligible).toBe(false)
    const ar = r.annualReturnFor(opt(r, 'osd'))
    expect(ar.incomeTaxDue).toBe(387500) // 2,900,000 × 60% + 200,000 = 1,940,000 → 102,500 + 25% × 1,140,000
    expect(ar.credits).toBe(150000)
    expect(ar.netPayable).toBe(237500)
  })
  it('no loss and no NOLCO: no NOLCO note', () => {
    const r = estimateIndividual({ gross: 1000000, expenses: 400000 })
    expect(r.netLoss).toBe(0)
    expect(r.nolco.note).toBe(null)
  })
})
