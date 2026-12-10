/*
 * IFRS 17 General Measurement Model (GMM) - educational engine.
 *
 * One group of SYNTHETIC level-premium term-assurance contracts, projected
 * annually or monthly. Not an IFRS 17 compliant valuation system: no PAA/VFA,
 * no reinsurance held, no tax, a single group, no liability for incurred claims.
 *
 * Timing convention (stated on the page):
 *   - premiums, expenses and (at t = 0) acquisition cash flows are paid at the
 *     START of each projection step;
 *   - deaths and lapses happen at the END of the step (deaths first), and
 *     claims are paid at that moment;
 *   - reporting dates fall immediately BEFORE the start-of-step cash flows.
 * Money is in ZAR (rand). Rates are annual effective decimals.
 */
(function (root) {
  'use strict';

  class InputError extends Error {
    constructor(message) {
      super(message);
      this.name = 'InputError';
    }
  }

  // Synthetic, illustrative defaults - not company, market or regulatory figures.
  function defaults() {
    return {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0045,        // annual premium as a fraction of the sum assured
      termYears: 10,
      stepsPerYear: 1,            // 1 = annual, 12 = monthly
      entryAge: 40,
      mortality: { a: 0.0005, b: 0.00003, c: 1.1, multiplier: 1 }, // Gompertz-Makeham
      lapseRate: 0.06,            // annual
      expensePerPolicy: 450,      // per policy per year, in year-1 money
      expenseInflation: 0.05,
      acquisitionPerPolicy: 1500, // paid once at initial recognition
      curve: { baseRate: 0.085, slope: 0.01 }, // spot(t) = base + slope * min(t, 10) / 10
      confidenceLevel: 0.75,      // risk adjustment confidence level
      scenario: {
        direction: 'adverse',     // 'none' | 'favourable' | 'adverse'
        year: 3,                  // change applies at the END of this policy year
        size: 0.25,               // relative change to mortality and lapse assumptions
        rateShock: 0,             // parallel shift to the current discount rate (decimal)
        experienceAligned: true   // actual experience in the year before follows the revised basis
      }
    };
  }

  // ---------------------------------------------------------------- validation

  const SCENARIO_DIRECTIONS = ['none', 'favourable', 'adverse'];

  function checkNumber(value, name, min, max, integer) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new InputError(`${name} must be a finite number.`);
    if (value < min || value > max) throw new InputError(`${name} must be between ${min} and ${max}.`);
    if (integer && !Number.isInteger(value)) throw new InputError(`${name} must be a whole number.`);
    return value;
  }

  function rejectUnknownKeys(raw, allowed, where) {
    Object.keys(raw).forEach(key => {
      if (!allowed.includes(key)) throw new InputError(`Unknown ${where} field "${key}".`);
    });
  }

  function nested(raw, key, base) {
    const part = raw[key];
    if (part === undefined) return { ...base };
    if (part === null || typeof part !== 'object') throw new InputError(`${key} must be an object.`);
    rejectUnknownKeys(part, Object.keys(base), key);
    return { ...base, ...part };
  }

  /** Merge a partial input object onto the defaults and validate every field. */
  function normaliseInputs(raw) {
    const base = defaults();
    const given = raw === undefined ? {} : raw;
    if (given === null || typeof given !== 'object') throw new InputError('Inputs must be an object.');
    rejectUnknownKeys(given, Object.keys(base), 'input');
    const inputs = {
      ...base,
      ...given,
      mortality: nested(given, 'mortality', base.mortality),
      curve: nested(given, 'curve', base.curve),
      scenario: nested(given, 'scenario', base.scenario)
    };

    checkNumber(inputs.policies, 'Number of policies', 1, 1e6, true);
    checkNumber(inputs.sumAssured, 'Sum assured', 1, 1e8);
    checkNumber(inputs.premiumRate, 'Annual premium rate', 1e-6, 0.2);
    checkNumber(inputs.termYears, 'Coverage period (years)', 1, 10, true);
    if (inputs.stepsPerYear !== 1 && inputs.stepsPerYear !== 12) throw new InputError('Steps per year must be 1 (annual) or 12 (monthly).');
    checkNumber(inputs.entryAge, 'Entry age', 18, 80, true);
    if (inputs.entryAge + inputs.termYears > 100) throw new InputError('Entry age plus coverage period must not exceed 100.');

    const m = inputs.mortality;
    checkNumber(m.a, 'Makeham constant a', 0, 0.05);
    checkNumber(m.b, 'Gompertz parameter b', 0, 0.01);
    checkNumber(m.c, 'Gompertz parameter c', 1.0001, 1.5);
    checkNumber(m.multiplier, 'Mortality multiplier', 0.1, 5);
    if (m.a + m.b <= 0) throw new InputError('Mortality must be positive: a + b must exceed 0.');

    checkNumber(inputs.lapseRate, 'Lapse rate', 0, 0.5);
    checkNumber(inputs.expensePerPolicy, 'Expense per policy', 0, 1e6);
    checkNumber(inputs.expenseInflation, 'Expense inflation', -0.05, 0.2);
    checkNumber(inputs.acquisitionPerPolicy, 'Acquisition cost per policy', 0, 1e6);
    checkNumber(inputs.curve.baseRate, 'Base discount rate', -0.02, 0.25);
    checkNumber(inputs.curve.slope, 'Curve slope', 0, 0.05);
    checkNumber(inputs.confidenceLevel, 'Risk adjustment confidence level', 0.5, 0.999);

    const s = inputs.scenario;
    if (!SCENARIO_DIRECTIONS.includes(s.direction)) throw new InputError(`Scenario direction must be one of: ${SCENARIO_DIRECTIONS.join(', ')}.`);
    checkNumber(s.size, 'Scenario size', 0, 0.75);
    checkNumber(s.rateShock, 'Discount rate shock', -0.05, 0.05);
    checkNumber(s.year, 'Assumption change year', 1, 10, true);
    if (typeof s.experienceAligned !== 'boolean') throw new InputError('experienceAligned must be true or false.');
    const active = s.direction !== 'none' || s.rateShock !== 0;
    if (active && s.year > inputs.termYears - 1) throw new InputError('The assumption change year must fall before the end of coverage.');
    return inputs;
  }

  // ------------------------------------------------------------- mathematics

  /**
   * Inverse standard normal CDF (Acklam's rational approximation, relative
   * error about 1e-9). Used to turn a confidence level into the z-score.
   */
  function inverseNormalCdf(p) {
    if (!(p > 0 && p < 1)) throw new InputError('Probability must lie strictly between 0 and 1.');
    const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    const tail = q => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    const pLow = 0.02425;
    if (p < pLow) return tail(Math.sqrt(-2 * Math.log(p)));
    if (p > 1 - pLow) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  /*
   * Gompertz-Makeham force of mortality mu(x) = a + b c^x, scaled by a multiplier m.
   * Over a step of h years from age x the integrated force is
   *   a h + b c^x (c^h - 1) / ln c,
   * and the death probability is q = 1 - exp(-m * integrated force).
   */
  function integratedForce(mortality, age, h) {
    return mortality.a * h + mortality.b * Math.pow(mortality.c, age) * (Math.pow(mortality.c, h) - 1) / Math.log(mortality.c);
  }

  // ----------------------------------------------------------------- context

  function buildContext(inputs) {
    const spy = inputs.stepsPerYear;
    const h = 1 / spy;
    const n = inputs.termYears * spy;
    const spot = term => inputs.curve.baseRate + inputs.curve.slope * Math.min(term, 10) / 10;
    // Locked-in discount function at initial recognition: DF(j) = (1 + spot)^-time.
    const discountFactor = j => Math.pow(1 + spot(j * h), -j * h);
    return {
      n, spy, h,
      sumAssured: inputs.sumAssured,
      premiumPerStep: inputs.premiumRate * inputs.sumAssured * h,
      // Locked-in forward accumulation factor over each step: DF(k) / DF(k+1).
      lockedFactor: Array.from({ length: n }, (_, k) => discountFactor(k) / discountFactor(k + 1)),
      // Expenses inflate at each policy anniversary.
      expenseAt: Array.from({ length: n }, (_, k) => inputs.expensePerPolicy * Math.pow(1 + inputs.expenseInflation, Math.floor(k / spy)) * h),
      baseForce: Array.from({ length: n }, (_, k) => integratedForce(inputs.mortality, inputs.entryAge + k * h, h)),
      zScore: inverseNormalCdf(inputs.confidenceLevel)
    };
  }

  const deathProbability = (ctx, k, multiplier) => 1 - Math.exp(-multiplier * ctx.baseForce[k]);
  const lapseProbability = (ctx, annualRate) => 1 - Math.pow(1 - annualRate, ctx.h);

  /*
   * Present values per policy in force at step t, on a valuation basis
   * {mortalityMultiplier, lapseRate, rateShock}. The discount rate is the
   * locked-in forward curve plus a parallel shift: each step is discounted by
   * 1 / (lockedFactor * (1 + shock)^h).
   *
   *   PV premiums = sum_k p_k P v(t,k)            PV expenses = sum_k p_k E_k v(t,k)
   *   PV claims   = sum_k p_k q_k S v(t,k+1)      p_k = in-force probability at step k
   *
   * Because the events "die in step k" are mutually exclusive, the claims PV X of
   * one policy has E[X^2] = sum_k p_k q_k (S v)^2 and Var(X) = E[X^2] - E[X]^2.
   */
  function valuePerPolicy(ctx, t, basis) {
    const shockFactor = Math.pow(1 + basis.rateShock, ctx.h);
    const lapse = lapseProbability(ctx, basis.lapseRate);
    let survival = 1;
    let discount = 1;
    const pv = { premiums: 0, expenses: 0, claims: 0, claimsSquared: 0, survivalSum: 0 };
    for (let k = t; k < ctx.n; k++) {
      const q = deathProbability(ctx, k, basis.mortalityMultiplier);
      const claimDiscount = discount / (ctx.lockedFactor[k] * shockFactor);
      pv.premiums += survival * ctx.premiumPerStep * discount;
      pv.expenses += survival * ctx.expenseAt[k] * discount;
      pv.claims += survival * q * ctx.sumAssured * claimDiscount;
      pv.claimsSquared += survival * q * Math.pow(ctx.sumAssured * claimDiscount, 2);
      pv.survivalSum += survival;
      survival *= (1 - q) * (1 - lapse);
      discount = claimDiscount;
    }
    return pv;
  }

  /*
   * Group valuation for `inForce` policies. The risk adjustment uses the
   * confidence-level technique under a normal approximation:
   *   RA = z * sd(PV of future claims), sd = sqrt(N * Var(X)),
   * i.e. mortality process risk of independent policies only.
   */
  function valuation(ctx, t, basis, inForce) {
    const pv = valuePerPolicy(ctx, t, basis);
    const claimsSd = Math.sqrt(inForce * Math.max(0, pv.claimsSquared - pv.claims * pv.claims));
    return {
      premiums: inForce * pv.premiums,
      expenses: inForce * pv.expenses,
      claims: inForce * pv.claims,
      bel: inForce * (pv.expenses + pv.claims - pv.premiums),
      outflow: inForce * (pv.expenses + pv.claims),
      claimsSd,
      ra: ctx.zScore * claimsSd,
      coverageUnits: inForce * ctx.sumAssured * ctx.h * pv.survivalSum
    };
  }

  // ----------------------------------------------------------------- project

  /**
   * Project the group and return initial recognition, a step-level roll-forward
   * (annual or monthly), annual aggregates and lifetime totals.
   */
  function project(rawInputs) {
    const inputs = normaliseInputs(rawInputs);
    const ctx = buildContext(inputs);
    const { n, spy, h } = ctx;
    const sc = inputs.scenario;

    const original = { mortalityMultiplier: inputs.mortality.multiplier, lapseRate: inputs.lapseRate, rateShock: 0 };
    const sign = { none: 0, favourable: -1, adverse: 1 }[sc.direction];
    const revised = {
      mortalityMultiplier: original.mortalityMultiplier * (1 + sign * sc.size),
      lapseRate: original.lapseRate * (1 + sign * sc.size),
      rateShock: sc.rateShock
    };
    const changeStep = (sc.direction !== 'none' || sc.rateShock !== 0) ? sc.year * spy : Infinity;
    const valuationBasis = t => (t >= changeStep ? revised : original);
    // Experience in the year before the change already follows the revised basis.
    const experienceBasis = t => (sc.experienceAligned && t >= changeStep - spy && t < changeStep ? revised : valuationBasis(t));
    const locked = basis => ({ ...basis, rateShock: 0 });

    // ---- initial recognition
    const start = valuation(ctx, 0, original, inputs.policies);
    const acquisition = inputs.policies * inputs.acquisitionPerPolicy;
    const fcf = start.bel + start.ra;
    const netOutflow = fcf + acquisition;                 // FCF + acquisition cash flows
    const initial = {
      pvPremiums: start.premiums,
      pvClaims: start.claims,
      pvExpenses: start.expenses,
      pvAcquisition: acquisition,
      bel: start.bel,
      claimsSd: start.claimsSd,
      zScore: ctx.zScore,
      riskAdjustment: start.ra,
      fcf,
      netOutflow,
      csm: Math.max(0, -netOutflow),                      // CSM = max(0, -(FCF + acquisition cash flows))
      lossComponent: Math.max(0, netOutflow),             // onerous when FCF + acquisition cash flows > 0
      onerous: netOutflow > 0
    };

    // ---- subsequent measurement
    const steps = [];
    let inForce = inputs.policies;
    let csm = initial.csm;
    let lossComponent = initial.lossComponent;
    let unamortisedAcquisition = acquisition;

    for (let t = 0; t < n; t++) {
      const first = t === 0;
      const openBasis = valuationBasis(t);
      const closeBasis = valuationBasis(t + 1);
      const open = valuation(ctx, t, openBasis, inForce);
      const acquisitionPaid = first ? acquisition : 0;
      const belOpen = open.bel + acquisitionPaid;          // BEL at recognition includes acquisition cash flows
      const premiums = inForce * ctx.premiumPerStep;
      const expenses = inForce * ctx.expenseAt[t];

      // Expected decrements on the opening basis; actual decrements on the experience basis.
      const qExpected = deathProbability(ctx, t, openBasis.mortalityMultiplier);
      const lExpected = lapseProbability(ctx, openBasis.lapseRate);
      const actualBasis = experienceBasis(t);
      const qActual = deathProbability(ctx, t, actualBasis.mortalityMultiplier);
      const lActual = lapseProbability(ctx, actualBasis.lapseRate);
      const claimsExpected = inForce * qExpected * inputs.sumAssured;
      const claimsActual = inForce * qActual * inputs.sumAssured;
      const inForceExpected = inForce * (1 - qExpected) * (1 - lExpected);
      const inForceActual = inForce * (1 - qActual) * (1 - lActual);

      // Interest accretion: BEL and RA at the current rate, CSM at the locked-in rate.
      const currentRate = ctx.lockedFactor[t] * Math.pow(1 + openBasis.rateShock, h) - 1;
      const lockedRate = ctx.lockedFactor[t] - 1;
      const accretionBel = (belOpen + premiums - expenses - acquisitionPaid) * currentRate;
      const accretionRa = open.ra * currentRate;
      const accretionCsm = csm * lockedRate;

      // Closing FCF: actual in-force on the new basis, and expected in-force on the old basis,
      // each at current and at locked-in rates.
      const closeCurrent = valuation(ctx, t + 1, closeBasis, inForceActual);
      const closeLocked = valuation(ctx, t + 1, locked(closeBasis), inForceActual);
      const expectedCurrent = valuation(ctx, t + 1, openBasis, inForceExpected);
      const expectedLocked = valuation(ctx, t + 1, locked(openBasis), inForceExpected);
      const raRelease = open.ra + accretionRa - expectedCurrent.ra; // release of risk as it expires

      // Changes relating to future service, measured at locked-in rates (adjust CSM / loss component).
      const deltaFcf = (closeLocked.bel - expectedLocked.bel) + (closeLocked.ra - expectedLocked.ra);
      // Effect of current versus locked-in discount rates: insurance finance income/expense.
      const deltaFinance = (closeCurrent.bel - closeLocked.bel + closeCurrent.ra - closeLocked.ra) -
        (expectedCurrent.bel - expectedLocked.bel + expectedCurrent.ra - expectedLocked.ra);

      // Coverage units: current period versus expected future units on the closing basis.
      const unitsNow = inForce * inputs.sumAssured * h;
      const releaseShare = unitsNow / (unitsNow + closeLocked.coverageUnits);
      const acquisitionRelease = unamortisedAcquisition * releaseShare;

      // Loss component allocation (IFRS 17.51): share of expected releases that reverse the loss.
      const lossBase = open.outflow + open.ra + unamortisedAcquisition;
      const lossShare = lossBase > 0 ? Math.min(1, lossComponent / lossBase) : 0;
      const releasedAmounts = expenses + claimsExpected + raRelease + acquisitionRelease;
      const lossAccretion = lossShare * ((open.outflow - expenses) + open.ra) * currentRate;
      const lossComponentRelease = lossShare * releasedAmounts;
      const lossBeforeChange = Math.max(0, lossComponent + lossAccretion - lossComponentRelease);

      // Absorb the change in FCF: favourable reverses the loss component first, then lifts the CSM;
      // adverse reduces the CSM to zero, then creates or enlarges the loss component.
      const csmBeforeChange = csm + accretionCsm;
      const favourable = -deltaFcf;
      let csmAdjustment;
      let lossRecognised;                                   // + loss, - reversal (excludes systematic release)
      if (favourable >= 0) {
        const reversed = Math.min(lossBeforeChange, favourable);
        csmAdjustment = favourable - reversed;
        lossRecognised = -reversed;
      } else {
        const absorbed = Math.min(csmBeforeChange, -favourable);
        csmAdjustment = -absorbed;
        lossRecognised = -favourable - absorbed;
      }
      const csmAdjusted = csmBeforeChange + csmAdjustment;
      const csmRelease = csmAdjusted * releaseShare;
      const csmClose = csmAdjusted - csmRelease;
      const lossClose = lossBeforeChange + lossRecognised;

      // Insurance revenue excludes the share allocated to the loss component.
      const revenueClaims = (1 - lossShare) * claimsExpected;
      const revenueExpenses = (1 - lossShare) * expenses;
      const revenueRa = (1 - lossShare) * raRelease;
      const revenueAcquisition = (1 - lossShare) * acquisitionRelease;
      const revenue = revenueClaims + revenueExpenses + revenueRa + revenueAcquisition + csmRelease;
      const dayOneLoss = first ? initial.lossComponent : 0;
      const lossesAndReversals = dayOneLoss + lossRecognised - lossComponentRelease;
      const insuranceServiceExpenses = claimsActual + expenses + acquisitionRelease + lossesAndReversals;
      const financeExpense = accretionBel + accretionRa + accretionCsm + deltaFinance;

      const lrcNew = first ? belOpen + open.ra + initial.csm : 0;
      const lrcBroughtForward = first ? 0 : belOpen + open.ra + csm;
      steps.push({
        step: t, year: Math.floor(t / spy) + 1,
        inForceOpen: inForce, inForceClose: inForceActual, deaths: inForce * qActual,
        premiums, expenses, acquisitionPaid, claimsExpected, claimsActual,
        csmBroughtForward: first ? 0 : csm, csmNewBusiness: first ? initial.csm : 0,
        csmAccretion: accretionCsm, csmAdjustment, csmRelease, csmClose,
        lossBroughtForward: first ? 0 : lossComponent, lossNewBusiness: dayOneLoss,
        lossRecognised, lossRelease: lossComponentRelease, lossClose,
        lrcBroughtForward, lrcNewBusiness: lrcNew,
        belOpen, raOpen: open.ra, belClose: closeCurrent.bel, raClose: closeCurrent.ra,
        lrcClose: closeCurrent.bel + closeCurrent.ra + csmClose,
        accretionBel, accretionRa, raRelease, acquisitionRelease,
        deltaFcf, deltaFinance, financeExpense,
        lossShare,
        revenueClaims, revenueExpenses, revenueRa, revenueCsm: csmRelease, revenueAcquisition, revenue,
        iseClaims: claimsActual, iseExpenses: expenses, iseAcquisition: acquisitionRelease, iseLosses: lossesAndReversals,
        insuranceServiceExpenses,
        insuranceServiceResult: revenue - insuranceServiceExpenses,
        profit: revenue - insuranceServiceExpenses - financeExpense
      });

      inForce = inForceActual;
      csm = csmClose;
      lossComponent = lossClose;
      unamortisedAcquisition -= acquisitionRelease;
    }

    const annual = aggregateYears(steps, spy);
    const totals = {};
    FLOW_KEYS.forEach(key => { totals[key] = steps.reduce((sum, s) => sum + s[key], 0); });
    return { inputs, initial, steps, annual, totals, meta: { steps: n, stepsPerYear: spy, changeStep: Number.isFinite(changeStep) ? changeStep : null } };
  }

  // -------------------------------------------------------------- aggregation

  const FLOW_KEYS = [
    'premiums', 'expenses', 'acquisitionPaid', 'claimsExpected', 'claimsActual', 'deaths',
    'csmNewBusiness', 'csmAccretion', 'csmAdjustment', 'csmRelease',
    'lossNewBusiness', 'lossRecognised', 'lossRelease', 'lrcNewBusiness',
    'accretionBel', 'accretionRa', 'raRelease', 'acquisitionRelease', 'deltaFcf', 'deltaFinance', 'financeExpense',
    'revenueClaims', 'revenueExpenses', 'revenueRa', 'revenueCsm', 'revenueAcquisition', 'revenue',
    'iseClaims', 'iseExpenses', 'iseAcquisition', 'iseLosses', 'insuranceServiceExpenses',
    'insuranceServiceResult', 'profit'
  ];
  const OPENING_KEYS = ['inForceOpen', 'csmBroughtForward', 'lossBroughtForward', 'lrcBroughtForward', 'belOpen', 'raOpen'];
  const CLOSING_KEYS = ['inForceClose', 'csmClose', 'lossClose', 'lrcClose', 'belClose', 'raClose'];

  /** Opening balances come from the first step of a year, closing from the last, flows are summed. */
  function aggregateYears(steps, spy) {
    const years = [];
    for (let i = 0; i < steps.length; i += spy) {
      const block = steps.slice(i, i + spy);
      const row = { year: block[0].year };
      FLOW_KEYS.forEach(key => { row[key] = block.reduce((sum, s) => sum + s[key], 0); });
      OPENING_KEYS.forEach(key => { row[key] = block[0][key]; });
      CLOSING_KEYS.forEach(key => { row[key] = block[block.length - 1][key]; });
      years.push(row);
    }
    return years;
  }

  // ------------------------------------------------------------------ export

  const CSV_COLUMNS = [
    ['year', 'year'],
    ['csm_opening', 'csmBroughtForward'], ['csm_new_business', 'csmNewBusiness'], ['csm_interest_accretion', 'csmAccretion'],
    ['csm_adjustment_future_service', 'csmAdjustment'], ['csm_release_to_pl', 'csmRelease'], ['csm_closing', 'csmClose'],
    ['loss_component_closing', 'lossClose'],
    ['lrc_opening', 'lrcBroughtForward'], ['lrc_new_business', 'lrcNewBusiness'], ['premiums_received', 'premiums'],
    ['acquisition_cash_flows_paid', 'acquisitionPaid'], ['insurance_revenue', 'revenue'],
    ['acquisition_amortisation', 'acquisitionRelease'], ['loss_component_release', 'lossRelease'],
    ['loss_recognised_net', 'lossRecognised'], ['insurance_finance_expense', 'financeExpense'], ['lrc_closing', 'lrcClose'],
    ['bel_closing', 'belClose'], ['ra_closing', 'raClose'],
    ['claims_incurred', 'iseClaims'], ['expenses_incurred', 'iseExpenses'], ['insurance_service_expenses', 'insuranceServiceExpenses'],
    ['insurance_service_result', 'insuranceServiceResult'], ['profit_before_tax', 'profit']
  ];

  const roundRand = x => Math.round(x * 100) / 100;

  /** Annual roll-forward as CSV (rand, 2 decimals). */
  function toCsv(result) {
    const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
    result.annual.forEach(row => lines.push(CSV_COLUMNS.map(([, key]) => (key === 'year' ? row.year : roundRand(row[key]))).join(',')));
    return lines.join('\n');
  }

  /** Complete export: inputs, initial recognition, annual and step-level roll-forward. */
  function buildExport(result) {
    return {
      disclaimer: 'Synthetic educational illustration of the IFRS 17 general measurement model. Not an IFRS 17 compliant valuation, and not company, market or regulatory data. Amounts in ZAR.',
      inputs: result.inputs,
      initialRecognition: result.initial,
      annualRollForward: result.annual,
      stepRollForward: result.steps,
      totals: result.totals
    };
  }

  const api = { InputError, defaults, normaliseInputs, inverseNormalCdf, integratedForce, project, toCsv, buildExport, CSV_COLUMNS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ifrs17Model = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
