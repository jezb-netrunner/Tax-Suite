// Late filing/payment penalty estimator: surcharge + interest + compromise,
// from the original due date and the payment date (Philippine calendar dates).
//
// Due date: a due date on a weekend or holiday moves to the next working day
// (the deadline engine's shiftToBusinessDay and holiday list). Paying on or
// before that day is not late: no surcharge, interest or compromise.
//
// Rates follow the (moved) due date, from the rulebook (penalties.json):
//   micro & small taxpayers, due on or after Jan 22, 2024 (EOPT): 10% surcharge, 6% interest
//   otherwise: 25% surcharge; interest 12% a year, 20% for days before Jan 1, 2018
//   willful neglect / fraud: 50% surcharge (never reduced)
// A micro or small taxpayer's tax that fell due before Jan 22, 2024 keeps the
// due-date rates for the whole period (default, rulebook eoptTransition).
//
// Interest counts each day from the day after the (moved) due date through the
// payment date, at actual days / 365 (default, rulebook interestDayCount).
//
// Compromise (RMO 7-2015 Annex A, Sec 255; audit Nov 30, 2026): three rows.
//   a tax return with tax due:   by the amount of tax unpaid (compromiseTiers)
//   a return with no tax due:    by the gross sales on the return
//                                (compromiseTiersNoTaxDue); until the sales are
//                                entered, the lowest amount, flagged
//   a withholding tax return:    by the tax not remitted (compromiseTiersWithholding)
// The total carries the full schedule amount for every taxpayer size. The law
// (RA 11976 Sec 45(e)) halves the compromise of micro and small taxpayers for
// invoicing violations only, while the BIR's return guidelines for them (Forms
// 2550Q and 1701-MS) apply the 50% to the return's penalties: not settled, so
// the 50% figure is reported beside the total (compromiseAtHalf), not in it.
// The schedule does not cover fraud, so a willful neglect / fraud case gets no
// compromise amount (compromise null, compromiseOnSchedule false); the schedule
// amount is still reported as scheduleCompromise for a willful case that
// involves no fraud.
//
// Rounding: each line (surcharge, each interest period, compromise) is rounded
// half-up to the centavo, computed exactly in whole centavos (BigInt for
// amount × rate × days); the interest line is the sum of its periods and the
// total is the sum of the rounded lines.

import pen from '../../data/rules/penalties.json'
import { toCentavos, fromCentavos, mulRate, mulFrac, rate, sumCentavos } from '../../lib/money.js'
import { iso, addDays, daysBetween, isWeekend, shiftToBusinessDay } from '../dates.js'
import { HOLIDAY_SET } from '../../lib/deadlineData.js'

const SUR = pen.surcharge.value
const INT = pen.interest.value
const DAY_COUNT = pen.interestDayCount.value
const TIERS = pen.compromiseTiers.value
const TIERS_NO_TAX = pen.compromiseTiersNoTaxDue.value
const TIERS_WITHHOLDING = pen.compromiseTiersWithholding.value
const HALF = pen.compromiseMicroSmall.value

// RMO 7-2015 Annex A: each edge belongs to the lower tier ("not over").
// Compared in whole centavos, so ₱5,000.01 is in the ₱5,001-₱10,000 tier.
// kind: 'tax' (the tax-unpaid row) or 'withholding' (the withheld-taxes row).
export function compromiseFor(taxDue, kind = 'tax') {
  const tiers = kind === 'withholding' ? TIERS_WITHHOLDING : TIERS
  const dueC = toCentavos(taxDue)
  const tier = tiers.find(t => t.taxDueUpTo === null || dueC <= toCentavos(t.taxDueUpTo)) || tiers[tiers.length - 1]
  return tier.amount
}

// A return with no tax due: by the gross sales, earnings or receipts on it.
export function compromiseForNoTaxDue(grossSales) {
  const salesC = toCentavos(grossSales || 0)
  const tier = TIERS_NO_TAX.find(t => t.grossSalesUpTo === null || salesC <= toCentavos(t.grossSalesUpTo)) || TIERS_NO_TAX[TIERS_NO_TAX.length - 1]
  return tier.amount
}
export const NO_TAX_DUE_RANGE = { min: TIERS_NO_TAX[0].amount, max: TIERS_NO_TAX[TIERS_NO_TAX.length - 1].amount }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

// 'YYYY-MM-DD' -> local-midnight Date, or null for anything that is not a real
// calendar date (e.g. '2026-02-30').
export function parseISODate(s) {
  const m = ISO_DATE.exec(String(s ?? ''))
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(y, mo - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null
  return dt
}

function requireDate(s, what) {
  const d = parseISODate(s)
  if (!d) throw new RangeError(`Not a valid ${what}: ${s}`)
  return d
}

// Is there a proclaimed holiday list for `year`? The app's holiday calendar
// (makeHolidayCalendar) knows; for a plain Set of ISO dates, a year counts as
// listed when any of its dates is in the set.
function hasProclaimedList(holidays, year) {
  if (typeof holidays.isProclaimed === 'function') return holidays.isProclaimed(year)
  for (const h of holidays) if (String(h).slice(0, 4) === String(year)) return true
  return false
}

/**
 * Move a due date off a weekend or holiday to the next working day.
 * @returns { dueDate, rolledDueDate, moved, reason: 'weekend'|'holiday'|null,
 *            holidayListMissing } — holidayListMissing is true when the app has
 *            no proclaimed holiday list for a year involved, so only weekends
 *            and the holidays fixed by law were skipped.
 */
export function rollDueDate(dueDate, holidays = HOLIDAY_SET) {
  const due = requireDate(dueDate, 'due date')
  const rolled = shiftToBusinessDay(due, holidays)
  const moved = rolled.getTime() !== due.getTime()
  const years = [...new Set([due.getFullYear(), rolled.getFullYear()])]
  const holidayListMissingYears = years.filter(y => !hasProclaimedList(holidays, y))
  return {
    dueDate: iso(due),
    rolledDueDate: iso(rolled),
    moved,
    reason: moved ? (isWeekend(due) ? 'weekend' : 'holiday') : null,
    holidayListMissing: holidayListMissingYears.length > 0,
    holidayListMissingYears,
  }
}

// Interest periods from `first` to `last` (both counted), split where the
// annual rate changes. Reduced (EOPT) rate: one period.
function interestSchedule(first, last, reduced) {
  if (reduced) return [{ from: first, to: last, rate: INT.microSmallAnnualRate }]
  const cut = requireDate(INT.standardFrom, 'rulebook date')
  const out = []
  if (first < cut) out.push({ from: first, to: last < cut ? last : addDays(cut, -1), rate: INT.priorAnnualRate })
  if (last >= cut) out.push({ from: first < cut ? cut : first, to: last, rate: INT.standardAnnualRate })
  return out
}

/**
 * @param {Object} in_ {
 *   taxDue        basic tax due, pesos
 *   dueDate       original due date, 'YYYY-MM-DD' (Philippine calendar date)
 *   paymentDate   date paid (or to be paid), 'YYYY-MM-DD'
 *   microSmall    EOPT micro or small taxpayer
 *   willful       willful neglect to file, or a false or fraudulent return (50% surcharge)
 *   returnKind    'tax' (default) or 'withholding' (1601-C, 0619-E/F, 1601-EQ/FQ)
 *   grossSales    for a return with no tax due: the gross sales, earnings or
 *                 receipts on the return (blank -> the lowest amount, flagged)
 *   holidays      Set of ISO holiday dates (default: the app's holiday list)
 * }
 * Compromise fields: compromiseBasis 'tax-unpaid' | 'withholding' | 'gross-sales';
 * compromiseNeedsSales (no tax due and no sales entered); compromiseAtHalf and
 * totalWithHalfCompromise (micro and small, due on or after Jan 22, 2024, not
 * willful; null otherwise).
 */
export function estimatePenalty(in_) {
  const { taxDue = 0, dueDate, paymentDate, microSmall = false, willful = false, holidays = HOLIDAY_SET, returnKind = 'tax' } = in_
  const roll = rollDueDate(dueDate, holidays)
  const rolled = requireDate(roll.rolledDueDate, 'due date')
  const paid = requireDate(paymentDate, 'payment date')
  const dueC = toCentavos(taxDue)

  const reducedSurcharge = microSmall && !willful && roll.rolledDueDate >= SUR.microSmallFrom
  const reducedInterest = microSmall && roll.rolledDueDate >= INT.microSmallFrom
  const surRate = willful ? SUR.willfulNeglect : reducedSurcharge ? SUR.microSmall : SUR.standard
  const daysLate = Math.max(0, daysBetween(rolled, paid))
  const late = daysLate > 0

  const base = {
    dueDate: roll.dueDate,
    rolledDueDate: roll.rolledDueDate,
    dueDateMoved: roll.moved,
    movedBecause: roll.reason,
    holidayListMissing: roll.holidayListMissing,
    holidayListMissingYears: roll.holidayListMissingYears,
    paymentDate: iso(paid),
    late,
    daysLate,
    reducedRates: reducedSurcharge || reducedInterest,
    willful,
    compromiseOnSchedule: !willful,
    surRate,
    references: [...pen.surcharge.legalBasis, ...pen.interest.legalBasis, ...pen.compromiseTiers.legalBasis],
    compromiseBasis: null,
    compromiseNeedsSales: false,
    compromiseAtHalf: null,
    totalWithHalfCompromise: null,
  }

  if (!late) {
    const total = fromCentavos(dueC)
    return {
      ...base, interestPeriods: [], surcharge: 0, interest: 0, compromise: 0,
      scheduleCompromise: 0, total, totalWithScheduleCompromise: total,
    }
  }

  const surchargeC = mulRate(dueC, surRate)
  const periods = interestSchedule(addDays(rolled, 1), paid, reducedInterest).map(p => {
    const days = daysBetween(p.from, p.to) + 1
    const r = rate(p.rate)
    const interestC = mulFrac(dueC, r.num * BigInt(days), r.den * BigInt(DAY_COUNT.daysInYear))
    return { from: iso(p.from), to: iso(p.to), days, rate: p.rate, interestC }
  })
  const interestC = sumCentavos(periods.map(p => p.interestC))
  const noTaxDue = dueC === 0
  const salesBlank = in_.grossSales === null || in_.grossSales === undefined || in_.grossSales === ''
  const compromiseBasis = noTaxDue ? 'gross-sales' : returnKind === 'withholding' ? 'withholding' : 'tax-unpaid'
  const scheduleC = toCentavos(noTaxDue ? compromiseForNoTaxDue(salesBlank ? 0 : in_.grossSales) : compromiseFor(taxDue, returnKind))
  const compromiseC = willful ? 0 : scheduleC
  const halfApplies = microSmall && !willful && roll.rolledDueDate >= HALF.from
  const halfC = halfApplies ? mulRate(scheduleC, HALF.rate) : null

  return {
    ...base,
    interestPeriods: periods.map(({ interestC: c, ...p }) => ({ ...p, interest: fromCentavos(c) })),
    surcharge: fromCentavos(surchargeC),
    interest: fromCentavos(interestC),
    compromise: willful ? null : fromCentavos(compromiseC),
    scheduleCompromise: fromCentavos(scheduleC),
    compromiseBasis,
    compromiseNeedsSales: noTaxDue && salesBlank,
    compromiseAtHalf: halfC === null ? null : fromCentavos(halfC),
    totalWithHalfCompromise: halfC === null ? null : fromCentavos(sumCentavos(dueC, surchargeC, interestC, halfC)),
    total: fromCentavos(sumCentavos(dueC, surchargeC, interestC, compromiseC)),
    totalWithScheduleCompromise: fromCentavos(sumCentavos(dueC, surchargeC, interestC, scheduleC)),
  }
}
