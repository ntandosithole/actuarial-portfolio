import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../assets/cell-captive/model.js');

const near = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

// Round-number case worked by hand (amounts in rand; year 1 has GWP R100m).
const HAND = {
  initialPremium: 100e6, premiumGrowth: 0, commissionRate: 0.20, frontingFeeRate: 0.03,
  fixedAdminFee: 1e6, expenseRate: 0.05, quotaShare: 0.2, cedingCommissionRate: 0.30,
  stopLoss: false, investmentYield: 0.05, openingCapital: 10e6, reserveRatio: 0.25,
  premiumCapitalRate: 0.15, reserveCapitalRate: 0.10, creditCapitalRate: 0.05,
  operationalCapitalRate: 0.02, capitalBuffer: 0.20, profitShareRate: 0.8,
  dividendRule: 'capital-test', deficitCarryForward: true
};
const flat = ratio => Array(10).fill(ratio);

// Every fee, reinsurance and investment item switched off so profit = premium - claims.
const BARE = {
  years: 5, initialPremium: 100e6, premiumGrowth: 0, commissionRate: 0, frontingFeeRate: 0, fixedAdminFee: 0,
  expenseRate: 0, quotaShare: 0, stopLoss: false, investmentYield: 0, openingCapital: 5e6,
  reserveRatio: 0, premiumCapitalRate: 0.01, reserveCapitalRate: 0, creditCapitalRate: 0,
  operationalCapitalRate: 0.001, capitalBuffer: 0, profitShareRate: 1, dividendRule: 'capital-test'
};

test('one-year premium waterfall reconciles to the rand against a hand calculation', () => {
  const [y1] = M.projectCell(HAND, flat(0.6));
  // Premium R100m less commission 20% (R20m), fees 3% + R1m (R4m), ceded premium R20m
  // net of 30% ceding commission (R14m), claims 60% (R60m), quota-share recoveries
  // 20% of claims (R12m), investment income 5% of opening assets R10m (R0.5m), expenses 5% (R5m).
  near(y1.gwp, 100e6);
  near(y1.commission, 20e6);
  near(y1.insurerFees, 4e6);
  near(y1.reinsurancePremium, 14e6);
  near(y1.grossClaims, 60e6);
  near(y1.reinsuranceRecoveries, 12e6);
  near(y1.investmentIncome, 0.5e6);
  near(y1.expenses, 5e6);
  near(y1.profit, 100e6 - 20e6 - 4e6 - 14e6 - 60e6 + 12e6 + 0.5e6 - 5e6); // R9.5m
  near(y1.profit, 9.5e6);
});

test('hand-computed capital, reserves, profit share and capital ratio for year 1', () => {
  const [y1] = M.projectCell(HAND, flat(0.6));
  near(y1.reserves, 12e6); // 25% of net claims R48m
  // Required capital: 15% x net premium R80m + 10% x reserves + 5% x ceded R20m + 2% x GWP.
  near(y1.requiredCapital, 12e6 + 1.2e6 + 1e6 + 2e6);
  near(y1.targetCapital, 16.2e6 * 1.2);
  // Equity before profit share R19.5m; only R0.06m sits above required capital + 20% buffer.
  near(y1.dividend, 0.06e6);
  near(y1.closingEquity, 19.44e6);
  near(y1.capitalRatio, 1.2);
  near(y1.assets, 19.44e6 + 12e6);
  near(y1.insurerNetFee, 4e6 - 1e6); // fees R4m less 1% hosting cost
});

test('year 2 growth, investment income on opening assets and release test', () => {
  const [, y2] = M.projectCell({ ...HAND, premiumGrowth: 0.1 }, flat(0.6));
  near(y2.gwp, 110e6);
  near(y2.investmentIncome, 0.05 * (19.44e6 + 12e6)); // opening cell assets, not closing
  near(y2.profit, 11.572e6);
  near(y2.requiredCapital, 13.2e6 + 1.32e6 + 1.1e6 + 2.2e6);
  // Equity before profit share R31.012m exceeds target R21.384m by R9.628m, so the
  // 80% profit-share offer (R9.2576m) is the binding limit.
  near(y2.dividend, 0.8 * 11.572e6);
  near(y2.closingEquity, 31.012e6 - 0.8 * 11.572e6);
  near(y2.capitalReleased, 0); // requirement grew, so nothing released
});

test('waterfall identity and capital roll-forward hold for every preset and path', () => {
  const check = (rows, p) => {
    let previousEquity = p.openingCapital;
    let previousAssets = p.openingCapital;
    let previousReserves = 0;
    for (const r of rows) {
      const identity = r.gwp - r.commission - r.insurerFees - r.reinsurancePremium - r.grossClaims +
        r.reinsuranceRecoveries + r.investmentIncome - r.expenses;
      near(r.profit, identity, 1e-4);
      near(r.openingEquity, previousEquity, 1e-4);
      near(r.closingEquity, r.openingEquity + r.profit + r.funding - r.deficitRecovery - r.dividend, 1e-4);
      near(r.assets, r.closingEquity + r.reserves, 1e-4);
      near(r.assets - previousAssets,
        r.profit + (r.reserves - previousReserves) + r.funding - r.deficitRecovery - r.dividend, 1e-4);
      assert.ok(r.closingEquity >= -1e-9, 'cell capital is never negative after insurer funding');
      previousEquity = r.closingEquity;
      previousAssets = r.assets;
      previousReserves = r.reserves;
    }
  };
  for (const name of Object.keys(M.PRESETS)) {
    const p = M.applyPreset(name);
    check(M.projectCell(p), p);
    const shocks = M.generateShocks(7, 300, p.years);
    for (const path of shocks) check(M.projectCell(p, M.lossRatiosFromShocks(p, path)), p);
  }
});

test('stop-loss layer pays between attachment and exhaustion and costs a rate on line', () => {
  const layer = { ...BARE, stopLoss: true, stopLossAttach: 0.8, stopLossExhaust: 1.2, stopLossRateOnLine: 0.1 };
  const recovery = ratio => M.projectCell(layer, flat(ratio))[0].stopLossRecovery;
  near(recovery(0.7), 0);
  near(recovery(1.0), 20e6);
  near(recovery(1.5), 40e6); // capped at the R40m limit
  near(M.projectCell(layer, flat(1))[0].stopLossPremium, 4e6); // 10% of the R40m limit
  // With a 50% quota share the layer covers only the retained half of the portfolio.
  const shared = M.projectCell({ ...layer, quotaShare: 0.5 }, flat(1))[0];
  near(shared.stopLossPremium, 2e6);
  near(shared.stopLossRecovery, 10e6); // retained claims R50m less attachment R40m
});

test('deficit carry-forward: insurer funds a deficit and is repaid before any profit share', () => {
  const ratios = [1.08, 0.98, 0.9, 0.8, 0.8];
  const withClause = M.projectCell({ ...BARE, deficitCarryForward: true }, ratios);
  // Year 1: profit -R8m on R5m capital, so the insurer funds R3m.
  near(withClause[0].funding, 3e6);
  near(withClause[0].closingEquity, 0);
  near(withClause[0].deficitBalance, 3e6);
  // Year 2: profit R2m all goes to recovery; no profit share while R1m deficit remains.
  near(withClause[1].deficitRecovery, 2e6);
  near(withClause[1].deficitBalance, 1e6);
  near(withClause[1].dividend, 0);
  // Year 3: profit R10m clears R1m, then R9m is offered but only R7.9m exceeds required capital R1.1m.
  near(withClause[2].deficitRecovery, 1e6);
  near(withClause[2].deficitBalance, 0);
  near(withClause[2].dividend, 7.9e6);
  near(withClause[3].dividend, 20e6);
  const summary = M.summariseAccount(withClause, { ...BARE, deficitCarryForward: true });
  near(summary.grossFunding, 3e6);
  near(summary.retainedShortfall, 0); // fully recovered by the horizon

  // Without the clause the funding is a permanent insurer loss and profits are not netted off.
  const noClause = M.projectCell({ ...BARE, deficitCarryForward: false }, ratios);
  near(noClause[1].dividend, 0.9e6); // R2m equity less R1.1m required capital
  near(M.summariseAccount(noClause, { ...BARE, deficitCarryForward: false }).retainedShortfall, 3e6);
});

test('profit share is never paid while a deficit or capital shortfall exists', () => {
  const p = M.applyPreset('adverse', { lossRatioVolatility: 0.4 });
  let paid = 0;
  for (const path of M.generateShocks(11, 3000, p.years)) {
    for (const r of M.projectCell(p, M.lossRatiosFromShocks(p, path))) {
      if (r.dividend > 1e-9) {
        paid += 1;
        assert.equal(r.deficitBalance, 0);
        assert.ok(!r.capitalShortfall);
        assert.ok(r.closingEquity >= r.targetCapital - 1e-4, 'paid only from capital above required + buffer');
        assert.ok(r.dividend <= p.profitShareRate * r.profit + 1e-6);
      }
    }
  }
  assert.ok(paid > 0, 'the test must exercise some payments');
});

test('dividend rules: retain-all pays nothing, deficit-only ignores the capital buffer', () => {
  const retain = M.projectCell({ ...HAND, dividendRule: 'retain-all' }, flat(0.6));
  assert.ok(retain.every(r => r.dividend === 0));
  assert.ok(retain[1].closingEquity > retain[0].closingEquity);
  const deficitOnly = M.projectCell({ ...HAND, dividendRule: 'deficit-only' }, flat(0.6));
  near(deficitOnly[0].dividend, 0.8 * 9.5e6); // 80% of profit, capital test not applied
  const capitalTest = M.projectCell(HAND, flat(0.6));
  assert.ok(deficitOnly[0].dividend > capitalTest[0].dividend);
});

test('100% quota share removes the insurer claims risk', () => {
  const p = M.validateParams({ quotaShare: 1, lossRatioVolatility: 0.6 });
  const low = M.projectCell(p, flat(0.2));
  const high = M.projectCell(p, flat(1.4));
  low.forEach((row, i) => {
    near(row.netClaims, 0);
    near(row.profit, high[i].profit);
    near(row.dividend, high[i].dividend);
  });
  const result = M.simulate(p, { paths: 2000, seed: 5 });
  assert.equal(result.meanGrossFunding, 0);
  assert.equal(result.meanRetainedShortfall, 0);
  assert.equal(result.probInsurerFunding, 0);
  near(result.sdDividends, 0, 1e-3);
  // Whereas retaining the claims under the same volatility leaves a funding exposure.
  assert.ok(M.simulate({ ...p, quotaShare: 0 }, { paths: 2000, seed: 5 }).meanGrossFunding > 0);
});

test('more quota share lowers the expected funding the insurer must provide', () => {
  const adverse = M.applyPreset('adverse');
  const funding = share => M.simulate({ ...adverse, quotaShare: share }, { paths: 4000, seed: 3 }).meanGrossFunding;
  const [none, half, full] = [0, 0.5, 1].map(funding);
  assert.ok(none > half && half > full, `${none} > ${half} > ${full}`);
  assert.equal(full, 0);
});

test('structure comparison: clause lowers net retained shortfall; 100% quota share removes it', () => {
  const rows = M.compareStructures(M.applyPreset('adverse'), { paths: 3000, seed: 9 });
  const by = label => rows.find(r => r.label === label);
  const noClause = by('No reinsurance, no deficit clause');
  const clause = by('No reinsurance, deficit clause');
  assert.ok(clause.meanRetainedShortfall < noClause.meanRetainedShortfall);
  assert.ok(by('Quota share 30%, deficit clause').meanRetainedShortfall < clause.meanRetainedShortfall);
  assert.equal(by('Quota share 100%, deficit clause').meanRetainedShortfall, 0);
  assert.equal(rows[rows.length - 1].label, 'Current settings');
  // Current settings reproduce a stand-alone simulation with the same seed.
  const alone = M.simulate(M.applyPreset('adverse'), { paths: 3000, seed: 9 });
  assert.equal(rows[rows.length - 1].meanDividends, alone.meanDividends);
});

test('seeded generator is deterministic and standard normal', () => {
  const a = M.createRng(42), b = M.createRng(42), c = M.createRng(43);
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.notDeepEqual(first, [c(), c(), c()]);
  assert.ok(first.every(u => u >= 0 && u < 1));
  assert.deepEqual(M.generateShocks(1, 20, 6), M.generateShocks(1, 20, 6));
  const flatShocks = M.generateShocks(1, 4000, 10).flatMap(path => Array.from(path));
  const m = mean(flatShocks);
  const sd = Math.sqrt(mean(flatShocks.map(z => (z - m) ** 2)));
  near(m, 0, 0.03);
  near(sd, 1, 0.02);
});

test('simulation is reproducible by seed and responds to a new seed', () => {
  const p = M.applyPreset('baseline');
  const first = M.simulate(p, { paths: 5000, seed: 99 });
  assert.deepEqual(M.simulate(p, { paths: 5000, seed: 99 }), first);
  assert.notEqual(M.simulate(p, { paths: 5000, seed: 100 }).meanDividends, first.meanDividends);
  assert.equal(M.simulate(p).paths, 5000); // default run has at least 5,000 paths
});

test('loss ratio shocks are mean-preserving lognormal with the stated CV and persistence', () => {
  const p = M.validateParams({ lossRatioVolatility: 0.3, yearCorrelation: 0.4 });
  const ratios = M.generateShocks(21, 30000, p.years).map(path => M.lossRatiosFromShocks(p, path));
  const year1 = ratios.map(r => r[0]);
  const m = mean(year1);
  const cv = Math.sqrt(mean(year1.map(v => (v - m) ** 2))) / m;
  near(m, p.expectedLossRatio, 0.005);
  near(cv, 0.3, 0.015);
  const logs = ratios.map(r => [Math.log(r[2]), Math.log(r[3])]);
  const [ma, mb] = [mean(logs.map(l => l[0])), mean(logs.map(l => l[1]))];
  const covariance = mean(logs.map(([x, y]) => (x - ma) * (y - mb)));
  const correlation = covariance / Math.sqrt(mean(logs.map(([x]) => (x - ma) ** 2)) * mean(logs.map(([, y]) => (y - mb) ** 2)));
  near(correlation, 0.4, 0.03);
  // Zero volatility is deterministic.
  const still = M.validateParams({ lossRatioVolatility: 0 });
  assert.deepEqual(M.lossRatiosFromShocks(still, [3, -2, 1, 0, 1, 1, 1]), Array(7).fill(still.expectedLossRatio));
});

test('adverse-year preset shocks only the chosen year', () => {
  const p = M.applyPreset('adverse');
  const expected = M.expectedLossRatios(p);
  near(expected[2], 0.55 * 1.6);
  expected.forEach((v, i) => { if (i !== 2) near(v, 0.55); });
});

test('higher expected loss ratio lowers profit share (deterministic and simulated)', () => {
  const deterministic = [0.5, 0.55, 0.6, 0.65].map(elr =>
    M.summariseAccount(M.projectCell({ expectedLossRatio: elr }), { expectedLossRatio: elr }).dividends);
  for (let i = 1; i < deterministic.length; i += 1) assert.ok(deterministic[i] < deterministic[i - 1]);
  const simulated = [0.5, 0.6, 0.7].map(elr =>
    M.simulate({ expectedLossRatio: elr }, { paths: 3000, seed: 4 }).meanDividends);
  assert.ok(simulated[0] > simulated[1] && simulated[1] > simulated[2]);
});

test('other monotonic sensitivities: fees, commission, volatility and capital strain', () => {
  const profit = overrides => M.summariseAccount(M.projectCell(overrides), overrides).profit;
  assert.ok(profit({ commissionRate: 0.3 }) < profit({ commissionRate: 0.2 }));
  assert.ok(profit({ frontingFeeRate: 0.08 }) < profit({ frontingFeeRate: 0.04 }));
  assert.ok(profit({ cedingCommissionRate: 0.45 }) > profit({ cedingCommissionRate: 0.3 }));
  const risk = vol => M.simulate({ lossRatioVolatility: vol }, { paths: 3000, seed: 8 }).probCapitalShortfall;
  assert.ok(risk(0.3) > risk(0.05));
  const strain = rate => M.simulate({ premiumCapitalRate: rate }, { paths: 3000, seed: 8 }).probCapitalShortfall;
  assert.ok(strain(0.1) <= strain(0.3));
});

test('run-off releases required capital equal to the fall in the requirement', () => {
  const p = M.applyPreset('runoff');
  const rows = M.projectCell(p);
  assert.equal(rows[0].capitalReleased, 0);
  rows.slice(1).forEach((r, i) => near(r.capitalReleased, rows[i].requiredCapital - r.requiredCapital, 1e-4));
  const summary = M.summariseAccount(rows, p);
  near(summary.capitalReleased, rows[0].requiredCapital - rows[rows.length - 1].requiredCapital, 1e-4);
  assert.ok(summary.capitalReleased > 0);
  assert.equal(M.summariseAccount(M.projectCell({}), {}).capitalReleased, 0); // growing book
});

test('summary metrics: owner ROC, insurer fee income and capital ratio fan', () => {
  const rows = M.projectCell(HAND, flat(0.6));
  const summary = M.summariseAccount(rows, HAND);
  near(summary.ownerROC, rows.reduce((s, r) => s + r.dividend, 0) / rows.reduce((s, r) => s + r.openingEquity, 0), 1e-9);
  near(M.summariseAccount(M.projectCell({}), {}).insurerNetFee,
    M.projectCell({}).reduce((s, r) => s + 0.05 * r.gwp + 0.5e6 - 0.01 * r.gwp, 0), 1e-3);
  assert.equal(M.summariseAccount(M.projectCell({ openingCapital: 0, dividendRule: 'retain-all' }, flat(0.6)).slice(0, 1),
    { openingCapital: 0 }).ownerROC, null);
  const result = M.simulate({}, { paths: 1000, seed: 2 });
  assert.equal(result.capitalRatioByYear.length, 7);
  result.capitalRatioByYear.forEach(y => {
    assert.ok(y.p05 <= y.p50 && y.p50 <= y.p95);
    assert.ok(y.probShortfall >= 0 && y.probShortfall <= 1);
  });
  assert.ok(result.probCapitalShortfall >= Math.max(...result.capitalRatioByYear.map(y => y.probShortfall)));
  assert.ok(result.tvar95RetainedShortfall >= result.meanRetainedShortfall);
  assert.ok(result.p05Dividends <= result.p50Dividends && result.p50Dividends <= result.p95Dividends);
});

test('percentile, tail mean and histogram helpers match hand calculations', () => {
  near(M.percentile([1, 2, 3, 4, 5], 0.5), 3);
  near(M.percentile([1, 2, 3, 4, 5], 0.25), 2);
  near(M.percentile([10, 20], 0.5), 15);
  near(M.percentile([10, 20], 0), 10);
  near(M.percentile([10, 20], 1), 20);
  assert.throws(() => M.percentile([], 0.5));
  assert.throws(() => M.percentile([1], 1.5));
  near(M.tailMean([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.8), 9.5); // worst 20%: 9 and 10
  const h = M.histogram([0, 0, 2, 4, 4, 8], 4);
  near(h.nilShare, 2 / 6);
  assert.deepEqual(h.edges, [0, 2, 4, 6, 8]);
  assert.deepEqual(h.shares.map(s => Math.round(s * 6)), [0, 1, 2, 1]); // 2 -> [2,4), 4,4 -> [4,6), 8 -> last bin
  near(h.nilShare + h.shares.reduce((a, b) => a + b, 0), 1);
});

test('CSV export has a synthetic-data notice, header and one row per year', () => {
  const rows = M.projectCell({});
  const lines = M.accountToCsv(rows).split('\n');
  assert.match(lines[0], /^# Synthetic, illustrative/);
  assert.equal(lines[1], M.ACCOUNT_COLUMNS.join(','));
  assert.equal(lines.length, rows.length + 2);
  const header = lines[1].split(',');
  const first = lines[2].split(',');
  assert.equal(first.length, header.length);
  near(Number(first[header.indexOf('profit')]), rows[0].profit, 0.006);
  assert.equal(first[header.indexOf('year')], '1');
});

test('presets validate, baseline equals defaults, unknown preset fails', () => {
  assert.deepEqual(M.applyPreset('baseline'), { ...M.DEFAULTS });
  assert.ok(M.applyPreset('rapid').premiumGrowth > M.DEFAULTS.premiumGrowth);
  assert.ok(M.applyPreset('runoff').premiumGrowth < 0);
  assert.throws(() => M.applyPreset('nonexistent'), /Unknown preset/);
});

test('invalid inputs are rejected with clear errors', () => {
  const bad = [
    { years: 4 }, { years: 11 }, { years: 7.5 }, { years: NaN }, { initialPremium: '50' },
    { initialPremium: -1 }, { quotaShare: 1.2 }, { quotaShare: -0.1 }, { expectedLossRatio: 0 },
    { lossRatioVolatility: -0.1 }, { yearCorrelation: 0.95 }, { premiumGrowth: -1 },
    { dividendRule: 'always' }, { adverseYear: 8 }, { adverseYear: 1.5 },
    { stopLossAttach: 1.3, stopLossExhaust: 1.2 }, { stopLoss: 'yes' }, { deficitCarryForward: 1 },
    { capitalBuffer: Infinity }, { openingCapital: -5 }
  ];
  for (const overrides of bad) assert.throws(() => M.validateParams(overrides), Error, JSON.stringify(overrides));
  assert.throws(() => M.projectCell({}, [0.5, 0.5]), /lossRatios/);
  assert.throws(() => M.projectCell({}, flat(-0.1)), /lossRatios/);
  assert.throws(() => M.simulate({}, { paths: 10 }), /paths/);
  assert.throws(() => M.simulate({}, { paths: 5000.5 }), /paths/);
  assert.throws(() => M.simulate({}, { paths: 5000, seed: -1 }), /seed/);
  assert.throws(() => M.createRng(1.5), /seed/);
  assert.throws(() => M.generateShocks(1, 0, 5), /paths/);
  assert.doesNotThrow(() => M.validateParams({ years: 5, quotaShare: 0 }));
  assert.doesNotThrow(() => M.validateParams({ years: 10, quotaShare: 1 }));
});
