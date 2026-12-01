import React, { useState, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { estimatePenalty, parseISODate, NO_TAX_DUE_RANGE } from '../engine/estimators/penalties.js'
import { projectYear, projectorKind, MONTHS_MIN, MONTHS_MAX } from '../engine/estimators/projector.js'
import { withholdingCalculator, PAY_PERIODS, PAY_FACTORS, DEFAULT_PAY_FACTOR } from '../engine/estimators/payroll.js'
import businessTax from '../data/rules/business-tax.json'
import incomeTax from '../data/rules/income-tax.json'
import penaltyRules from '../data/rules/penalties.json'
import { NumField, Seg, Switch, SelectField, Disclaimer, ResultStatus } from '../components/ui.jsx'
import { PrintHeader } from '../components/PrintHeader.jsx'
import { money, money2, pct } from '../lib/format.js'
import { iso, fromISO, shiftToBusinessDay } from '../engine/dates.js'
import { REGIONAL_EXTENSIONS } from '../engine/deadlines.js'
import { useManilaToday } from '../lib/useManilaToday.js'
import { HOLIDAY_SET, OBLIGATIONS } from '../lib/deadlineData.js'
import obligationsData from '../data/rules/obligations.json'
import { RT, payFactorText, fixedHolidayExamples } from '../engine/ruleText.js'
import { useApp } from '../state/AppState.jsx'

const VAT_RATE = businessTax.vatRate.value
const EIGHT = incomeTax.eightPercent.value
const SUR = penaltyRules.surcharge.value
const INT = penaltyRules.interest.value
const SMALL_BELOW = penaltyRules.classification.value.small.grossSalesBelow
const DAYS_IN_YEAR = penaltyRules.interestDayCount.value.daysInYear
// Which row of the RMO 7-2015 schedule the compromise amount came from.
const COMPROMISE_BASIS = { 'tax-unpaid': 'by the tax unpaid', withholding: 'by the tax not remitted', 'gross-sales': 'by the gross sales on the return' }
const NO_TAX_SALES_FIRST = penaltyRules.compromiseTiersNoTaxDue.value[0].grossSalesUpTo
const HALF_RATE = penaltyRules.compromiseMicroSmall.value.rate

// Audit Nov 2026 (U8): the deadline extensions the calendar knows
// (obligations.json "overrides"), grouped by the date they moved, so the
// penalty calculator can point out that an entered due date was extended.
// [{ rawDate, newDate, basis, forms: ['1700', '1701', ...] }]
export const KNOWN_EXTENSIONS = (() => {
  const groups = new Map()
  for (const o of obligationsData.overrides || []) {
    if (!o.rawDate) continue
    const key = `${o.rawDate}|${o.newDate}|${o.basis}`
    const ob = OBLIGATIONS.find(x => x.id === o.obligationId)
    // Audit Nov 12, 2026 (D1): people type the date the return was really due,
    // which is the weekend-moved one (Oct 26, 2026 for a 25th on a Sunday).
    const rolledDate = iso(shiftToBusinessDay(fromISO(o.rawDate), HOLIDAY_SET))
    const g = groups.get(key) || { rawDate: o.rawDate, rolledDate, newDate: o.newDate, basis: o.basis, scope: o.scope || null, forms: [] }
    const form = ob && ob.form && ob.form !== '—' ? ob.form : null
    if (form && !g.forms.includes(form)) g.forms.push(form)
    groups.set(key, g)
  }
  return [...groups.values()]
})()

// Dates the penalty calculator accepts (a sanity range for typed dates).
const DATE_MIN = '2000-01-01'
const DATE_MAX = '2099-12-31'

// 'Mon, Jul 27, 2026'
function fmtDay(isoDate) {
  return fromISO(isoDate).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

// 'Jan 22, 2024'
function fmtShort(isoDate) {
  return fromISO(isoDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function wholePesoMillions(n) {
  return '₱' + (n / 1000000).toLocaleString('en-US') + 'M'
}

function dateError(value, emptyMessage) {
  if (!value) return { empty: true, message: emptyMessage }
  if (!parseISODate(value)) return { message: 'Enter a real calendar date.' }
  if (value < DATE_MIN || value > DATE_MAX) return { message: 'Enter a date from 2000 to 2099.' }
  return null
}

function DateField({ label, value, onChange, hint, error }) {
  const id = React.useId()
  const hintId = hint ? id + '-hint' : null
  const errId = id + '-err'
  const describedBy = [hintId, error ? errId : null].filter(Boolean).join(' ') || undefined
  return (
    <div>
      <label className="lbl" htmlFor={id}>{label}</label>
      <div className="input-w" style={error ? { borderColor: 'var(--bad)' } : undefined}>
        <input
          id={id}
          type="date"
          min={DATE_MIN}
          max={DATE_MAX}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={e => onChange(e.target.value)}
        />
      </div>
      {hint && <div id={hintId} style={{ fontSize: '11.5px', color: 'var(--dim)', marginTop: '5px' }}>{hint}</div>}
      <div id={errId} aria-live="polite" style={error ? { fontSize: '12.5px', color: 'var(--bad)', marginTop: '5px', lineHeight: 1.45 } : undefined}>
        {error || ''}
      </div>
    </div>
  )
}

const infoNote = {
  marginTop: '12px', fontSize: '12.5px', lineHeight: 1.5, borderRadius: '9px', padding: '10px 13px',
  background: 'var(--accSoft)', color: 'var(--accInk)',
}

function Row({ label, value, text }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '8px 0' }}>
      <span style={{ fontSize: '13.5px', color: 'var(--mut)' }}>{label}</span>
      {text
        ? <span style={{ fontSize: '13.5px', fontWeight: 600, textAlign: 'right' }}>{value}</span>
        : <span className="mono" style={{ fontSize: '13.5px', fontWeight: 500, whiteSpace: 'nowrap' }}>{value}</span>}
    </div>
  )
}

function PenaltyCard() {
  const today = useManilaToday()
  // U8: no made-up starting figure; a blank box asks for the amount.
  const [taxDue, setTaxDue] = useState(null)
  const [dueDate, setDueDate] = useState('')
  const [paidDate, setPaidDate] = useState(null) // null = today in Manila
  const [microSmall, setMicroSmall] = useState(true)
  const [willful, setWillful] = useState(false)
  // Audit Nov 30, 2026: the compromise schedule has its own row for withholding
  // tax returns and for returns with no tax due (by gross sales).
  const [returnKind, setReturnKind] = useState('tax')
  const [grossSales, setGrossSales] = useState(null)

  const paid = paidDate ?? iso(today)
  const dueErr = dateError(dueDate, 'Enter the original due date of the return or payment.')
  const paidErr = dateError(paid, 'Enter the payment date.')
  const taxBlank = taxDue === null || taxDue === undefined || taxDue === ''
  const ready = !dueErr && !paidErr && !taxBlank

  const pen = useMemo(
    () => (ready ? estimatePenalty({ taxDue, dueDate, paymentDate: paid, microSmall, willful, returnKind, grossSales }) : null),
    [ready, taxDue, dueDate, paid, microSmall, willful, returnKind, grossSales]
  )
  const noTaxDue = !taxBlank && Number(taxDue) === 0

  const reducedFrom = fmtShort(SUR.microSmallFrom)
  const notes = []
  if (pen && pen.dueDateMoved) {
    const holiday = HOLIDAY_SET.get(pen.dueDate)
    const why = pen.movedBecause === 'weekend'
      ? `${fmtShort(pen.dueDate)} is a ${fromISO(pen.dueDate).toLocaleDateString('en-US', { weekday: 'long' })}`
      : `${fmtShort(pen.dueDate)} is a holiday${holiday ? ` (${holiday.name})` : ''}`
    notes.push(<>Due date moved to <b>{fmtDay(pen.rolledDueDate)}</b> (weekend/holiday: {why}). Filing and paying by then is on time.</>)
  }
  for (const ext of KNOWN_EXTENSIONS.filter(e => e.rawDate === dueDate || e.rolledDate === dueDate)) {
    notes.push(
      <>
        Returns due {fmtShort(ext.rolledDate)} ({ext.forms.join(', ')}) were extended to <b>{fmtDay(ext.newDate)}</b> by {ext.basis}.
        {ext.scope && <> {ext.scope}</>}{' '}If this payment is for one of them, the due date is the extended one.{' '}
        <button type="button" className="linkbtn" style={{ color: 'inherit', textDecoration: 'underline', fontWeight: 600 }}
          onClick={() => setDueDate(ext.newDate)}>Use {fmtShort(ext.newDate)}</button>
      </>,
    )
  }
  // Audit Nov 12, 2026 (L1): an extension for one region only.
  for (const x of REGIONAL_EXTENSIONS.filter(e => e.dates.includes(pen ? pen.rolledDueDate : dueDate))) {
    notes.push(
      <>
        {fmtShort(pen ? pen.rolledDueDate : dueDate)} was a special non-working day in {x.region === 'NCR' ? 'Metro Manila' : x.region} only.
        Under a {x.basis}, {x.coverage} may file and pay until <b>{fmtDay(x.newDate)}</b> without penalty.
        If that is your case, the due date is the later one.{' '}
        <button type="button" className="linkbtn" style={{ color: 'inherit', textDecoration: 'underline', fontWeight: 600 }}
          onClick={() => setDueDate(x.newDate)}>Use {fmtShort(x.newDate)}</button>
      </>,
    )
  }
  if (pen && pen.holidayListMissing) {
    const year = pen.holidayListMissingYears.join(' and ')
    notes.push(<>The app does not have the proclaimed holiday list for {year}, so only weekends and the holidays fixed by law (such as {fixedHolidayExamples()}) were skipped. If the due date fell on another holiday, enter the next working day as the original due date.</>)
  }

  return (
    <div className="card pad" style={{ marginBottom: '16px' }}>
      <h2 style={{ fontSize: '16px', fontWeight: 700, letterSpacing: '-.01em' }}>Late-filing penalty estimator</h2>
      <p style={{ fontSize: '13.5px', color: 'var(--mut)', marginTop: '3px', lineHeight: 1.55 }}>
        Surcharge, interest and compromise penalty when a return is filed or paid late. Micro and small
        taxpayers (gross sales under {wholePesoMillions(SMALL_BELOW)}) pay a {pct(SUR.microSmall)} surcharge
        and {pct(INT.microSmallAnnualRate)} interest instead of {pct(SUR.standard)} and {pct(INT.standardAnnualRate)} on
        returns due on or after {reducedFrom}.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: '16px', marginTop: '18px', alignItems: 'start' }}>
        <NumField label="Basic tax due" value={taxDue} onChange={setTaxDue} emptyValue={null} prefix="₱"
          hint="The tax on the return before penalties. Type 0 for a return with no tax due that was filed late." />
        {noTaxDue && (
          <NumField label="Gross sales on the return" value={grossSales} onChange={setGrossSales} emptyValue={null} prefix="₱"
            hint={`A late return with no tax due is penalized by its gross sales, earnings or receipts: ${money2(NO_TAX_DUE_RANGE.min)} to ${money2(NO_TAX_DUE_RANGE.max)} (RMO 7-2015).`} />
        )}
        <DateField label="Original due date" value={dueDate} onChange={setDueDate}
          hint="If the BIR extended this deadline (for example for your area after a calamity), enter the extended date."
          error={dueErr && !dueErr.empty ? dueErr.message : null} />
        <DateField label="Payment date" value={paid} onChange={setPaidDate}
          hint="Today, or the day you plan to pay."
          error={paidErr && !paidErr.empty ? paidErr.message : null} />
        <div>
          <span className="lbl" aria-hidden="true">Taxpayer size</span>
          <div style={{ marginTop: '8px' }}>
            <Seg options={[['eopt', 'Micro / Small'], ['reg', 'Medium / Large']]} value={microSmall ? 'eopt' : 'reg'} onChange={k => setMicroSmall(k === 'eopt')} ariaLabel="Taxpayer size" />
          </div>
        </div>
        <div>
          <span className="lbl" aria-hidden="true">Kind of return</span>
          <div style={{ marginTop: '8px' }}>
            <Seg options={[['tax', 'Tax return'], ['withholding', 'Withholding']]} value={returnKind} onChange={setReturnKind} ariaLabel="Kind of return" />
          </div>
          <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '6px', lineHeight: 1.45 }}>Withholding: 1601-C, 0619-E, 0619-F, 1601-EQ, 1601-FQ. They have their own compromise amounts.</p>
        </div>
      </div>
      <div style={{ marginTop: '14px' }}>
        <Switch
          on={willful}
          onChange={setWillful}
          title={`Willful neglect / false or fraudulent return (${pct(SUR.willfulNeglect)} surcharge)`}
          desc={`NIRC Sec 248(B): for example, not filing on purpose, or understating sales by more than ${RT.substantialUnderdeclaration}. The ${pct(SUR.willfulNeglect)} is not reduced for micro and small taxpayers, and the standard compromise schedule does not cover fraud.`}
        />
      </div>

      <div role="status" aria-live="polite">
        {notes.map((n, i) => <div key={i} style={infoNote}>{n}</div>)}
        {pen && microSmall && pen.late && !pen.reducedRates && (
          <div className="mini-warn">
            The reduced micro and small rates apply only to returns due on or after {reducedFrom}. This one was due
            earlier, so the regular rates apply for the whole period: {willful ? '' : `${pct(SUR.standard)} surcharge and `}
            {pct(INT.standardAnnualRate)} interest a year ({pct(INT.priorAnnualRate)} for days
            before {fmtShort(INT.standardFrom)}).
          </div>
        )}
      </div>

      <div style={{ marginTop: '18px', borderTop: '1px solid var(--line2)', paddingTop: '6px' }}>
        {!pen && (
          <p style={{ fontSize: '13.5px', color: 'var(--mut)', padding: '10px 0' }}>
            {taxBlank ? 'Enter the basic tax due.' : dueErr ? dueErr.message : paidErr.message} The estimate appears here.
          </p>
        )}
        <ResultStatus text={!pen ? '' : pen.late
          ? `Estimate updated. ${pen.daysLate} ${pen.daysLate === 1 ? 'day' : 'days'} late. Estimated total to pay ${money2(pen.total)}.`
          : 'Estimate updated. Not late: no surcharge, interest or compromise.'} />
        {pen && !pen.late && (
          <>
            <div style={{ marginTop: '10px', background: 'var(--goodSoft)', color: 'var(--ink)', borderRadius: '9px', padding: '10px 13px', fontSize: '13.5px', lineHeight: 1.5 }}>
              <b>Not late: no surcharge, interest or compromise.</b> Paid on or before the due date
              {pen.dueDateMoved ? ` (moved to ${fmtShort(pen.rolledDueDate)})` : ''}.
            </div>
            <Row label="Basic tax due" value={money2(taxDue)} />
          </>
        )}
        {pen && pen.late && (
          <>
            <Row label="Basic tax due" value={money2(taxDue)} />
            <Row
              label={pen.willful
                ? `Surcharge (${pct(pen.surRate)}, NIRC Sec 248(B), willful neglect or fraud)`
                : `Surcharge (${pct(pen.surRate)}, NIRC Sec 248${pen.surRate === SUR.microSmall ? ', reduced for micro & small' : ''})`}
              value={money2(pen.surcharge)}
            />
            {pen.interestPeriods.map(p => (
              <Row
                key={p.from}
                label={`Interest · ${p.days} ${p.days === 1 ? 'day' : 'days'} (${fmtShort(p.from)} to ${fmtShort(p.to)}) at ${pct(p.rate)} a year (NIRC Sec 249)`}
                value={money2(p.interest)}
              />
            ))}
            {pen.compromiseOnSchedule
              ? <Row label={`Compromise penalty (RMO 7-2015 schedule, ${COMPROMISE_BASIS[pen.compromiseBasis]})`} value={money2(pen.compromise)} />
              : <Row label="Compromise penalty" value="Not on the standard schedule" text />}
          </>
        )}
        {pen && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '12px 0 2px', borderTop: '1px solid var(--line)', marginTop: '4px' }}>
            <span style={{ fontSize: '14px', fontWeight: 700 }}>
              Estimated total to pay{pen.late && !pen.compromiseOnSchedule ? ' (before any compromise)' : ''}
            </span>
            <span className="mono" style={{ fontSize: '20px', fontWeight: 600, color: 'var(--accInk)' }}>{money2(pen.total)}</span>
          </div>
        )}
        {pen && pen.late && pen.compromiseOnSchedule && pen.compromiseNeedsSales && (
          <div className="mini-warn">
            No tax due: the compromise depends on the gross sales on the return. {money2(pen.compromise)} is the lowest
            amount (sales up to {money2(NO_TAX_SALES_FIRST)}); it goes up to {money2(NO_TAX_DUE_RANGE.max)}. Enter the gross sales above.
          </div>
        )}
        {pen && pen.late && pen.compromiseOnSchedule && pen.compromiseAtHalf !== null && (
          <div style={infoNote}>
            Micro and small taxpayers: the BIR's own return guidelines (Forms 2550Q and 1701-MS) say the compromise is {pct(HALF_RATE)} of
            the schedule, which would be <b>{money2(pen.compromiseAtHalf)}</b>, for a total of <b>{money2(pen.totalWithHalfCompromise)}</b>.
            The law names that reduction only for invoicing violations, so the full amount is kept in the total above. Ask your RDO which it applies.
          </div>
        )}
        {pen && pen.late && !pen.compromiseOnSchedule && (
          <div className="mini-warn">
            The standard compromise schedule (RMO 7-2015) covers only violations that do not involve fraud, so no
            compromise is added here; a fraud case may be referred for prosecution instead. If no fraud is involved
            and the BIR applies the schedule, the compromise would be {money2(pen.scheduleCompromise)}, for a total
            of {money2(pen.totalWithScheduleCompromise)}.
          </div>
        )}
        {pen && pen.late && (
          <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '6px' }}>
            {pen.daysLate} {pen.daysLate === 1 ? 'day' : 'days'} late, counted from the day after {fmtShort(pen.rolledDueDate)} through {fmtShort(pen.paymentDate)}.
          </p>
        )}
        <p className="cite" style={{ marginTop: '10px' }}>
          Compromise penalties are the BIR's standard settlement amounts and are technically negotiable; interest
          accrues until actually paid. Interest counts actual days ÷ {DAYS_IN_YEAR}; the BIR's method for leap years is not yet
          confirmed.
        </p>
      </div>
    </div>
  )
}

const KIND_LABEL = {
  pure: `purely self-employed (${money(EIGHT.allowanceForPureSelfEmployed)} reduction)`,
  mixed: `mixed income (no ${money(EIGHT.allowanceForPureSelfEmployed)} reduction)`,
  vat: 'VAT-registered',
  corporation: 'corporation',
}

function ProjectorCard() {
  const app = useApp()
  const profile = app ? app.active : null
  const profileKind = projectorKind(profile)
  const [askedKind, setAskedKind] = useState(null)
  // Audit Nov 2026 (U11): no made-up figures. Gross starts blank, and "months
  // in" starts at the months of this year already finished (Manila date).
  const today = useManilaToday()
  const [gross, setGross] = useState(null)
  const [months, setMonths] = useState(() => Math.min(MONTHS_MAX, Math.max(MONTHS_MIN, today.getMonth())))
  const kind = profileKind ?? askedKind
  const reduction = money(EIGHT.allowanceForPureSelfEmployed)
  const ceiling = wholePesoMillions(EIGHT.grossCeiling)

  const r = useMemo(
    () => projectYear({ grossSoFar: gross ?? 0, monthsIn: months, kind: kind ?? 'mixed' }),
    [gross, months, kind]
  )
  const hasGross = Number(gross) > 0
  const estimatorLink = <Link to="/estimator" style={{ color: 'var(--accInk)', fontWeight: 600 }}>Open the Estimator</Link>

  let why = null
  if (kind === 'vat') {
    why = <>The {pct(EIGHT.rate)} option isn't available to VAT-registered individuals: you pay graduated income tax plus {pct(VAT_RATE)} VAT. {estimatorLink} for your tax.</>
  } else if (kind === 'corporation') {
    why = <>The {pct(EIGHT.rate)} option is for individuals only. A corporation pays corporate income tax instead. {estimatorLink} for your tax.</>
  } else if (r.overCeiling) {
    why = <>Projected gross sales pass {ceiling}, so the {pct(EIGHT.rate)} option won't be available and VAT registration kicks in. {estimatorLink} with your full-year figure.</>
  }

  return (
    <div className="card pad">
      <h2 style={{ fontSize: '16px', fontWeight: 700, letterSpacing: '-.01em' }}>Year-to-date projector</h2>
      <p style={{ fontSize: '13.5px', color: 'var(--mut)', marginTop: '3px' }}>Where your gross sales and {pct(EIGHT.rate)} tax are heading.</p>
      {profileKind
        ? (
          <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '8px', lineHeight: 1.5 }}>
            Following the active profile <b style={{ color: 'var(--ink)' }}>{profile.name}</b>: {KIND_LABEL[profileKind]}.
          </p>
        )
        : (
          <div style={{ marginTop: '14px' }}>
            <span className="lbl" aria-hidden="true">Purely self-employed or mixed income?</span>
            <div style={{ marginTop: '8px' }}>
              <Seg
                options={[['pure', 'Self-employed only'], ['mixed', 'Mixed income']]}
                value={askedKind}
                onChange={setAskedKind}
                ariaLabel="Purely self-employed or mixed income?"
              />
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--dim)', marginTop: '5px' }}>Mixed income: you also earn a salary from an employer.</div>
          </div>
        )}
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '12px', marginTop: '18px', alignItems: 'start' }}>
        <NumField emptyValue={null} label="Gross so far" value={gross} onChange={setGross} prefix="₱" />
        <NumField label="Months in" value={months} onChange={setMonths} kind="integer" min={MONTHS_MIN} max={MONTHS_MAX}
          hint={`${MONTHS_MIN} to ${MONTHS_MAX}`} />
      </div>
      {!hasGross && (
        <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '12px', lineHeight: 1.5 }}>
          Enter your gross sales or receipts from January to now to see where the year is heading.
        </p>
      )}
      {hasGross && <div style={{ marginTop: '18px', display: 'flex', flexDirection: 'column', gap: '9px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <span style={{ fontSize: '13.5px', color: 'var(--mut)' }}>Projected gross sales / receipts</span>
          <span className="mono" style={{ fontSize: '14px', fontWeight: 600 }}>{money(r.projectedGross)}</span>
        </div>
        {kind && r.eightPercentAvailable && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <span style={{ fontSize: '13.5px', color: 'var(--mut)' }}>
                Estimated {pct(EIGHT.rate)} tax{kind === 'pure' ? ` (after the ${reduction} reduction)` : ''}
              </span>
              <span className="mono" style={{ fontSize: '14px', fontWeight: 600 }}>{money(r.eightPercentTax)}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', borderTop: '1px solid var(--line2)', paddingTop: '9px' }}>
              <span style={{ fontSize: '13.5px', fontWeight: 600 }}>Set aside / month</span>
              <span className="mono" style={{ fontSize: '16px', fontWeight: 600, color: 'var(--accInk)' }}>{money(r.setAsidePerMonth)}</span>
            </div>
          </>
        )}
      </div>}
      {!kind && (
        <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '12px', lineHeight: 1.5 }}>
          Choose "Self-employed only" or "Mixed income" to see the {pct(EIGHT.rate)} tax.
        </p>
      )}
      {kind === 'mixed' && r.eightPercentAvailable && (
        <p style={{ fontSize: '12.5px', color: 'var(--mut)', marginTop: '12px', lineHeight: 1.5 }}>
          With a salary too, there is no {reduction} reduction on the business side (it is already in the tax on your
          salary). Tax on your salary is separate.
        </p>
      )}
      {why && <div className="mini-warn">{why}</div>}
      {hasGross && !why && profileKind && (profileKind === 'pure' || profileKind === 'mixed') && profile.regime && profile.regime !== '8pct' && r.eightPercentAvailable && (
        <div className="mini-warn">
          {profile.name} is on graduated rates this year, so this {pct(EIGHT.rate)} figure is only a comparison: the{' '}
          {pct(EIGHT.rate)} option is chosen at the start of the year (on the first quarterly return) and cannot be
          switched to mid-year. {estimatorLink} for the tax on graduated rates.
        </div>
      )}
    </div>
  )
}

// Ported from v1; the math now runs through the shared engine + data layer.
export default function ToolsPage() {
  const toolsApp = useApp()
  const [whComp, setWhComp] = useState(null)
  const [whGrossMode, setWhGrossMode] = useState('taxable')
  // L08: pay period (and paid days a year for daily pay).
  const [whPeriod, setWhPeriod] = useState('monthly')
  const [whFactor, setWhFactor] = useState(DEFAULT_PAY_FACTOR)

  const wh = useMemo(
    () => withholdingCalculator({ amount: whComp, mode: whGrossMode, payPeriod: whPeriod, payFactor: whFactor }),
    [whComp, whGrossMode, whPeriod, whFactor],
  )
  const whTaxable = wh.perPeriodTaxable
  const whTax = wh.perPeriodWithholding
  const whRate = whTaxable > 0 ? (whTax / whTaxable * 100) : 0
  const payday = { monthly: 'each month', semiMonthly: 'each payday (twice a month)', weekly: 'each week', daily: 'each paid day' }[whPeriod]
  const perWord = { monthly: 'Monthly', semiMonthly: 'Semi-monthly', weekly: 'Weekly', daily: 'Daily' }[whPeriod]

  return (
    <div className="page wrap" style={{ paddingTop: '26px', paddingBottom: '64px' }}>
      <PrintHeader profileName={toolsApp && toolsApp.active ? toolsApp.active.name : ''} periodText="Tools and calculators" />
      <div style={{ marginBottom: '20px' }}>
        <h1 className="pg-h1">Tools &amp; calculators</h1>
        <p className="pg-sub">Quick utilities for the in-between moments: estimate a penalty, figure out withholding, or project where your year is heading.</p>
      </div>

      <PenaltyCard />

      {/* withholding + ytd */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: '16px' }}>
        <div className="card pad">
          <h2 style={{ fontSize: '16px', fontWeight: 700, letterSpacing: '-.01em' }}>Compensation withholding</h2>
          <p style={{ fontSize: '13.5px', color: 'var(--mut)', marginTop: '3px' }}>Tax to withhold per payday (revised tables effective 2023).</p>
          <div style={{ marginTop: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <SelectField label="Pay period" value={whPeriod} onChange={setWhPeriod} options={PAY_PERIODS} hint="Uses the matching BIR withholding table (RR 11-2018)." />
            {whPeriod === 'daily' && (
              <SelectField
                label="Paid days a year"
                value={String(whFactor)}
                onChange={x => setWhFactor(Number(x))}
                options={PAY_FACTORS.map(f => [String(f), payFactorText(f)])}
                hint="Used to spread the month's SSS, PhilHealth and Pag-IBIG shares over the paid days."
              />
            )}
            <NumField label={`${perWord} ${whGrossMode === 'taxable' ? 'taxable' : 'gross'} pay`} value={whComp} onChange={setWhComp} emptyValue={null} prefix="₱" />
            <Seg options={[['taxable', 'I have taxable pay'], ['gross', 'Start from gross']]} value={whGrossMode} onChange={setWhGrossMode} ariaLabel="Input mode" />
          </div>
          {!(Number(whComp) > 0) && (
            <p style={{ fontSize: '13.5px', color: 'var(--mut)', marginTop: '18px' }}>Enter the pay for one payday. The tax to withhold appears here.</p>
          )}
          <ResultStatus text={Number(whComp) > 0 ? `Tax to withhold ${payday}: ${money2(whTax)}.` : ''} />
          {Number(whComp) > 0 && <div style={{ marginTop: '18px', background: 'var(--accSoft)', borderRadius: '11px', padding: '16px' }}>
            {whGrossMode === 'gross' && (
              <div style={{ fontSize: '12.5px', color: 'var(--accInk)', marginBottom: '7px' }}>
                Taxable after SSS/PhilHealth/Pag-IBIG employee shares{whPeriod !== 'monthly' && <> ({money2(wh.deductionsPerPeriod)} {payday}, the month's shares spread evenly)</>}: <b className="mono">{money2(whTaxable)}</b>
              </div>
            )}
            <div style={{ fontSize: '12px', color: 'var(--accInk)', fontWeight: 600 }}>Tax to withhold {payday}</div>
            <div className="mono" style={{ fontSize: '24px', fontWeight: 600, color: 'var(--accInk)', marginTop: '5px' }}>{money2(whTax)}</div>
            <div style={{ fontSize: '12.5px', color: 'var(--accInk)', marginTop: '3px' }}>Effective rate {whRate.toFixed(1)}% of taxable pay</div>
          </div>}
        </div>
        <ProjectorCard />
      </div>

      <Disclaimer />
    </div>
  )
}
