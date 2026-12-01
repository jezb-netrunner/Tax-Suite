import { describe, it, expect } from 'vitest'
import { estimateEmployee } from '../../src/engine/estimators/employee.js'
import { estimatePayroll } from '../../src/engine/estimators/payroll.js'
import { compensationForMixed } from '../../src/engine/estimators/individual.js'
import wcomp from '../../src/data/rules/withholding-compensation.json'

// C04 (owner decision 9): a statutory minimum wage earner (MWE) enters the
// statutory daily rate and the paid days a year (365 / 313 / 261). The minimum
// wage (daily rate × days ÷ 12 a month) plus holiday, overtime, night-shift
// differential and hazard pay are exempt (NIRC Sec 24(A)(2), RA 9504;
// RR 11-2018; Soriano v. Secretary of Finance). Other pay stays taxable, and
// 13th-month pay and other benefits above ₱90,000.
//
// Owner decision of Dec 1, 2026 (audit of Nov 30, 2026, point 7): the employee's
// SSS, PhilHealth and Pag-IBIG shares reduce the taxable other pay, as on BIR
// Forms 1601-C and 2316 (taxable compensation = total compensation less the
// statutory minimum wage and less the mandatory contributions). Before, they
// were treated as paid out of the tax-free minimum wage.

const row = (rows, re) => rows.find(x => re.test(x.label))

describe('WH:WS-08 NCR minimum wage earner, ₱755 × 365 days (monthly-paid)', () => {
  // The ₱22,965 basic typed before the switch was turned on is ignored while it is on.
  const r = estimateEmployee({ monthlyBasic: 22965, mwe: true, mweDailyRate: 755, payFactor: 365 })
  it('statutory minimum wage = 755 × 365 ÷ 12 = ₱22,964.58 a month, all exempt', () => {
    expect(r.minimumWage).toBe(22964.58)
    expect(r.exemptPay).toBe(22964.58)
  })
  it('withholding ₱0.00 a month and ₱0.00 a year (not ₱31.18 / ₱373.57)', () => {
    expect(r.monthlyTaxable).toBe(0)
    expect(r.monthlyWithholding).toBe(0)
    expect(r.annualTaxable).toBe(0)
    expect(r.annualTax).toBe(0)
  })
  it('the payslip says the minimum wage is tax-free', () => {
    const w = row(r.rows, /^Statutory minimum wage/)
    expect(w.value).toBe(22964.58)
    expect(w.label).toMatch(/755 × 365 days ÷ 12/)
    expect(w.label).toMatch(/tax-free/)
  })
  it('Payroll tab: ₱0.00 to remit on the 1601-C', () => {
    const p = estimatePayroll({ monthlyBasic: 22965, mwe: true, mweDailyRate: 755, payFactor: 365 })
    expect(p.monthlyWithholding).toBe(0)
    expect(row(p.rows, /1601-C/).value).toBe(0)
  })
})

describe('WH:WS-09 ₱695 × 313 days (six-day week) with ₱6,000 a month in commissions', () => {
  const r = estimateEmployee({ mwe: true, mweDailyRate: 695, payFactor: 313, monthlyAllowances: 6000 })
  it('minimum wage 695 × 313 ÷ 12 = ₱18,127.92 is exempt; the ₱6,000 less the ₱1,853.20 of shares is taxable', () => {
    expect(r.minimumWage).toBe(18127.92)
    expect(r.exemptPay).toBe(18127.92)
    // Shares: SSS 1,200 (MSC 24,000) + PhilHealth 453.20 + Pag-IBIG 200 = 1,853.20.
    expect(r.monthlyTaxable).toBe(4146.8)
  })
  it('withholding ₱0.00 (not ₱261.27); annual taxable ₱49,761.60, tax ₱0.00 (not ₱3,134.64)', () => {
    expect(r.monthlyWithholding).toBe(0)
    expect(r.annualTaxable).toBe(49761.6)
    expect(r.annualTax).toBe(0)
  })
  it('Payroll tab: ₱0.00 to remit (not ₱261.27)', () => {
    const p = estimatePayroll({ mwe: true, mweDailyRate: 695, payFactor: 313, monthlyAllowances: 6000 })
    expect(p.monthlyTaxable).toBe(4146.8)
    expect(p.monthlyWithholding).toBe(0)
    expect(row(p.rows, /^Less: tax-free pay of a minimum wage earner/).value).toBe(-18127.92)
  })
})

describe('WH:WS-22 ₱695 × 365 days (monthly-paid) with ₱3,000 a month in commissions', () => {
  const r = estimateEmployee({ mwe: true, mweDailyRate: 695, payFactor: 365, monthlyAllowances: 3000 })
  it('minimum wage ₱21,139.58 exempt; ₱3,000 less ₱1,928.49 of shares taxable; ₱0.00 a month and a year (not ₱229.28 / ₱2,750.70)', () => {
    expect(r.minimumWage).toBe(21139.58)
    // Shares: SSS 1,200 (MSC 24,000) + PhilHealth 528.49 + Pag-IBIG 200 = 1,928.49.
    expect(r.deductions.total).toBe(1928.49)
    expect(r.monthlyTaxable).toBe(1071.51)
    expect(r.monthlyWithholding).toBe(0)
    expect(r.annualTaxable).toBe(12858.12)
    expect(r.annualTax).toBe(0)
  })
})

describe('MWE: holiday, overtime, night-differential and hazard pay are exempt; other pay is taxed', () => {
  // ₱755 × 365 ÷ 12 = 22,964.58 exempt + ₱4,000 OT/holiday pay exempt; ₱30,000 commissions taxable,
  // less the shares: SSS 1,750 (MSC 35,000) + PhilHealth 574.12 + Pag-IBIG 200 = 2,524.12.
  //   Monthly taxable: 30,000 − 2,524.12 = 27,475.88 -> (27,475.88 − 20,833) × 15% = 996.43
  //   Annual: 27,475.88 × 12 = 329,710.56 + (100,000 − 90,000) bonus = 339,710.56 -> (339,710.56 − 250,000) × 15% = 13,456.58
  //   Withheld 12 × 996.43 = 11,957.16 -> December extra 1,499.42
  const r = estimateEmployee({
    mwe: true, mweDailyRate: 755, payFactor: 365, mweExtraPay: 4000, monthlyAllowances: 30000, bonusesAnnual: 100000,
  })
  it('exempt pay = minimum wage + extra pay', () => {
    expect(r.exemptPay).toBe(26964.58)
    expect(row(r.rows, /^Holiday, overtime/).value).toBe(4000)
  })
  it('only the commissions (less the shares) and the bonus above ₱90,000 are taxed', () => {
    expect(r.deductions.total).toBe(2524.12)
    expect(r.monthlyTaxable).toBe(27475.88)
    expect(r.monthlyWithholding).toBe(996.43)
    expect(r.annualTaxable).toBe(339710.56)
    expect(r.annualTax).toBe(13456.58)
    expect(r.yearEndDifference).toBe(1499.42)
  })
  it('a minimum wage earner with no other pay: the shares do not make the taxable pay negative', () => {
    const none = estimateEmployee({ mwe: true, mweDailyRate: 755, payFactor: 365, mweExtraPay: 4000 })
    expect(none.monthlyTaxable).toBe(0)
    expect(none.monthlyWithholding).toBe(0)
  })
  it('extra pay is ignored when the switch is off (not a minimum wage earner)', () => {
    const off = estimateEmployee({ monthlyBasic: 25000, mweExtraPay: 4000 })
    expect(off.exemptPay).toBe(0)
    expect(off.monthlyTaxable).toBe(22925)
  })
})

describe('mixed-income profiles do not apply a saved minimum-wage switch', () => {
  it('compensationForMixed taxes the ₱25,000 basic even if mwe was saved on', () => {
    const c = compensationForMixed({}, { monthlyBasic: 25000, mwe: true, mweDailyRate: 755, payFactor: 365 })
    // WH:WS-05: monthly taxable 22,925 × 12 = 275,100; tax 3,765
    expect(c.taxable).toBe(275100)
    expect(c.withheld).toBe(3765)
  })
})

describe('paid days a year: only 365, 313 and 261 are accepted', () => {
  it('261 days (five-day week): ₱755 × 261 ÷ 12 = ₱16,421.25', () => {
    expect(estimateEmployee({ mwe: true, mweDailyRate: 755, payFactor: 261 }).minimumWage).toBe(16421.25)
  })
  it('any other number throws', () => {
    expect(() => estimateEmployee({ mwe: true, mweDailyRate: 755, payFactor: 300 })).toThrow(RangeError)
  })
})

describe('rulebook: mweExempt is wired and cites RR 11-2018 and Soriano', () => {
  const rule = wcomp.mweExempt
  it('pay factors come from the rule', () => {
    expect(rule.value.payFactors).toEqual([365, 313, 261])
  })
  it('legal basis: RR 11-2018 and Soriano (G.R. No. 184450), not RR 10-2008', () => {
    const basis = rule.legalBasis.join(' | ')
    expect(basis).toMatch(/RR 11-2018/)
    expect(basis).toMatch(/Soriano v\. Secretary of Finance, G\.R\. No\. 184450, Jan(uary)? 24, 2017/)
    expect(basis).not.toMatch(/RR 10-2008/)
  })
  it('the employee estimator lists the MWE rule in its legal basis when the switch is on', () => {
    const r = estimateEmployee({ mwe: true, mweDailyRate: 755, payFactor: 365 })
    expect(r.references.join(' | ')).toMatch(/Soriano/)
  })
})
