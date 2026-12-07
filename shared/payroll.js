// Payroll computation.
// Philippine statutory contributions use the 2025 schedules:
//   SSS 15% of Monthly Salary Credit (employee 5%, employer 10% + EC), MSC 5,000 – 35,000
//   PhilHealth 5% of basic (split 50/50), floor 10,000, ceiling 100,000
//   Pag-IBIG 2% employee / 2% employer, max fund salary 10,000
//   Withholding tax: TRAIN law table effective 2023 onwards
// All of these can be turned off in Settings for businesses outside the Philippines.

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export const PERIOD_SHARE = { weekly: 12 / 52, 'bi-weekly': 12 / 26, 'semi-monthly': 0.5, monthly: 1 };

export function sss(monthly) {
  const msc = Math.min(35000, Math.max(5000, Math.round(monthly / 500) * 500));
  return { ee: msc * 0.05, er: msc * 0.10 + (msc < 15000 ? 10 : 30), msc };
}

export function philhealth(monthly) {
  const base = Math.min(100000, Math.max(10000, monthly));
  const premium = base * 0.05;
  return { ee: premium / 2, er: premium / 2 };
}

export function pagibig(monthly) {
  const base = Math.min(10000, monthly);
  return { ee: base * (monthly <= 1500 ? 0.01 : 0.02), er: base * 0.02 };
}

/** Monthly withholding tax (TRAIN, 2023 onwards). */
export function withholdingTax(monthlyTaxable) {
  const t = monthlyTaxable;
  if (t <= 20833) return 0;
  if (t <= 33332) return (t - 20833) * 0.15;
  if (t <= 66666) return 1875 + (t - 33333) * 0.20;
  if (t <= 166666) return 8541.80 + (t - 66667) * 0.25;
  if (t <= 666666) return 33541.80 + (t - 166667) * 0.30;
  return 183541.80 + (t - 666667) * 0.35;
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
};

export function localDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseLocalDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Schedule info for an employee. */
export function scheduleOf(emp, settings) {
  let span = toMin(emp.schedule_end) - toMin(emp.schedule_start);
  if (span <= 0) span += 24 * 60; // overnight schedule
  const breakMin = span > 300 ? Number(settings.break_minutes || 0) : 0;
  const workDays = String(emp.work_days || '').split(',').filter(Boolean).map(Number);
  return { startMin: toMin(emp.schedule_start), schedMin: Math.max(60, span - breakMin), breakMin, workDays };
}

/** Analyse one attendance record against the employee's schedule. */
export function analyseRecord(rec, emp, settings) {
  const { startMin, schedMin, breakMin } = scheduleOf(emp, settings);
  const inAt = new Date(rec.clock_in);
  const schedStart = new Date(inAt);
  schedStart.setHours(Math.floor(startMin / 60), startMin % 60, 0, 0);
  // A clock-in many hours before the scheduled start belongs to an earlier shift start (overnight); ignore that edge.
  const lateRaw = (inAt - schedStart) / 60000;
  const grace = Number(settings.grace_minutes || 0);
  const lateMin = lateRaw > grace ? Math.round(lateRaw) : 0;
  let effIn = inAt;
  if (!settings.count_early_in && inAt < schedStart) effIn = schedStart;
  if (lateRaw > 0 && lateRaw <= grace) effIn = schedStart;
  const result = { date: localDateKey(inAt), lateMin, workedMin: 0, regularMin: 0, otMin: 0, open: !rec.clock_out };
  if (!rec.clock_out) return result;
  let worked = (new Date(rec.clock_out) - effIn) / 60000;
  if (worked > 300) worked -= breakMin;
  worked = Math.max(0, worked);
  let ot = Math.max(0, worked - schedMin);
  if (ot < Number(settings.ot_min_minutes || 0)) ot = 0;
  result.workedMin = Math.round(worked);
  result.regularMin = Math.round(Math.min(worked, schedMin));
  result.otMin = Math.round(ot);
  return result;
}

/**
 * Compute pay for one employee over a period.
 * @param emp employee row
 * @param records attendance rows within the period
 * @param period { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD', frequency }
 * @param settings store settings
 * @param adj { other_earnings, other_deductions }
 */
export function computePay(emp, records, period, settings, adj = {}) {
  const sched = scheduleOf(emp, settings);
  const share = PERIOD_SHARE[period.frequency] ?? 0.5;
  const workDaysPerWeek = sched.workDays.length || 6;
  const daysPerYear = workDaysPerWeek * 52;
  const schedHours = sched.schedMin / 60;

  const rate = Number(emp.rate || 0);
  let hourlyRate, dailyRate;
  if (emp.pay_type === 'hourly') { hourlyRate = rate; dailyRate = rate * schedHours; }
  else if (emp.pay_type === 'daily') { dailyRate = rate; hourlyRate = rate / schedHours; }
  else { dailyRate = (rate * 12) / daysPerYear; hourlyRate = dailyRate / schedHours; }

  const days = records.map((r) => analyseRecord(r, emp, settings)).filter((d) => !d.open);
  const presentDates = new Set(days.map((d) => d.date));
  const regularMin = days.reduce((s, d) => s + d.regularMin, 0);
  const otMin = days.reduce((s, d) => s + d.otMin, 0);
  const lateMin = days.reduce((s, d) => s + d.lateMin, 0);
  const shortMin = days.reduce((s, d) => s + Math.max(0, sched.schedMin - d.regularMin), 0);

  // Expected work days in the period (only up to today).
  let expectedDays = 0;
  let presentOnWorkDays = 0;
  const today = localDateKey(new Date());
  for (let d = parseLocalDate(period.start); localDateKey(d) <= period.end && localDateKey(d) <= today; d.setDate(d.getDate() + 1)) {
    if (emp.hired_at && localDateKey(d) < emp.hired_at) continue;
    if (sched.workDays.includes(d.getDay())) {
      expectedDays++;
      if (presentDates.has(localDateKey(d))) presentOnWorkDays++;
    }
  }
  const absentDays = Math.max(0, expectedDays - presentOnWorkDays);

  const earnings = [];
  let basic;
  if (emp.pay_type === 'monthly') {
    basic = rate * share;
    earnings.push({ label: `Basic pay (${period.frequency})`, amount: basic });
    const absentDed = absentDays * dailyRate;
    const tardyDed = (shortMin / 60) * hourlyRate;
    if (absentDed) earnings.push({ label: `Less: absences (${absentDays} day${absentDays === 1 ? '' : 's'})`, amount: -absentDed });
    if (tardyDed) earnings.push({ label: `Less: late / undertime (${Math.round(shortMin)} min)`, amount: -tardyDed });
    basic = Math.max(0, basic - absentDed - tardyDed);
  } else {
    basic = (regularMin / 60) * hourlyRate;
    const unit = emp.pay_type === 'hourly' ? `${(regularMin / 60).toFixed(2)} hrs` : `${(regularMin / sched.schedMin).toFixed(2)} days`;
    earnings.push({ label: `Basic pay (${unit})`, amount: basic });
  }
  const otPay = (otMin / 60) * hourlyRate * Number(settings.ot_multiplier || 1.25);
  if (otPay) earnings.push({ label: `Overtime (${(otMin / 60).toFixed(2)} hrs × ${settings.ot_multiplier})`, amount: otPay });
  const otherEarnings = Number(adj.other_earnings || 0);
  if (otherEarnings) earnings.push({ label: 'Other earnings', amount: otherEarnings });
  const allowance = Number(emp.allowance || 0);
  if (allowance) earnings.push({ label: 'Allowance (non-taxable)', amount: allowance });

  const taxableGross = basic + otPay + otherEarnings;
  const gross = taxableGross + allowance;

  const deductions = [];
  const employer = [];
  let statutoryEE = 0;
  let tax = 0;
  if (settings.ph_statutory && emp.statutory && taxableGross > 0) {
    const monthly = taxableGross / share;
    const s = sss(monthly), p = philhealth(monthly), h = pagibig(monthly);
    deductions.push({ label: `SSS (MSC ${s.msc.toLocaleString()})`, amount: s.ee * share });
    deductions.push({ label: 'PhilHealth', amount: p.ee * share });
    deductions.push({ label: 'Pag-IBIG', amount: h.ee * share });
    employer.push({ label: 'SSS (employer + EC)', amount: s.er * share });
    employer.push({ label: 'PhilHealth (employer)', amount: p.er * share });
    employer.push({ label: 'Pag-IBIG (employer)', amount: h.er * share });
    statutoryEE = (s.ee + p.ee + h.ee) * share;
    const monthlyTaxable = (taxableGross - statutoryEE) / share;
    tax = withholdingTax(monthlyTaxable) * share;
    if (tax > 0) deductions.push({ label: 'Withholding tax', amount: tax });
  }
  const otherDeductions = Number(adj.other_deductions || 0);
  if (otherDeductions) deductions.push({ label: 'Other deductions', amount: otherDeductions });

  const r = (arr) => arr.map((x) => ({ ...x, amount: round2(x.amount) }));
  const totalDeductions = round2(deductions.reduce((s, d) => s + d.amount, 0));
  return {
    summary: {
      pay_type: emp.pay_type,
      rate,
      hourly_rate: round2(hourlyRate),
      daily_rate: round2(dailyRate),
      days_present: presentDates.size,
      expected_days: expectedDays,
      absent_days: absentDays,
      regular_hours: round2(regularMin / 60),
      ot_hours: round2(otMin / 60),
      late_minutes: lateMin,
      undertime_minutes: Math.round(shortMin),
    },
    days,
    earnings: r(earnings),
    deductions: r(deductions),
    employer: r(employer),
    gross: round2(gross),
    total_deductions: totalDeductions,
    net: round2(gross - totalDeductions),
  };
}
