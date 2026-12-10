import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../assets/sam-capital/model.js');
const D = require('../assets/sam-capital/data.js');

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
const pair = rho => [[1, rho], [rho, 1]];
const sum = values => values.reduce((a, b) => a + b, 0);

// Small hand-checkable configuration: module A (two sub-risks, rho 0) and module B (one risk).
function smallConfig() {
  return {
    modules: [
      {id: 'a', name: 'Module A', risks: [{id: 'a1', name: 'A1', charge: 300}, {id: 'a2', name: 'A2', charge: 400}], corr: pair(0)},
      {id: 'b', name: 'Module B', risks: [{id: 'b1', name: 'B1', charge: 120}], corr: [[1]]}
    ],
    moduleCorr: pair(0.5), operational: 50, lacRate: 0.1
  };
}

test('square-root formula matches hand calculations for rho = 1, 0, -1 and 0.5', () => {
  near(M.aggregate([300, 400], pair(1)), 700);
  near(M.aggregate([300, 400], pair(0)), 500);
  near(M.aggregate([300, 400], pair(-1)), 100);
  near(M.aggregate([300, 400], pair(0.5)), Math.sqrt(370000));
});

test('three-risk aggregation matches a hand-computed quadratic form', () => {
  const corr = [[1, 0.5, 0], [0.5, 1, -0.5], [0, -0.5, 1]];
  // 100^2 + 200^2 + 300^2 + 2(0.5*100*200 + 0*100*300 - 0.5*200*300) = 140000 - 40000
  near(M.aggregate([100, 200, 300], corr), Math.sqrt(100000));
});

test('Euler allocation matches hand values and sums exactly to the aggregate', () => {
  const independent = M.allocate([300, 400], pair(0));
  near(independent.contributions[0], 180);
  near(independent.contributions[1], 320);
  near(independent.marginals[0], 0.6);
  const config = D.defaultConfig();
  const result = M.computeScr(config);
  near(sum(result.modules.map(m => m.bscrContribution)), result.bscr);
  result.modules.forEach(module => {
    near(sum(module.risks.map(r => r.contributionToModule)), module.scr);
    near(sum(module.risks.map(r => r.contribution)), module.bscrContribution);
    module.risks.forEach(risk => assert.ok(risk.contribution <= risk.charge + 1e-9, 'diversified contribution cannot exceed the stand-alone charge'));
  });
  near(sum(result.modules.flatMap(m => m.risks.map(r => r.contribution))), result.bscr);
  assert.deepEqual(M.allocate([0, 0], pair(0.5)).contributions, [0, 0]);
});

test('two-level SCR reconciles with an independent hand calculation', () => {
  const result = M.computeScr(smallConfig());
  near(result.modules[0].scr, 500);
  near(result.modules[1].scr, 120);
  near(result.bscr, Math.sqrt(500 ** 2 + 120 ** 2 + 2 * 0.5 * 500 * 120));
  near(result.lac, 0.1 * (result.bscr + 50));
  near(result.scr, 0.9 * (Math.sqrt(324400) + 50));
  near(result.sumCharges, 820);
  near(result.diversification.within, 700 - 500);
  near(result.diversification.total, 820 - Math.sqrt(324400));
});

test('waterfall reconciles from the sum of stand-alone charges to the SCR', () => {
  const result = M.computeScr(D.defaultConfig(), {mode: 'scalar', factor: 1.3, scope: 'both'});
  let running = result.waterfall[0].value;
  near(running, result.sumCharges);
  result.waterfall.slice(1).forEach(step => {
    if (step.kind === 'delta') running += step.value;
    else near(step.value, running, 1e-7); // subtotals must equal the running total
  });
  near(result.waterfall[6].value, result.scr);
});

test('diversified aggregate never exceeds the sum of stand-alone charges (random valid matrices)', () => {
  const rng = M.createRng(7);
  for (let trial = 0; trial < 60; trial++) {
    const size = 2 + (trial % 5);
    // Gram matrix of unit vectors is a valid correlation matrix.
    const vectors = Array.from({length: size}, () => {
      const v = Array.from({length: 3}, () => rng.normal());
      const norm = Math.hypot(...v);
      return v.map(x => x / norm);
    });
    const corr = vectors.map(a => vectors.map(b => a.reduce((s, x, k) => s + x * b[k], 0)));
    for (let i = 0; i < size; i++) corr[i][i] = 1;
    assert.deepEqual(M.correlationIssues(corr), []);
    const charges = Array.from({length: size}, () => 100 * rng.uniform());
    const total = M.aggregate(charges, corr);
    assert.ok(total <= sum(charges) + 1e-9);
    near(sum(M.allocate(charges, corr).contributions), total, 1e-9);
  }
});

test('correlation validation accepts valid and rejects invalid matrices with helpful messages', () => {
  assert.deepEqual(M.correlationIssues(pair(0.3)), []);
  assert.deepEqual(M.correlationIssues(pair(1)), []);
  assert.deepEqual(M.correlationIssues(pair(-1)), []);
  D.defaults.modules.forEach(module => assert.deepEqual(M.correlationIssues(module.corr), []));
  assert.deepEqual(M.correlationIssues(D.defaults.moduleCorr), []);
  const inconsistent = [[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]];
  assert.match(M.correlationIssues(inconsistent)[0], /not positive semi-definite/);
  assert.match(M.correlationIssues([[1, 0.3], [0.2, 1]])[0], /not symmetric/);
  assert.match(M.correlationIssues([[1.1, 0], [0, 1]])[0], /must equal 1/);
  assert.match(M.correlationIssues([[1, 1.2], [1.2, 1]])[0], /outside \[-1, 1\]/);
  assert.match(M.correlationIssues([[1, 0, 0], [0, 1, 0]])[0], /square/);
  assert.match(M.correlationIssues([[1, Number.NaN], [Number.NaN, 1]])[0], /finite/);
  assert.throws(() => M.assertCorrelation(inconsistent, 'Test matrix'), /Test matrix: .*positive semi-definite/);
  assert.throws(() => M.aggregate([1, 2, 3], inconsistent), /positive semi-definite/);
});

test('Cholesky factor reproduces the matrix, including singular rho = +/-1 cases', () => {
  const corr = D.defaults.modules[0].corr;
  const factor = M.cholesky(corr);
  corr.forEach((row, i) => row.forEach((value, j) => near(sum(factor[i].map((x, k) => x * factor[j][k])), value, 1e-10)));
  assert.deepEqual(M.cholesky(pair(-1)), [[1, 0], [-1, 0]]);
  const ones = [[1, 1, 1], [1, 1, 1], [1, 1, 1]];
  const singular = M.cholesky(ones);
  near(sum(singular[2].map((x, k) => x * singular[1][k])), 1, 1e-12);
  assert.throws(() => M.cholesky([[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]]));
});

test('repair shrinks towards the identity by the analytically smallest amount', () => {
  // Equicorrelation r has eigenvalues 1 + 2r (once) and 1 - r. For r = -0.9 the minimum is -0.8,
  // so shrinkage needs lambda = 0.8 / 1.8 = 4/9.
  const equi = [[1, -0.9, -0.9], [-0.9, 1, -0.9], [-0.9, -0.9, 1]];
  const repaired = M.repairCorrelation(equi);
  near(repaired.lambda, 4 / 9, 1e-6);
  assert.deepEqual(M.correlationIssues(repaired.matrix), []);
  near(repaired.matrix[0][1], -0.9 * (1 - repaired.lambda), 1e-12);
  const valid = M.repairCorrelation(pair(0.4));
  assert.equal(valid.lambda, 0);
  assert.deepEqual(valid.matrix, pair(0.4));
  // Asymmetric, out-of-range and bad-diagonal input is also made valid.
  const messy = M.repairCorrelation([[2, 1.5], [0.5, 0.9]]);
  assert.deepEqual(M.correlationIssues(messy.matrix), []);
  assert.throws(() => M.repairCorrelation([[1, 'x'], [0, 1]]), /finite/);
});

test('stress options: rho = 1 removes all diversification, scalar 0 gives independence, scalar 1 is neutral', () => {
  const config = D.defaultConfig();
  const base = M.computeScr(config);
  const worst = M.computeScr(config, {mode: 'uniform', rho: 1, scope: 'both'});
  near(worst.bscr, worst.sumCharges, 1e-8);
  near(worst.diversification.total, 0, 1e-8);
  const modulesOnly = M.computeScr(config, {mode: 'uniform', rho: 1, scope: 'modules'});
  near(modulesOnly.bscr, modulesOnly.sumModuleScr, 1e-8);
  near(modulesOnly.sumModuleScr, base.sumModuleScr, 1e-8);
  const neutral = M.computeScr(config, {mode: 'scalar', factor: 1, scope: 'both'});
  near(neutral.bscr, base.bscr, 1e-9);
  const independent = M.computeScr(config, {mode: 'scalar', factor: 0, scope: 'both'});
  const rootSumSquares = Math.sqrt(sum(config.modules.map(m => sum(m.risks.map(r => r.charge ** 2)))));
  near(independent.bscr, rootSumSquares, 1e-8);
  const harsh = M.computeScr(config, {mode: 'scalar', factor: 3, scope: 'both'});
  assert.ok(harsh.bscr > base.bscr && harsh.bscr <= harsh.sumCharges + 1e-9);
  assert.ok(harsh.repairs.length > 0, 'capping correlations at 1 can break PSD and must be reported when repaired');
  assert.throws(() => M.computeScr(config, {mode: 'uniform', rho: -0.9, scope: 'both'}), /positive semi-definite/);
  assert.throws(() => M.computeScr(config, {mode: 'scalar', factor: -1}), /non-negative/);
  assert.throws(() => M.computeScr(config, {mode: 'shock'}), /Unknown stress mode/);
});

test('diversification erosion rises monotonically with a uniform stress correlation', () => {
  const rows = M.erosionTable(D.defaultConfig(), [0, 0.25, 0.5, 0.75, 1].map(rho => ({label: `rho ${rho}`, stress: {mode: 'uniform', rho, scope: 'both'}})));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].bscr > rows[i - 1].bscr);
  near(rows[4].fraction, 0, 1e-9);
});

test('normal quantile and Student-t CDF agree with known values', () => {
  near(M.normalQuantile(0.975), 1.959963984540054, 1e-7);
  near(M.normalQuantile(0.5), 0, 1e-9);
  near(M.normalQuantile(0.995), 2.5758293035489004, 1e-7);
  near(M.normalQuantile(0.1), -M.normalQuantile(0.9), 1e-9);
  near(M.normalQuantile(1e-6), -4.753424308822899, 1e-6);
  assert.throws(() => M.normalQuantile(1), RangeError);
  // nu = 1 is the Cauchy law and nu = 2 has a closed form.
  [-3, -0.4, 0, 1.7].forEach(t => {
    near(M.studentTCdf(t, 1), 0.5 + Math.atan(t) / Math.PI, 1e-12);
    near(M.studentTCdf(t, 2), 0.5 + t / (2 * Math.sqrt(2 + t * t)), 1e-12);
  });
  near(M.studentTCdf(2.7764451052, 4), 0.975, 1e-8);
  near(M.studentTCdf(0, 4), 0.5, 1e-12);
  assert.throws(() => M.studentTCdf(1, 0.5), RangeError);
  near(M.studentTToNormal(M.normalQuantile(0.3), 1000) , M.normalQuantile(0.3), 0.02);
  assert.equal(M.studentTToNormal(0, 4), 0);
  assert.ok(M.studentTToNormal(-1e6, 4) < -5);
});

test('t-copula tail dependence has the closed forms for rho = 1, nu = 1 and monotonicity', () => {
  near(M.tailDependence(1, 4), 1, 1e-12);
  // nu = 1, rho = 0: 2 F_2(-sqrt(2)) = 1 - 1/sqrt(2).
  near(M.tailDependence(0, 1), 1 - 1 / Math.sqrt(2), 1e-12);
  near(M.tailDependence(-1, 4), 0, 1e-12);
  assert.ok(M.tailDependence(0.5, 4) > M.tailDependence(0.25, 4));
  assert.ok(M.tailDependence(0.5, 4) > M.tailDependence(0.5, 10));
  assert.throws(() => M.tailDependence(1.5, 4), RangeError);
});

test('seeded PRNG is deterministic, validated and has the right moments', () => {
  const a = M.createRng(123);
  const b = M.createRng(123);
  const draws = Array.from({length: 20}, () => [a.uniform(), a.normal()]);
  assert.deepEqual(draws, Array.from({length: 20}, () => [b.uniform(), b.normal()]));
  assert.notDeepEqual(M.createRng(124).uniform(), M.createRng(123).uniform());
  assert.throws(() => M.createRng(-1), RangeError);
  assert.throws(() => M.createRng(1.5), RangeError);
  const rng = M.createRng(99);
  const n = 200000;
  const u = Array.from({length: n}, () => rng.uniform());
  near(sum(u) / n, 0.5, 0.005);
  assert.ok(u.every(x => x >= 0 && x < 1));
  const z = Array.from({length: n}, () => rng.normal());
  near(sum(z) / n, 0, 0.01);
  near(sum(z.map(x => x * x)) / n, 1, 0.02);
  const chi = Array.from({length: n}, () => rng.chiSquare(4));
  near(sum(chi) / n, 4, 0.04);
  near(sum(chi.map(x => (x - 4) ** 2)) / n, 8, 0.2);
  const small = Array.from({length: n}, () => rng.gamma(0.5));
  near(sum(small) / n, 0.5, 0.01);
});

test('marginals are calibrated so their 99.5% quantile equals the stand-alone charge', () => {
  near(M.makeMarginal('normal', 800, 0)(M.Z_CONFIDENCE), 800, 1e-9);
  near(M.makeMarginal('lognormal', 800, 0.6)(M.Z_CONFIDENCE), 800, 1e-9);
  assert.equal(M.makeMarginal('lognormal', 0, 0.6)(1), 0);
  assert.throws(() => M.makeMarginal('lognormal', 1, 0), RangeError);
  assert.throws(() => M.makeMarginal('gamma', 1, 0.5), RangeError);
  // The lognormal marginal is mean zero: check by simulation of a single risk.
  const result = M.runSimulation({charges: [500], corr: [[1]], count: 200000, seed: 5, marginal: 'lognormal', sigma: 0.5});
  near(result.gaussian.mean, 0, 3);
  near(result.gaussian.var / 500, 1, 0.04);
});

test('Gaussian-copula Monte Carlo VaR agrees with the square-root formula (200k simulations)', () => {
  const config = D.defaultConfig();
  const scr = M.computeScr(config);
  const result = M.runSimulation({charges: scr.modules.map(m => m.scr), corr: config.moduleCorr, count: 200000, seed: 20240601, nu: 4});
  near(result.formula, scr.bscr, 1e-9);
  assert.ok(Math.abs(result.gaussian.gapFraction) < 0.015, `gap ${result.gaussian.gapFraction}`);
  assert.ok(Math.abs(result.gaussian.gapInStandardErrors) < 3);
  // Standard error agrees with the asymptotic formula for a normal aggregate: sqrt(p(1-p)/n) * sigma / phi(z).
  const sigma = result.formula / M.Z_CONFIDENCE;
  const density = Math.exp(-(M.Z_CONFIDENCE ** 2) / 2) / Math.sqrt(2 * Math.PI) / sigma;
  near(result.gaussian.standardError / (Math.sqrt(0.005 * 0.995 / 200000) / density), 1, 0.35);
  assert.ok(result.gaussian.ci95[0] < result.gaussian.var && result.gaussian.var < result.gaussian.ci95[1]);
  near(result.gaussian.mean / result.formula, 0, 0.01);
});

test('Gaussian-copula check also holds at rho = 1 (singular matrix) and rho = 0', () => {
  const comonotone = M.runSimulation({charges: [300, 400], corr: pair(1), count: 100000, seed: 3});
  assert.ok(Math.abs(comonotone.gaussian.var / 700 - 1) < 0.02);
  const independent = M.runSimulation({charges: [300, 400], corr: pair(0), count: 100000, seed: 3});
  assert.ok(Math.abs(independent.gaussian.var / 500 - 1) < 0.02);
});

test('t-copula VaR exceeds the Gaussian VaR and the t-copula preserves marginals', () => {
  const config = D.defaultConfig();
  const charges = M.computeScr(config).modules.map(m => m.scr);
  const result = M.runSimulation({charges, corr: config.moduleCorr, count: 200000, seed: 11, nu: 4});
  assert.ok(result.student.var >= result.gaussian.var);
  assert.ok(result.student.gapFraction > 0.02, 'nu = 4 should show a material tail-dependence gap');
  const heavier = M.runSimulation({charges, corr: config.moduleCorr, count: 50000, seed: 11, nu: 3});
  assert.ok(heavier.student.var >= result.gaussian.var);
  const single = M.runSimulation({charges: [500], corr: [[1]], count: 200000, seed: 17, nu: 4});
  assert.ok(Math.abs(single.student.var / 500 - 1) < 0.03);
});

test('simulation is deterministic for a seed and independent of the chunk size', () => {
  const spec = {charges: [300, 400, 250], corr: [[1, 0.5, 0], [0.5, 1, 0.25], [0, 0.25, 1]], count: 20000, seed: 42, nu: 5};
  const one = M.runSimulation(spec, 20000);
  const two = M.runSimulation(spec, 3333);
  assert.equal(one.gaussian.var, two.gaussian.var);
  assert.equal(one.student.var, two.student.var);
  const other = M.runSimulation({...spec, seed: 43});
  assert.notEqual(other.gaussian.var, one.gaussian.var);
  const simulation = M.createSimulation(spec);
  assert.throws(() => simulation.finish(), /not finished/);
  near(simulation.step(5000), 0.25, 1e-12);
});

test('lognormal marginals break exact agreement with the formula, so the gap is reported', () => {
  const result = M.runSimulation({charges: [300, 400], corr: pair(0), count: 100000, seed: 8, marginal: 'lognormal', sigma: 0.8});
  assert.notEqual(result.gaussian.gap, 0);
  assert.ok(Math.abs(result.gaussian.gapInStandardErrors) > 2, 'skewed marginals should not agree with the normal-based formula');
});

test('quantile, standard error and histogram helpers match hand values', () => {
  const ten = Array.from({length: 10}, (_, i) => i + 1);
  assert.equal(M.quantileSorted(ten, 0.95), 10);
  assert.equal(M.quantileSorted(ten, 0.5), 5);
  assert.equal(M.quantileSorted(ten, 0.01), 1);
  assert.throws(() => M.quantileSorted([], 0.5), RangeError);
  // Uniform grid on (0, 1): density 1, so the SE of the p-quantile is sqrt(p(1-p)/n).
  const grid = Array.from({length: 10000}, (_, i) => (i + 0.5) / 10000);
  near(M.quantileStandardError(grid, 0.995), Math.sqrt(0.995 * 0.005 / 10000), 1e-6);
  const density = M.histogram([0.5, 1.5, 1.6, 2.5, 9], 0, 3, 3);
  assert.deepEqual(density, [1 / 5, 2 / 5, 1 / 5]);
  assert.throws(() => M.histogram([1], 1, 1, 3), RangeError);
});

test('solvency cover ratio, buffer and traffic lights', () => {
  const green = M.solvencyPosition(130, 100, 0.3);
  near(green.ratio, 1.3);
  assert.equal(green.band, 'green');
  near(green.surplus, 30);
  near(green.targetOwnFunds, 130);
  near(green.surplusOverTarget, 0);
  assert.equal(M.solvencyPosition(129, 100, 0.3).band, 'amber');
  assert.equal(M.solvencyPosition(100, 100, 0.3).band, 'amber');
  const red = M.solvencyPosition(99, 100, 0.3);
  assert.equal(red.band, 'red');
  near(red.surplus, -1);
  assert.throws(() => M.solvencyPosition(-1, 100), RangeError);
  assert.throws(() => M.solvencyPosition(100, 0), /positive/);
  assert.throws(() => M.solvencyPosition(100, 100, 3), RangeError);
});

test('input validation gives clear errors', () => {
  const config = D.defaultConfig();
  config.modules[0].risks[0].charge = -5;
  assert.throws(() => M.computeScr(config), /Market risk: charge 1 must be a finite number of at least zero/);
  config.modules[0].risks[0].charge = Number.NaN;
  assert.throws(() => M.computeScr(config), RangeError);
  const resized = D.defaultConfig();
  resized.modules[2].risks.pop();
  assert.throws(() => M.computeScr(resized), /correlation matrix size/);
  const badLac = D.defaultConfig();
  badLac.lacRate = 1.5;
  assert.throws(() => M.computeScr(badLac), /loss-absorbing/);
  const badOp = D.defaultConfig();
  badOp.operational = -1;
  assert.throws(() => M.computeScr(badOp), /operational/);
  const badModuleCorr = D.defaultConfig();
  badModuleCorr.moduleCorr[0][1] = 0.9;
  assert.throws(() => M.computeScr(badModuleCorr), /Module correlation matrix: .*symmetric/);
  assert.throws(() => M.computeScr({modules: []}), TypeError);
});

test('simulation parameters are validated', () => {
  const base = {charges: [300, 400], corr: pair(0.2), count: 5000, seed: 1};
  assert.throws(() => M.createSimulation({...base, count: 10}), /between 1,000 and 1,000,000/);
  assert.throws(() => M.createSimulation({...base, nu: 0.5}), /degrees of freedom/);
  assert.throws(() => M.createSimulation({...base, seed: -3}), /Seed/);
  assert.throws(() => M.createSimulation({...base, marginal: 'cauchy'}), /Unknown marginal/);
  assert.throws(() => M.createSimulation({...base, corr: [[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]], charges: [1, 1, 1]}), /positive semi-definite/);
  assert.throws(() => M.createSimulation({...base, charges: [300]}), /expected 2 capital charges/);
});

test('default synthetic inputs are internally valid and the headline SCR is stable', () => {
  const config = D.defaultConfig();
  const result = M.computeScr(config);
  near(result.sumCharges, 7120);
  near(result.bscr, 3651.58012, 1e-4);
  near(result.scr, 4001.58012, 1e-4);
  assert.ok(D.defaults.disclaimer.includes('Not official'));
  assert.equal(M.solvencyPosition(config.ownFunds, result.scr, config.managementBuffer).band, 'green');
});
