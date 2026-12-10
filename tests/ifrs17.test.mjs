import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../assets/ifrs17/model.js');

const near = (actual, expected, tol = 1e-6) =>
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `Expected ${actual} to be within ${tol} of ${expected} (diff = ${Math.abs(actual - expected)})`
  );

test('inverseNormalCdf satisfies symmetry, median zero, standard quantiles and strict monotonicity', () => {
  near(M.inverseNormalCdf(0.5), 0, 1e-12);
  near(M.inverseNormalCdf(0.75), 0.6744897501960817, 1e-7);
  near(M.inverseNormalCdf(0.975), 1.959963984540054, 1e-7);
  near(M.inverseNormalCdf(0.995), 2.5758293035489004, 1e-7);

  for (const p of [0.005, 0.02, 0.1, 0.25, 0.42]) {
    near(M.inverseNormalCdf(p) + M.inverseNormalCdf(1 - p), 0, 1e-10);
  }

  let prev = -Infinity;
  for (const p of [0.001, 0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99, 0.999]) {
    const z = M.inverseNormalCdf(p);
    assert.ok(z > prev, `inverseNormalCdf not strictly increasing at p=${p}`);
    prev = z;
  }

  assert.throws(() => M.inverseNormalCdf(0), M.InputError);
  assert.throws(() => M.inverseNormalCdf(1), M.InputError);
  assert.throws(() => M.inverseNormalCdf(-0.1), M.InputError);
});

test('integratedForce matches exact closed-form Gompertz-Makeham integral', () => {
  // Pure Makeham (b = 0): integral over h is simply a * h.
  near(M.integratedForce({ a: 0.012, b: 0, c: 1.1 }, 45, 2), 0.024, 1e-12);

  // Full Gompertz-Makeham: a*h + b * c^x * (c^h - 1) / ln(c)
  const mort = { a: 0.0005, b: 0.00003, c: 1.1 };
  const expected = 0.0005 * 1 + 0.00003 * Math.pow(1.1, 40) * (1.1 - 1) / Math.log(1.1);
  near(M.integratedForce(mort, 40, 1), expected, 1e-14);
});

test('hand-computed 2-year toy example reconciles PV, coverage units, CSM and P&L exactly', () => {
  // 2-year flat-rate, constant-force toy group where every figure has a simple closed form:
  //   N = 100, S = 1000, P = 50/yr (premiumRate = 0.05), E_1 = 5, E_2 = 5.5, Acq = 10/policy
  //   mu = 0.02 constant (b = 0), q = 1 - exp(-0.02), lapse = 0.10, flat discount rate r = 0.10
  //   confidenceLevel = 0.75
  const cfg = {
    policies: 100,
    sumAssured: 1000,
    premiumRate: 0.05,
    termYears: 2,
    stepsPerYear: 1,
    entryAge: 30,
    mortality: { a: 0.02, b: 0, c: 1.1, multiplier: 1 },
    lapseRate: 0.10,
    expensePerPolicy: 5,
    expenseInflation: 0.10,
    acquisitionPerPolicy: 10,
    curve: { baseRate: 0.10, slope: 0 },
    confidenceLevel: 0.75,
    scenario: { direction: 'none', year: 1, size: 0, rateShock: 0, experienceAligned: false }
  };

  const res = M.project(cfg);
  const q = 1 - Math.exp(-0.02);
  const l = 0.10;
  const p1 = (1 - q) * (1 - l); // survival to start of year 2
  const v = 1 / 1.10;

  // Per-policy present values at t = 0:
  const pvPrem1 = 50 + p1 * 50 * v;
  const pvExp1 = 5 + p1 * 5.5 * v;
  const pvClm1 = q * 1000 * v + p1 * q * 1000 * v * v;
  const pvClmSq1 = q * Math.pow(1000 * v, 2) + p1 * q * Math.pow(1000 * v * v, 2);
  const sdClaims = Math.sqrt(100 * (pvClmSq1 - pvClm1 * pvClm1));
  const z = M.inverseNormalCdf(0.75);
  const ra0 = z * sdClaims;
  const bel0 = 100 * (pvExp1 + pvClm1 - pvPrem1);
  const acq0 = 100 * 10;
  const fcf0 = bel0 + ra0;
  const csm0 = -(fcf0 + acq0);

  near(res.initial.pvPremiums, 100 * pvPrem1, 1e-9);
  near(res.initial.pvExpenses, 100 * pvExp1, 1e-9);
  near(res.initial.pvClaims, 100 * pvClm1, 1e-9);
  near(res.initial.bel, bel0, 1e-9);
  near(res.initial.claimsSd, sdClaims, 1e-9);
  near(res.initial.riskAdjustment, ra0, 1e-9);
  near(res.initial.fcf, fcf0, 1e-9);
  near(res.initial.csm, csm0, 1e-9);
  assert.equal(res.initial.lossComponent, 0);
  assert.equal(res.initial.onerous, false);

  // Year 1 CSM and coverage-unit release share:
  // Current coverage units = 100 * 1000; future coverage units = (100 * p1) * 1000 -> share = 1 / (1 + p1)
  const share1 = 1 / (1 + p1);
  const csmAcc1 = csm0 * 0.10;
  const csmRel1 = (csm0 + csmAcc1) * share1;
  const csmClose1 = (csm0 + csmAcc1) - csmRel1;
  const y1 = res.annual[0];
  near(y1.csmNewBusiness, csm0, 1e-9);
  near(y1.csmAccretion, csmAcc1, 1e-9);
  near(y1.csmAdjustment, 0, 1e-9);
  near(y1.csmRelease, csmRel1, 1e-9);
  near(y1.csmClose, csmClose1, 1e-9);
  near(y1.acquisitionRelease, acq0 * share1, 1e-9);

  // Year 2 (final year): releaseShare = 1, closing balances all zero.
  const y2 = res.annual[1];
  const csmAcc2 = csmClose1 * 0.10;
  near(y2.csmBroughtForward, csmClose1, 1e-9);
  near(y2.csmAccretion, csmAcc2, 1e-9);
  near(y2.csmRelease, csmClose1 + csmAcc2, 1e-9);
  near(y2.csmClose, 0, 1e-9);
  near(y2.lrcClose, 0, 1e-9);
  near(y2.belClose, 0, 1e-9);
  near(y2.raClose, 0, 1e-9);
});

test('CSM, LRC, revenue, service expense and lifetime cash-profit reconciliations hold across scenarios', () => {
  const scenarios = [
    { name: 'default adverse scenario', cfg: undefined },
    { name: 'unshocked baseline', cfg: { scenario: { direction: 'none' } } },
    { name: 'monthly steps unshocked', cfg: { stepsPerYear: 12, scenario: { direction: 'none' } } },
    { name: 'monthly steps with shock & rate shift', cfg: { stepsPerYear: 12, scenario: { direction: 'adverse', year: 4, size: 0.35, rateShock: -0.015, experienceAligned: true } } },
    { name: 'favourable shock with rate rise', cfg: { scenario: { direction: 'favourable', year: 3, size: 0.20, rateShock: 0.02, experienceAligned: false } } },
    { name: 'day-one onerous contract', cfg: { premiumRate: 0.0025, scenario: { direction: 'none' } } },
    { name: 'onerous contract recovering via favourable unlock', cfg: { premiumRate: 0.0032, scenario: { direction: 'favourable', year: 2, size: 0.45, rateShock: 0, experienceAligned: true } } },
    { name: 'profitable contract turning onerous mid-term', cfg: { scenario: { direction: 'adverse', year: 3, size: 0.50, rateShock: -0.02, experienceAligned: true } } }
  ];

  for (const { name, cfg } of scenarios) {
    const res = M.project(cfg);

    // Check every projection step and every aggregated annual row
    for (const rows of [res.steps, res.annual]) {
      rows.forEach((r, idx) => {
        // 1. CSM roll-forward: opening + new + interest + adjustment - release = closing
        const csmRecon = r.csmBroughtForward + r.csmNewBusiness + r.csmAccretion + r.csmAdjustment - r.csmRelease;
        near(csmRecon, r.csmClose, 1e-6);

        // 2. LRC roll-forward: opening + new + premiums - acqPaid - revenue + acqAmort - lossRelease + lossRecognised + financeExpense = closing
        const lrcRecon =
          r.lrcBroughtForward +
          r.lrcNewBusiness +
          r.premiums -
          r.acquisitionPaid -
          r.revenue +
          r.acquisitionRelease -
          r.lossRelease +
          r.lossRecognised +
          r.financeExpense;
        near(lrcRecon, r.lrcClose, 1e-5);

        // 3. LRC composition: BEL + RA + CSM = LRC
        near(r.belClose + r.raClose + r.csmClose, r.lrcClose, 1e-6);

        // 4. Insurance revenue decomposition
        const revSum = r.revenueClaims + r.revenueExpenses + r.revenueRa + r.revenueCsm + r.revenueAcquisition;
        near(revSum, r.revenue, 1e-6);
        near(r.revenueCsm, r.csmRelease, 1e-9);

        // 5. Insurance service expenses and P&L lines
        near(r.iseLosses, r.lossNewBusiness + r.lossRecognised - r.lossRelease, 1e-6);
        near(r.iseClaims + r.iseExpenses + r.iseAcquisition + r.iseLosses, r.insuranceServiceExpenses, 1e-6);
        near(r.revenue - r.insuranceServiceExpenses, r.insuranceServiceResult, 1e-6);
        near(r.insuranceServiceResult - r.financeExpense, r.profit, 1e-6);

        // 6. Non-negativity and mutual exclusivity of CSM and Loss Component
        assert.ok(r.csmClose >= -1e-9, `${name}: negative CSM at index ${idx}`);
        assert.ok(r.lossClose >= -1e-9, `${name}: negative loss component at index ${idx}`);
        assert.ok(r.csmClose * r.lossClose <= 1e-9, `${name}: CSM and loss component both positive at index ${idx}`);

        // 7. Period-to-period continuity
        if (idx > 0) {
          near(r.csmBroughtForward, rows[idx - 1].csmClose, 1e-9);
          near(r.lrcBroughtForward, rows[idx - 1].lrcClose, 1e-9);
          near(r.lossBroughtForward, rows[idx - 1].lossClose, 1e-9);
          near(r.inForceOpen, rows[idx - 1].inForceClose, 1e-9);
        }
      });
    }

    // 8. End-of-coverage extinguishment & lifetime cash-flow equivalence
    const last = res.annual[res.annual.length - 1];
    near(last.csmClose, 0, 1e-6);
    near(last.lossClose, 0, 1e-6);
    near(last.lrcClose, 0, 1e-6);
    near(res.totals.acquisitionRelease, res.initial.pvAcquisition, 1e-6);

    const lifetimeNetCash =
      res.totals.premiums - res.totals.claimsActual - res.totals.expenses - res.totals.acquisitionPaid;
    near(res.totals.profit, lifetimeNetCash, 1e-5);
  }
});

test('onerous contract at initial recognition produces CSM = 0, positive loss component and loss-share allocation', () => {
  const res = M.project({
    premiumRate: 0.0028,
    scenario: { direction: 'none' }
  });

  assert.equal(res.initial.onerous, true);
  assert.equal(res.initial.csm, 0);
  assert.ok(res.initial.lossComponent > 0);
  near(res.initial.lossComponent, res.initial.fcf + res.initial.pvAcquisition, 1e-8);

  // Day-one loss hits Year 1 insurance service expenses immediately
  const y1 = res.annual[0];
  near(y1.lossNewBusiness, res.initial.lossComponent, 1e-8);
  near(y1.lrcNewBusiness, res.initial.lossComponent, 1e-8);
  assert.ok(y1.lossRelease > 0, 'Loss component must systematically release over coverage');
  assert.equal(y1.csmClose, 0);

  // Because lossShare > 0, insurance revenue excludes the loss-component share of expected cash outflows
  const grossExpectedReleases = y1.claimsExpected + y1.expenses + y1.raRelease + y1.acquisitionRelease;
  near(y1.revenue + y1.lossRelease, grossExpectedReleases, 1e-6);
});

test('assumption-change absorption: mild shock absorbed in CSM, severe shock creates loss component, pure rate shock goes to finance', () => {
  // 1. Mild adverse non-financial shock (+15%): fully absorbed by CSM, zero loss component
  const mild = M.project({
    scenario: { direction: 'adverse', year: 3, size: 0.15, rateShock: 0, experienceAligned: false }
  });
  const mildY3 = mild.annual[2];
  assert.ok(mildY3.csmAdjustment < 0, 'Mild adverse shock should reduce CSM');
  assert.ok(mildY3.csmClose > 0, 'Remaining CSM should stay positive after mild shock');
  assert.equal(mildY3.lossRecognised, 0);
  assert.equal(mildY3.lossClose, 0);
  near(mildY3.csmAdjustment, -mildY3.deltaFcf, 1e-6);

  // 2. Severe adverse non-financial shock (+45%): exhausts CSM to 0 and creates a loss component
  const severe = M.project({
    scenario: { direction: 'adverse', year: 3, size: 0.45, rateShock: 0, experienceAligned: false }
  });
  const sevY3 = severe.annual[2];
  const preChangeCsm = sevY3.csmBroughtForward + sevY3.csmAccretion;
  near(sevY3.csmAdjustment, -preChangeCsm, 1e-6);
  assert.equal(sevY3.csmRelease, 0);
  assert.equal(sevY3.csmClose, 0);
  assert.ok(sevY3.lossRecognised > 0, 'Excess adverse FCF change must recognise a loss');
  near(sevY3.deltaFcf, preChangeCsm + sevY3.lossRecognised, 1e-6);
  near(sevY3.lossClose, sevY3.lossRecognised, 1e-6);

  // 3. Favourable unlock on an onerous group: reverses loss component before creating CSM
  const recovery = M.project({
    premiumRate: 0.0033,
    scenario: { direction: 'favourable', year: 2, size: 0.50, rateShock: 0, experienceAligned: false }
  });
  assert.equal(recovery.initial.onerous, true);
  const recY2 = recovery.annual[1];
  assert.ok(recY2.lossRecognised < 0, 'Favourable unlock on onerous group must reverse loss component');
  assert.equal(recY2.lossClose, 0, 'Large favourable unlock extinguishes loss component');
  assert.ok(recY2.csmAdjustment > 0 && recY2.csmClose > 0, 'Surplus favourable unlock creates positive CSM');

  // 4. Pure discount-rate shock under GMM: CSM is unlocked at locked-in rates, so deltaFcf = 0 and csmAdjustment = 0
  const rateOnly = M.project({
    scenario: { direction: 'none', year: 3, size: 0, rateShock: -0.02, experienceAligned: false }
  });
  const rateY3 = rateOnly.annual[2];
  near(rateY3.deltaFcf, 0, 1e-8);
  near(rateY3.csmAdjustment, 0, 1e-8);
  assert.ok(rateY3.deltaFinance > 0, 'Lower current discount rate increases FCF via positive insurance finance expense');
});

test('actuarial sensitivities move BEL, Risk Adjustment and CSM in theoretically required directions', () => {
  const base = M.project({ scenario: { direction: 'none' } });
  const higherMort = M.project({ mortality: { multiplier: 1.3 }, scenario: { direction: 'none' } });
  const higherPrem = M.project({ premiumRate: 0.0055, scenario: { direction: 'none' } });
  const higherConf = M.project({ confidenceLevel: 0.90, scenario: { direction: 'none' } });
  const higherAcq = M.project({ acquisitionPerPolicy: 2500, scenario: { direction: 'none' } });
  const pool4x = M.project({ policies: 40000, scenario: { direction: 'none' } });

  // Higher mortality raises PV claims & BEL and lowers initial CSM
  assert.ok(higherMort.initial.pvClaims > base.initial.pvClaims);
  assert.ok(higherMort.initial.bel > base.initial.bel);
  assert.ok(higherMort.initial.csm < base.initial.csm);

  // Higher premium rate lowers BEL (more negative net outflow) and increases CSM
  assert.ok(higherPrem.initial.pvPremiums > base.initial.pvPremiums);
  assert.ok(higherPrem.initial.bel < base.initial.bel);
  assert.ok(higherPrem.initial.csm > base.initial.csm);

  // Higher confidence level increases Risk Adjustment while leaving BEL unchanged, reducing CSM
  near(higherConf.initial.bel, base.initial.bel, 1e-9);
  assert.ok(higherConf.initial.riskAdjustment > base.initial.riskAdjustment);
  assert.ok(higherConf.initial.csm < base.initial.csm);

  // Higher acquisition cash flows reduce initial CSM rand-for-rand while non-onerous
  near(base.initial.csm - higherAcq.initial.csm, 10000 * (2500 - 1500), 1e-6);

  // Pooling 4x independent policies scales BEL by 4x and Risk Adjustment by sqrt(4) = 2x
  near(pool4x.initial.bel, 4 * base.initial.bel, 1e-6);
  near(pool4x.initial.riskAdjustment, 2 * base.initial.riskAdjustment, 1e-6);
});

test('CSV and JSON export helpers round accurately and include synthetic-data disclaimer', () => {
  const res = M.project();
  const csv = M.toCsv(res);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, res.inputs.termYears + 1);
  assert.equal(lines[0], M.CSV_COLUMNS.map(([col]) => col).join(','));

  const row1 = lines[1].split(',');
  assert.equal(row1[0], '1');
  assert.equal(Number(row1[2]), Math.round(res.annual[0].csmNewBusiness * 100) / 100);

  const payload = M.buildExport(res);
  assert.match(payload.disclaimer, /Synthetic educational illustration/i);
  assert.match(payload.disclaimer, /ZAR/);
  assert.equal(payload.annualRollForward.length, 10);
  assert.equal(payload.stepRollForward.length, 10);
  assert.deepEqual(payload.initialRecognition, res.initial);
});

test('normaliseInputs validates bounds, types and unknown keys with InputError', () => {
  assert.throws(() => M.project(null), M.InputError);
  assert.throws(() => M.project({ unknownField: 123 }), M.InputError);
  assert.throws(() => M.project({ mortality: { bogus: 1 } }), M.InputError);
  assert.throws(() => M.project({ curve: 'flat' }), M.InputError);
  assert.throws(() => M.project({ policies: 0 }), M.InputError);
  assert.throws(() => M.project({ policies: 100.5 }), M.InputError);
  assert.throws(() => M.project({ sumAssured: NaN }), M.InputError);
  assert.throws(() => M.project({ stepsPerYear: 4 }), M.InputError);
  assert.throws(() => M.project({ entryAge: 95, termYears: 10 }), M.InputError);
  assert.throws(() => M.project({ mortality: { a: 0, b: 0 } }), M.InputError);
  assert.throws(() => M.project({ confidenceLevel: 0.45 }), M.InputError);
  assert.throws(() => M.project({ confidenceLevel: 1 }), M.InputError);
  assert.throws(() => M.project({ scenario: { direction: 'sideways' } }), M.InputError);
  assert.throws(() => M.project({ scenario: { experienceAligned: 'yes' } }), M.InputError);
  assert.throws(
    () => M.project({ termYears: 4, scenario: { direction: 'adverse', year: 4, size: 0.2 } }),
    M.InputError
  );
});

test('IFRS 17 current-period experience variance hits P&L directly when experienceAligned is true', () => {
  const unlockOnly = M.project({
    scenario: { direction: 'adverse', year: 3, size: 0.25, rateShock: 0, experienceAligned: false }
  });
  const withExpVar = M.project({
    scenario: { direction: 'adverse', year: 3, size: 0.25, rateShock: 0, experienceAligned: true }
  });

  // Initial recognition and Years 1-2 are identical
  near(unlockOnly.initial.csm, withExpVar.initial.csm, 1e-12);
  near(unlockOnly.annual[0].profit, withExpVar.annual[0].profit, 1e-12);
  near(unlockOnly.annual[1].profit, withExpVar.annual[1].profit, 1e-12);

  // In Year 3, unlockOnly has zero current-period claims variance; withExpVar has adverse claims variance hitting P&L
  near(unlockOnly.annual[2].claimsActual, unlockOnly.annual[2].claimsExpected, 1e-12);
  assert.ok(withExpVar.annual[2].claimsActual > withExpVar.annual[2].claimsExpected);
  assert.ok(withExpVar.annual[2].insuranceServiceResult < unlockOnly.annual[2].insuranceServiceResult);
});

test('boundary cases: zero acquisition cost, zero lapse rate and single-year contract behave cleanly', () => {
  const res = M.project({
    termYears: 1,
    lapseRate: 0,
    acquisitionPerPolicy: 0,
    expenseInflation: 0,
    curve: { baseRate: 0, slope: 0 },
    confidenceLevel: 0.5,
    scenario: { direction: 'none', year: 1, size: 0, rateShock: 0, experienceAligned: false }
  });

  assert.equal(res.annual.length, 1);
  near(res.initial.riskAdjustment, 0, 1e-12);
  near(res.initial.pvAcquisition, 0, 1e-12);
  near(res.annual[0].csmRelease, res.initial.csm, 1e-9);
  near(res.annual[0].csmClose, 0, 1e-9);
  near(res.annual[0].financeExpense, 0, 1e-9);
  near(res.annual[0].inForceClose, res.inputs.policies - res.annual[0].deaths, 1e-9);
});

test('monthly stepping (stepsPerYear = 12) produces 120 steps aggregated cleanly into 10 policy years', () => {
  const monthly = M.project({ stepsPerYear: 12, scenario: { direction: 'none' } });
  assert.equal(monthly.steps.length, 120);
  assert.equal(monthly.annual.length, 10);
  near(
    monthly.annual.reduce((s, r) => s + r.revenue, 0),
    monthly.totals.revenue,
    1e-6
  );
  near(
    monthly.annual.reduce((s, r) => s + r.csmRelease, 0),
    monthly.initial.csm + monthly.totals.csmAccretion,
    1e-6
  );
});

