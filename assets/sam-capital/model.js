/*
 * SAM-style capital aggregation engine (illustrative standard-formula approach).
 *
 * Everything here is a teaching model: charges are one-year 99.5% stand-alone
 * losses supplied by the user (synthetic), aggregated with a square-root
 * correlation formula and cross-checked by seeded Monte Carlo. No regulatory
 * calibration is embedded. Amounts are unit-free numbers (the UI uses R million).
 */
(function (root) {
  'use strict';

  const CONFIDENCE = 0.995;
  const SYMMETRY_TOLERANCE = 1e-9;
  const PSD_TOLERANCE = 1e-8;

  const sum = values => values.reduce((total, value) => total + value, 0);
  const cloneMatrix = matrix => matrix.map(row => row.slice());
  const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

  // ---------------------------------------------------------------------------
  // Special functions: normal quantile, Student-t distribution, tail dependence
  // ---------------------------------------------------------------------------

  // Acklam's rational approximation of the standard normal quantile
  // (relative error below about 1.2e-9, ample for calibration and simulation).
  const ACKLAM_A = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const ACKLAM_B = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const ACKLAM_C = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const ACKLAM_D = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];

  function normalQuantile(p) {
    if (!(p > 0 && p < 1)) throw new RangeError('Probability must lie strictly between 0 and 1.');
    const lowerBreak = 0.02425;
    const tail = q => (((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q + ACKLAM_C[3]) * q + ACKLAM_C[4]) * q + ACKLAM_C[5]) /
      ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) * q + 1);
    if (p < lowerBreak) return tail(Math.sqrt(-2 * Math.log(p)));
    if (p > 1 - lowerBreak) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
    const q = p - 0.5;
    const r = q * q;
    return (((((ACKLAM_A[0] * r + ACKLAM_A[1]) * r + ACKLAM_A[2]) * r + ACKLAM_A[3]) * r + ACKLAM_A[4]) * r + ACKLAM_A[5]) * q /
      (((((ACKLAM_B[0] * r + ACKLAM_B[1]) * r + ACKLAM_B[2]) * r + ACKLAM_B[3]) * r + ACKLAM_B[4]) * r + 1);
  }

  const Z_CONFIDENCE = normalQuantile(CONFIDENCE);

  // Lanczos approximation (g = 7, n = 9) of ln Gamma(x) for x > 0.
  const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function logGamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
    const shifted = x - 1;
    let series = LANCZOS[0];
    for (let i = 1; i < LANCZOS.length; i++) series += LANCZOS[i] / (shifted + i);
    const t = shifted + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(series);
  }

  // Continued fraction for the incomplete beta function (modified Lentz).
  function betaContinuedFraction(a, b, x) {
    const tiny = 1e-300;
    const guard = value => (Math.abs(value) < tiny ? tiny : value);
    let c = 1;
    let d = 1 / guard(1 - (a + b) * x / (a + 1));
    let h = d;
    for (let m = 1; m <= 300; m++) {
      const m2 = 2 * m;
      let term = m * (b - m) * x / ((a - 1 + m2) * (a + m2));
      d = 1 / guard(1 + term * d);
      c = guard(1 + term / c);
      h *= d * c;
      term = -(a + m) * (a + b + m) * x / ((a + m2) * (a + 1 + m2));
      d = 1 / guard(1 + term * d);
      c = guard(1 + term / c);
      const change = d * c;
      h *= change;
      if (Math.abs(change - 1) < 1e-15) break;
    }
    return h;
  }

  // Regularised incomplete beta function I_x(a, b).
  function regularizedBeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2)
      ? front * betaContinuedFraction(a, b, x) / a
      : 1 - front * betaContinuedFraction(b, a, 1 - x) / b;
  }

  function assertDegrees(nu) {
    if (!isFiniteNumber(nu) || nu < 1) throw new RangeError('Student-t degrees of freedom must be a number of at least 1.');
  }

  // P(T < -|t|) for Student-t with nu degrees of freedom: 0.5 * I_{nu/(nu+t^2)}(nu/2, 1/2).
  function studentTTail(t, nu) {
    assertDegrees(nu);
    return 0.5 * regularizedBeta(nu / (nu + t * t), nu / 2, 0.5);
  }

  function studentTCdf(t, nu) {
    const tail = studentTTail(t, nu);
    return t < 0 ? tail : 1 - tail;
  }

  // Phi^{-1}(F_nu(t)): maps a t-distributed value to the standard normal with the
  // same probability. Works from the small tail probability to avoid 1 - epsilon loss.
  function studentTToNormal(t, nu) {
    const tail = Math.max(studentTTail(t, nu), 1e-300);
    if (tail >= 0.5) return 0;
    const lowerTailQuantile = normalQuantile(tail);
    return t < 0 ? lowerTailQuantile : -lowerTailQuantile;
  }

  // Coefficient of (upper = lower) tail dependence of a bivariate t-copula:
  // lambda = 2 * F_{nu+1}( -sqrt((nu+1)(1-rho)/(1+rho)) ). A Gaussian copula has 0 for rho < 1.
  function tailDependence(rho, nu) {
    if (!isFiniteNumber(rho) || rho < -1 || rho > 1) throw new RangeError('Correlation must lie in [-1, 1].');
    assertDegrees(nu);
    const argument = Math.sqrt((nu + 1) * (1 - rho) / (1 + rho));
    return 2 * studentTTail(argument, nu + 1);
  }

  // ---------------------------------------------------------------------------
  // Seeded pseudo-random numbers (mulberry32 + Box-Muller + Marsaglia-Tsang)
  // ---------------------------------------------------------------------------

  function createRng(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) throw new RangeError('Seed must be an integer between 0 and 4294967295.');
    let state = seed >>> 0;
    let spare = null;

    // Uniform on [0, 1).
    function uniform() {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    function normal() {
      if (spare !== null) {
        const value = spare;
        spare = null;
        return value;
      }
      const radius = Math.sqrt(-2 * Math.log(1 - uniform()));
      const angle = 2 * Math.PI * uniform();
      spare = radius * Math.sin(angle);
      return radius * Math.cos(angle);
    }

    // Gamma(shape, scale 1); shapes below 1 use the boosting identity.
    function gamma(shape) {
      if (shape < 1) return gamma(shape + 1) * Math.pow(1 - uniform(), 1 / shape);
      const d = shape - 1 / 3;
      const c = 1 / Math.sqrt(9 * d);
      for (;;) {
        let x;
        let v;
        do {
          x = normal();
          v = 1 + c * x;
        } while (v <= 0);
        v = v * v * v;
        if (Math.log(1 - uniform()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
      }
    }

    const chiSquare = degrees => 2 * gamma(degrees / 2);
    return {uniform, normal, gamma, chiSquare};
  }

  // ---------------------------------------------------------------------------
  // Correlation matrices: validation, Cholesky, repair and stress
  // ---------------------------------------------------------------------------

  // Cholesky factorisation tolerant of positive semi-definite (singular) input.
  // A pivot within tolerance of zero produces a zero column; a clearly negative
  // pivot, or a non-zero entry below a zero pivot, proves the matrix is not PSD.
  function tryCholesky(matrix, tolerance) {
    const size = matrix.length;
    const factor = Array.from({length: size}, () => new Array(size).fill(0));
    for (let j = 0; j < size; j++) {
      let pivot = matrix[j][j];
      for (let k = 0; k < j; k++) pivot -= factor[j][k] * factor[j][k];
      if (pivot < -tolerance) return {failedRow: j, pivot};
      const diagonal = pivot <= tolerance ? 0 : Math.sqrt(pivot);
      factor[j][j] = diagonal;
      for (let i = j + 1; i < size; i++) {
        let entry = matrix[i][j];
        for (let k = 0; k < j; k++) entry -= factor[i][k] * factor[j][k];
        if (diagonal === 0) {
          if (Math.abs(entry) > tolerance) return {failedRow: j, pivot: -Math.abs(entry)};
        } else {
          factor[i][j] = entry / diagonal;
        }
      }
    }
    return {factor};
  }

  // List every problem with a candidate correlation matrix (empty array = valid).
  function correlationIssues(matrix) {
    if (!Array.isArray(matrix) || matrix.length === 0 || matrix.some(row => !Array.isArray(row) || row.length !== matrix.length)) {
      return ['The correlation matrix must be a non-empty square array.'];
    }
    if (matrix.some(row => row.some(value => !isFiniteNumber(value)))) return ['Every correlation must be a finite number.'];
    const issues = [];
    const size = matrix.length;
    for (let i = 0; i < size; i++) {
      if (Math.abs(matrix[i][i] - 1) > SYMMETRY_TOLERANCE) issues.push(`Diagonal entry ${i + 1} must equal 1 (found ${matrix[i][i]}).`);
      for (let j = i + 1; j < size; j++) {
        if (Math.abs(matrix[i][j] - matrix[j][i]) > SYMMETRY_TOLERANCE) issues.push(`Entries (${i + 1},${j + 1}) and (${j + 1},${i + 1}) differ, so the matrix is not symmetric.`);
      }
      for (let j = 0; j < size; j++) {
        if (Math.abs(matrix[i][j]) > 1 + SYMMETRY_TOLERANCE) issues.push(`Entry (${i + 1},${j + 1}) = ${matrix[i][j]} lies outside [-1, 1].`);
      }
    }
    if (issues.length === 0) {
      const result = tryCholesky(matrix, PSD_TOLERANCE);
      if (result.failedRow !== undefined) {
        issues.push(`The matrix is not positive semi-definite (elimination pivot ${result.pivot.toFixed(4)} at row ${result.failedRow + 1}): the correlations are mutually inconsistent. Repair it by shrinking towards the identity matrix.`);
      }
    }
    return issues;
  }

  function assertCorrelation(matrix, label = 'Correlation matrix') {
    const issues = correlationIssues(matrix);
    if (issues.length > 0) throw new Error(`${label}: ${issues.join(' ')}`);
  }

  // Lower-triangular factor L with L L^T = matrix, for a valid correlation matrix.
  function cholesky(matrix) {
    assertCorrelation(matrix);
    return tryCholesky(matrix, PSD_TOLERANCE).factor;
  }

  // Make a matrix usable: symmetrise, clamp to [-1, 1], force a unit diagonal, then
  // if still not PSD shrink towards identity, R' = (1 - lambda) R + lambda I, using
  // the smallest lambda (found by bisection) that passes the PSD check.
  function repairCorrelation(matrix) {
    if (!Array.isArray(matrix) || matrix.length === 0 || matrix.some(row => !Array.isArray(row) || row.length !== matrix.length || row.some(value => !isFiniteNumber(value)))) {
      throw new TypeError('Only a square matrix of finite numbers can be repaired.');
    }
    const size = matrix.length;
    const clamp = value => Math.min(1, Math.max(-1, value));
    const base = Array.from({length: size}, (_, i) => Array.from({length: size}, (_, j) => (i === j ? 1 : clamp((matrix[i][j] + matrix[j][i]) / 2))));
    const shrink = lambda => base.map((row, i) => row.map((value, j) => (i === j ? 1 : (1 - lambda) * value)));
    if (correlationIssues(base).length === 0) return {matrix: base, lambda: 0};
    let low = 0;
    let high = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (low + high) / 2;
      if (correlationIssues(shrink(mid)).length === 0) high = mid; else low = mid;
    }
    return {matrix: shrink(high), lambda: high};
  }

  // Correlation stress. 'scalar' multiplies every off-diagonal entry by `factor` (capped
  // at +/-1, then repaired if the result is not PSD); 'uniform' sets every off-diagonal to `rho`.
  function stressCorrelation(matrix, stress) {
    assertCorrelation(matrix);
    const unchanged = {matrix: cloneMatrix(matrix), repairLambda: 0};
    if (!stress || stress.mode === 'none') return unchanged;
    const size = matrix.length;
    if (stress.mode === 'scalar') {
      if (!isFiniteNumber(stress.factor) || stress.factor < 0) throw new RangeError('Correlation scalar must be a non-negative number.');
      const scaled = matrix.map((row, i) => row.map((value, j) => (i === j ? 1 : Math.min(1, Math.max(-1, value * stress.factor)))));
      const repaired = repairCorrelation(scaled);
      return {matrix: repaired.matrix, repairLambda: repaired.lambda};
    }
    if (stress.mode === 'uniform') {
      if (!isFiniteNumber(stress.rho) || stress.rho < -1 || stress.rho > 1) throw new RangeError('Stress correlation must lie in [-1, 1].');
      const flat = Array.from({length: size}, (_, i) => Array.from({length: size}, (_, j) => (i === j ? 1 : stress.rho)));
      assertCorrelation(flat, `A uniform correlation of ${stress.rho} across ${size} risks`);
      return {matrix: flat, repairLambda: 0};
    }
    throw new RangeError(`Unknown stress mode "${stress.mode}".`);
  }

  // ---------------------------------------------------------------------------
  // Square-root aggregation and Euler allocation
  // ---------------------------------------------------------------------------

  function assertCharges(charges, size, label) {
    if (!Array.isArray(charges) || charges.length !== size) throw new RangeError(`${label}: expected ${size} capital charges.`);
    charges.forEach((charge, i) => {
      if (!isFiniteNumber(charge) || charge < 0) throw new RangeError(`${label}: charge ${i + 1} must be a finite number of at least zero.`);
    });
  }

  // (R S)_i for each risk i.
  const correlationTimesCharges = (charges, corr) => corr.map(row => row.reduce((total, value, j) => total + value * charges[j], 0));

  // SCR = sqrt( sum_ij rho_ij S_i S_j ).
  function aggregate(charges, corr, label = 'Aggregation') {
    assertCorrelation(corr, `${label} correlation matrix`);
    assertCharges(charges, corr.length, label);
    const rs = correlationTimesCharges(charges, corr);
    return Math.sqrt(Math.max(0, charges.reduce((total, charge, i) => total + charge * rs[i], 0)));
  }

  // Euler (marginal) allocation: SCR is homogeneous of degree one in S, so
  // SCR = sum_i S_i * dSCR/dS_i with dSCR/dS_i = (R S)_i / SCR. Contributions add to SCR exactly.
  function allocate(charges, corr, label = 'Allocation') {
    const total = aggregate(charges, corr, label);
    const rs = correlationTimesCharges(charges, corr);
    const marginals = total > 0 ? rs.map(value => value / total) : rs.map(() => 0);
    const contributions = charges.map((charge, i) => charge * marginals[i]);
    return {total, contributions, marginals};
  }

  // ---------------------------------------------------------------------------
  // Two-level SCR
  // ---------------------------------------------------------------------------

  function assertConfig(config) {
    if (!config || !Array.isArray(config.modules) || config.modules.length === 0) throw new TypeError('The configuration needs at least one risk module.');
    config.modules.forEach(module => {
      if (!Array.isArray(module.risks) || module.risks.length === 0) throw new TypeError(`${module.name || 'A module'} needs at least one sub-risk.`);
      assertCharges(module.risks.map(risk => risk.charge), module.risks.length, module.name);
      assertCorrelation(module.corr, `${module.name} sub-risk correlation matrix`);
      if (module.corr.length !== module.risks.length) throw new RangeError(`${module.name}: the correlation matrix size must equal the number of sub-risks.`);
    });
    assertCorrelation(config.moduleCorr, 'Module correlation matrix');
    if (config.moduleCorr.length !== config.modules.length) throw new RangeError('The module correlation matrix size must equal the number of modules.');
    if (!isFiniteNumber(config.operational) || config.operational < 0) throw new RangeError('The operational charge must be a finite number of at least zero.');
    if (!isFiniteNumber(config.lacRate) || config.lacRate < 0 || config.lacRate > 1) throw new RangeError('The loss-absorbing capacity rate must lie between 0 and 1.');
  }

  // Effective matrix after stress; sub-risk matrices are only stressed when scope is 'both'.
  function effectiveMatrix(matrix, stress, level) {
    const stressed = stress && stress.mode !== 'none' && (level === 'module' || stress.scope !== 'modules');
    return stressed ? stressCorrelation(matrix, stress) : {matrix: cloneMatrix(matrix), repairLambda: 0};
  }

  // Aggregate sub-risks to modules, modules to BSCR, then SCR = BSCR + Op - LAC.
  function computeScr(config, stress = {mode: 'none'}) {
    assertConfig(config);
    const repairs = [];
    const moduleResults = config.modules.map(module => {
      const effective = effectiveMatrix(module.corr, stress, 'risk');
      if (effective.repairLambda > 0) repairs.push({level: module.name, lambda: effective.repairLambda});
      const charges = module.risks.map(risk => risk.charge);
      const allocation = allocate(charges, effective.matrix, module.name);
      const sumCharges = sum(charges);
      return {
        id: module.id, name: module.name, sumCharges, scr: allocation.total, corr: effective.matrix,
        withinDiversification: sumCharges - allocation.total,
        risks: module.risks.map((risk, i) => ({id: risk.id, name: risk.name, charge: risk.charge,
          contributionToModule: allocation.contributions[i], marginalInModule: allocation.marginals[i]}))
      };
    });

    const effectiveModuleCorr = effectiveMatrix(config.moduleCorr, stress, 'module');
    if (effectiveModuleCorr.repairLambda > 0) repairs.push({level: 'Between modules', lambda: effectiveModuleCorr.repairLambda});
    const moduleAllocation = allocate(moduleResults.map(module => module.scr), effectiveModuleCorr.matrix, 'Module aggregation');
    const bscr = moduleAllocation.total;

    // Chain rule keeps Euler additivity: each sub-risk takes its share of its module's BSCR contribution.
    moduleResults.forEach((module, m) => {
      module.bscrContribution = moduleAllocation.contributions[m];
      module.marginalInBscr = moduleAllocation.marginals[m];
      module.share = bscr > 0 ? module.bscrContribution / bscr : 0;
      module.risks.forEach(risk => {
        risk.contribution = module.scr > 0 ? module.bscrContribution * risk.contributionToModule / module.scr : 0;
        risk.marginal = module.marginalInBscr * risk.marginalInModule;
      });
    });

    const sumCharges = sum(moduleResults.map(module => module.sumCharges));
    const sumModuleScr = sum(moduleResults.map(module => module.scr));
    const lac = config.lacRate * (bscr + config.operational);
    const scr = bscr + config.operational - lac;
    const within = sumCharges - sumModuleScr;
    const between = sumModuleScr - bscr;
    return {
      modules: moduleResults, moduleCorr: effectiveModuleCorr.matrix, repairs,
      sumCharges, sumModuleScr, bscr, operational: config.operational, lac, scr,
      diversification: {within, between, total: within + between, fraction: sumCharges > 0 ? (within + between) / sumCharges : 0},
      waterfall: [
        {label: 'Sum of stand-alone charges', value: sumCharges, kind: 'total'},
        {label: 'Within-module diversification', value: -within, kind: 'delta'},
        {label: 'Between-module diversification', value: -between, kind: 'delta'},
        {label: 'BSCR', value: bscr, kind: 'total'},
        {label: 'Operational add-on', value: config.operational, kind: 'delta'},
        {label: 'Loss-absorbing capacity', value: -lac, kind: 'delta'},
        {label: 'SCR', value: scr, kind: 'total'}
      ]
    };
  }

  // Diversification erosion: recompute under a list of {label, stress} scenarios.
  function erosionTable(config, scenarios) {
    return scenarios.map(({label, stress}) => {
      const result = computeScr(config, stress);
      return {label, bscr: result.bscr, scr: result.scr, diversification: result.diversification.total, fraction: result.diversification.fraction};
    });
  }

  // ---------------------------------------------------------------------------
  // Own funds and solvency cover
  // ---------------------------------------------------------------------------

  // Illustrative traffic lights: red below 100% cover, amber inside the management
  // buffer (100% to 100% + buffer), green at or above the buffered target.
  function solvencyPosition(ownFunds, scr, managementBuffer = 0.3) {
    if (!isFiniteNumber(ownFunds) || ownFunds < 0) throw new RangeError('Eligible own funds must be a finite number of at least zero.');
    if (!isFiniteNumber(scr) || scr <= 0) throw new RangeError('The SCR must be positive to compute a cover ratio.');
    if (!isFiniteNumber(managementBuffer) || managementBuffer < 0 || managementBuffer > 2) throw new RangeError('The management buffer must lie between 0 and 2 (0%-200%).');
    const ratio = ownFunds / scr;
    const targetOwnFunds = scr * (1 + managementBuffer);
    const band = ratio < 1 ? 'red' : ratio < 1 + managementBuffer ? 'amber' : 'green';
    const labels = {red: 'Below the SCR', amber: 'Above the SCR but inside the management buffer', green: 'At or above the buffered target'};
    return {ratio, surplus: ownFunds - scr, targetOwnFunds, surplusOverTarget: ownFunds - targetOwnFunds, band, label: labels[band]};
  }

  // ---------------------------------------------------------------------------
  // Monte Carlo: Gaussian and Student-t copulas
  // ---------------------------------------------------------------------------

  // Mean-zero marginal loss as a function of a standard normal y whose 99.5% quantile equals the
  // stand-alone charge S. Normal: S/z * y. Lognormal: k (exp(sigma y - sigma^2/2) - 1), a skewed
  // alternative with k = S / (exp(sigma z - sigma^2/2) - 1) so that the 99.5% quantile is again S.
  function makeMarginal(kind, charge, sigma) {
    if (kind === 'normal') return y => charge / Z_CONFIDENCE * y;
    if (kind === 'lognormal') {
      if (!isFiniteNumber(sigma) || sigma <= 0 || sigma > 2) throw new RangeError('Lognormal sigma must lie in (0, 2].');
      const scale = charge / (Math.exp(sigma * Z_CONFIDENCE - sigma * sigma / 2) - 1);
      return y => scale * (Math.exp(sigma * y - sigma * sigma / 2) - 1);
    }
    throw new RangeError(`Unknown marginal "${kind}".`);
  }

  // Empirical quantile (inverse empirical CDF) of an ascending-sorted array.
  function quantileSorted(sorted, p) {
    if (sorted.length === 0) throw new RangeError('Cannot take a quantile of an empty sample.');
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  }

  // Standard error of a sample quantile: sqrt(p(1-p)/n) / f(q), with 1/f(q) = dq/dp
  // estimated from order statistics at p -/+ delta.
  function quantileStandardError(sorted, p) {
    const delta = Math.min(p, 1 - p) / 2;
    const slope = (quantileSorted(sorted, p + delta) - quantileSorted(sorted, p - delta)) / (2 * delta);
    return Math.sqrt(p * (1 - p) / sorted.length) * slope;
  }

  function summariseVar(sorted, formula) {
    const value = quantileSorted(sorted, CONFIDENCE);
    const standardError = quantileStandardError(sorted, CONFIDENCE);
    return {
      var: value, standardError, ci95: [value - 1.96 * standardError, value + 1.96 * standardError],
      gap: value - formula, gapFraction: formula > 0 ? (value - formula) / formula : 0,
      gapInStandardErrors: standardError > 0 ? (value - formula) / standardError : 0,
      mean: sorted.reduce((total, value) => total + value, 0) / sorted.length
    };
  }

  // Resumable simulation so the UI can process chunks and show progress. Each scenario draws
  // n independent normals and one chi-square, so results are identical whatever the chunk size.
  // Gaussian-copula losses use y = L e; t-copula losses use t = y sqrt(nu / chi2) mapped back to a
  // normal score with the same probability, so both share random numbers (common random numbers).
  function createSimulation(spec) {
    const {charges, corr, count, seed, marginal = 'normal', sigma = 0.5, nu = 4} = spec;
    if (!Number.isInteger(count) || count < 1000 || count > 1000000) throw new RangeError('The number of simulations must be an integer between 1,000 and 1,000,000.');
    assertDegrees(nu);
    const formula = aggregate(charges, corr, 'Simulation');
    const factor = cholesky(corr);
    const size = charges.length;
    const marginals = charges.map(charge => makeMarginal(marginal, charge, sigma));
    const rng = createRng(seed);
    const gaussianLoss = new Float64Array(count);
    const studentLoss = new Float64Array(count);
    const independent = new Array(size);
    let completed = 0;

    function step(chunk) {
      const end = Math.min(count, completed + chunk);
      for (; completed < end; completed++) {
        for (let i = 0; i < size; i++) independent[i] = rng.normal();
        const mixing = Math.sqrt(nu / rng.chiSquare(nu));
        let gaussianTotal = 0;
        let studentTotal = 0;
        for (let i = 0; i < size; i++) {
          let y = 0;
          for (let k = 0; k <= i; k++) y += factor[i][k] * independent[k];
          gaussianTotal += marginals[i](y);
          studentTotal += marginals[i](studentTToNormal(y * mixing, nu));
        }
        gaussianLoss[completed] = gaussianTotal;
        studentLoss[completed] = studentTotal;
      }
      return completed / count;
    }

    // Sorts the stored losses ascending (in place) and summarises the 99.5% VaR.
    function finish() {
      if (completed < count) throw new Error('The simulation has not finished.');
      gaussianLoss.sort();
      studentLoss.sort();
      return {
        count, seed, marginal, sigma, nu, formula,
        gaussian: summariseVar(gaussianLoss, formula),
        student: summariseVar(studentLoss, formula),
        losses: {gaussian: gaussianLoss, student: studentLoss}
      };
    }

    return {step, finish, get completed() { return completed; }, count};
  }

  function runSimulation(spec, chunk = 10000) {
    const simulation = createSimulation(spec);
    while (simulation.completed < simulation.count) simulation.step(chunk);
    return simulation.finish();
  }

  // Density histogram (area one over the full sample) on [low, high] with equal bins.
  function histogram(values, low, high, bins) {
    if (!(high > low) || !Number.isInteger(bins) || bins < 1) throw new RangeError('Histogram needs high > low and a positive integer bin count.');
    const counts = new Array(bins).fill(0);
    const width = (high - low) / bins;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value >= low && value < high) counts[Math.floor((value - low) / width)] += 1;
    }
    return counts.map(count => count / (values.length * width));
  }

  const api = {
    CONFIDENCE, Z_CONFIDENCE,
    normalQuantile, studentTCdf, studentTToNormal, tailDependence, logGamma, regularizedBeta,
    createRng, correlationIssues, assertCorrelation, cholesky, repairCorrelation, stressCorrelation,
    aggregate, allocate, computeScr, erosionTable, solvencyPosition,
    makeMarginal, quantileSorted, quantileStandardError, createSimulation, runSimulation, histogram
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SamCapital = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
