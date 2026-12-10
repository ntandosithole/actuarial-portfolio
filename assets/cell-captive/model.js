/*
 * Cell captive economics and capital release engine.
 *
 * A stylised annual cell account for a ring-fenced "cell" hosted by a licensed
 * insurer for a cell owner. Everything is SYNTHETIC and ILLUSTRATIVE: no
 * parameter is an official regulatory, company or market figure. Amounts are in
 * rand (ZAR). Tax is ignored. The same engine runs in the browser
 * (window.CellCaptiveModel) and in Node (require).
 */
(function (root) {
  'use strict';

  const DISCLAIMER = 'Synthetic, illustrative data only. Not regulatory, company or market figures; ' +
    'a simplification of real cell captive arrangements, which vary by contract.';

  const DIVIDEND_RULES = ['capital-test', 'deficit-only', 'retain-all'];

  // Baseline synthetic assumptions (rates are annual decimals; amounts in rand).
  const DEFAULTS = Object.freeze({
    years: 7,
    initialPremium: 50e6,          // year-1 gross written premium
    premiumGrowth: 0.08,           // GWP_t = GWP_1 (1 + g)^(t-1)
    expectedLossRatio: 0.55,       // expected gross claims / GWP
    lossRatioVolatility: 0.15,     // coefficient of variation of the annual loss ratio
    yearCorrelation: 0.30,         // AR(1) persistence of the systematic claims shock
    adverseYear: 0,                // 0 = none; otherwise the year (1..years) with a claims shock
    adverseMultiplier: 1.5,        // expected loss ratio multiplier in the adverse year
    commissionRate: 0.25,          // commission / binder fee to the cell owner, % of GWP
    frontingFeeRate: 0.05,         // insurer fronting / management fee, % of GWP
    fixedAdminFee: 0.5e6,          // insurer fixed administration fee per year
    expenseRate: 0.04,             // cell administration and claims-handling expenses, % of GWP
    quotaShare: 0.20,              // share of premium and claims ceded under quota share
    cedingCommissionRate: 0.35,    // reinsurer's commission to the cell, % of ceded premium
    stopLoss: false,               // optional aggregate excess-of-loss on the retained share
    stopLossAttach: 0.85,          // attachment, as a loss ratio of retained premium
    stopLossExhaust: 1.25,         // exhaustion, as a loss ratio of retained premium
    stopLossRateOnLine: 0.015,     // premium as % of the layer limit
    investmentYield: 0.065,        // earned on opening cell assets
    reserveRatio: 0.25,            // net outstanding claims reserve, % of net claims incurred
    premiumCapitalRate: 0.15,      // required capital: % of net retained premium
    reserveCapitalRate: 0.10,      // required capital: % of net reserves
    creditCapitalRate: 0.05,       // required capital: % of ceded premium (reinsurer default proxy)
    operationalCapitalRate: 0.02,  // required capital: % of GWP
    capitalBuffer: 0.30,           // management buffer above required capital
    openingCapital: 6e6,           // seed capital contributed by the cell owner
    profitShareRate: 0.80,         // share of distributable profit offered to the owner
    dividendRule: 'capital-test',  // see DIVIDEND_RULES
    deficitCarryForward: true,     // insurer-funded deficits are recovered from later profits
    insurerCostRate: 0.01,         // insurer's own cost of hosting the cell, % of GWP
    insurerCapitalRate: 0.04       // capital the insurer holds against the cell, % of GWP
  });

  // [min, max, integer?] for every numeric parameter.
  const LIMITS = Object.freeze({
    years: [5, 10, true],
    initialPremium: [1e6, 5e9],
    premiumGrowth: [-0.9, 1],
    expectedLossRatio: [0.05, 1.5],
    lossRatioVolatility: [0, 1.5],
    yearCorrelation: [0, 0.9],
    adverseYear: [0, 10, true],
    adverseMultiplier: [1, 5],
    commissionRate: [0, 0.6],
    frontingFeeRate: [0, 0.3],
    fixedAdminFee: [0, 1e8],
    expenseRate: [0, 0.5],
    quotaShare: [0, 1],
    cedingCommissionRate: [0, 0.8],
    stopLossAttach: [0.1, 3],
    stopLossExhaust: [0.1, 4],
    stopLossRateOnLine: [0, 1],
    investmentYield: [-0.05, 0.25],
    reserveRatio: [0, 2],
    premiumCapitalRate: [0.001, 1],
    reserveCapitalRate: [0, 1],
    creditCapitalRate: [0, 1],
    operationalCapitalRate: [0.001, 0.5],
    capitalBuffer: [0, 1],
    openingCapital: [0, 5e9],
    profitShareRate: [0, 1],
    insurerCostRate: [0, 0.3],
    insurerCapitalRate: [0, 1]
  });

  const PRESETS = Object.freeze({
    baseline: { label: 'Baseline', overrides: {} },
    adverse: {
      label: 'Adverse claims year',
      overrides: { adverseYear: 3, adverseMultiplier: 1.6, lossRatioVolatility: 0.25 }
    },
    rapid: { label: 'Rapid growth', overrides: { premiumGrowth: 0.35 } },
    runoff: { label: 'Run-off', overrides: { premiumGrowth: -0.35 } }
  });

  /* ---------- Parameter validation ---------- */

  function validateParams(input = {}) {
    const p = { ...DEFAULTS, ...input };
    for (const [key, [min, max, integer]] of Object.entries(LIMITS)) {
      const v = p[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${key} must be a finite number.`);
      if (integer && !Number.isInteger(v)) throw new Error(`${key} must be a whole number.`);
      if (v < min || v > max) throw new Error(`${key} must be between ${min} and ${max}.`);
    }
    if (!DIVIDEND_RULES.includes(p.dividendRule)) {
      throw new Error(`dividendRule must be one of ${DIVIDEND_RULES.join(', ')}.`);
    }
    if (typeof p.stopLoss !== 'boolean') throw new Error('stopLoss must be true or false.');
    if (typeof p.deficitCarryForward !== 'boolean') throw new Error('deficitCarryForward must be true or false.');
    if (p.adverseYear > p.years) throw new Error('adverseYear cannot be after the final projection year.');
    if (p.stopLossExhaust <= p.stopLossAttach) throw new Error('stopLossExhaust must exceed stopLossAttach.');
    return p;
  }

  function applyPreset(name, base = {}) {
    const preset = PRESETS[name];
    if (!preset) throw new Error(`Unknown preset: ${name}.`);
    return validateParams({ ...DEFAULTS, ...base, ...preset.overrides });
  }

  /* ---------- Seeded random numbers (no Math.random) ---------- */

  // mulberry32: small, fast 32-bit generator returning uniforms in [0, 1).
  function createRng(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
      throw new Error('seed must be an integer between 0 and 4294967295.');
    }
    let state = seed >>> 0;
    return function next() {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Independent N(0,1) shocks by Box-Muller, one Float64Array of length `years` per path.
  // Generated once and reused across structures (common random numbers).
  function generateShocks(seed, paths, years) {
    if (!Number.isInteger(paths) || paths < 1) throw new Error('paths must be a positive whole number.');
    if (!Number.isInteger(years) || years < 1) throw new Error('years must be a positive whole number.');
    const rng = createRng(seed);
    let spare = null;
    const normal = () => {
      if (spare !== null) { const z = spare; spare = null; return z; }
      const radius = Math.sqrt(-2 * Math.log(1 - rng())); // 1 - U lies in (0, 1]
      const angle = 2 * Math.PI * rng();
      spare = radius * Math.sin(angle);
      return radius * Math.cos(angle);
    };
    return Array.from({ length: paths }, () => Float64Array.from({ length: years }, normal));
  }

  /* ---------- Claims ---------- */

  const adverseFactor = (p, year) => (year === p.adverseYear ? p.adverseMultiplier : 1);

  // Deterministic expected gross loss ratio for each projection year.
  function expectedLossRatios(params) {
    const p = validateParams(params);
    return Array.from({ length: p.years }, (_, i) => p.expectedLossRatio * adverseFactor(p, i + 1));
  }

  // Annual loss ratio LR_t = ELR_t * exp(s z_t - s^2/2), mean-preserving lognormal with
  // s^2 = ln(1 + CV^2) so the coefficient of variation equals the chosen volatility.
  // z_t is a stationary AR(1) standard normal: z_t = rho z_{t-1} + sqrt(1 - rho^2) e_t.
  function lossRatiosFromShocks(p, shocks) {
    const sigma2 = Math.log(1 + p.lossRatioVolatility ** 2);
    const sigma = Math.sqrt(sigma2);
    const innovation = Math.sqrt(1 - p.yearCorrelation ** 2);
    const ratios = new Array(p.years);
    let z = 0;
    for (let t = 0; t < p.years; t += 1) {
      z = t === 0 ? shocks[0] : p.yearCorrelation * z + innovation * shocks[t];
      ratios[t] = p.expectedLossRatio * adverseFactor(p, t + 1) * Math.exp(sigma * z - sigma2 / 2);
    }
    return ratios;
  }

  /* ---------- The annual cell account ---------- */

  /*
   * One projection of the cell for the given realised gross loss ratios (parameters
   * must already be validated). Per year:
   *   profit = GWP - commission - insurer fees - net RI premium - claims
   *            + RI recoveries + investment income - expenses
   * Net RI premium = quota-share ceded premium - ceding commission + stop-loss premium.
   * Balance sheet: cell assets = cell capital (equity) + net claims reserves.
   */
  function runAccount(p, lossRatios) {
    const rows = [];
    const retainedShare = 1 - p.quotaShare;
    let equity = p.openingCapital;
    let reserves = 0;
    let deficit = 0;            // insurer-funded deficit awaiting recovery (carry-forward clause)
    let previousRequired = 0;   // required capital is nil before the cell writes business

    for (let year = 1; year <= p.years; year += 1) {
      const gwp = p.initialPremium * (1 + p.premiumGrowth) ** (year - 1);
      const claims = gwp * lossRatios[year - 1];
      const commission = p.commissionRate * gwp;
      const insurerFees = p.frontingFeeRate * gwp + p.fixedAdminFee;
      const expenses = p.expenseRate * gwp;

      // Quota share, then an optional aggregate stop-loss on the retained share.
      const quotaPremium = p.quotaShare * gwp;
      const cedingCommission = p.cedingCommissionRate * quotaPremium;
      const quotaRecovery = p.quotaShare * claims;
      const retainedClaims = claims - quotaRecovery;
      const layerAttach = p.stopLossAttach * retainedShare * gwp;
      const layerLimit = (p.stopLossExhaust - p.stopLossAttach) * retainedShare * gwp;
      const stopLossPremium = p.stopLoss ? p.stopLossRateOnLine * layerLimit : 0;
      const stopLossRecovery = p.stopLoss
        ? Math.min(Math.max(retainedClaims - layerAttach, 0), layerLimit) : 0;
      const reinsurancePremium = quotaPremium - cedingCommission + stopLossPremium;
      const reinsuranceRecoveries = quotaRecovery + stopLossRecovery;
      const netClaims = claims - reinsuranceRecoveries;

      const openingEquity = equity;
      const openingAssets = equity + reserves;
      const investmentIncome = p.investmentYield * openingAssets;
      const underwritingResult = gwp - commission - insurerFees - expenses - reinsurancePremium - netClaims;
      const profit = underwritingResult + investmentIncome;

      // Insurer funds any negative cell capital; with the carry-forward clause it is
      // recovered from later profits before any profit share is paid.
      const equityBeforeFunding = equity + profit;
      const funding = Math.max(0, -equityBeforeFunding);
      const recovery = p.deficitCarryForward ? Math.min(Math.max(profit, 0), deficit) : 0;
      const closingDeficit = p.deficitCarryForward ? deficit + funding - recovery : 0;
      const equityBeforeDividend = equityBeforeFunding + funding - recovery;

      reserves = p.reserveRatio * netClaims;
      const premiumRisk = p.premiumCapitalRate * (gwp - quotaPremium);
      const reserveRisk = p.reserveCapitalRate * reserves;
      const creditRisk = p.creditCapitalRate * quotaPremium;
      const operationalRisk = p.operationalCapitalRate * gwp;
      const requiredCapital = premiumRisk + reserveRisk + creditRisk + operationalRisk;
      const targetCapital = requiredCapital * (1 + p.capitalBuffer);

      // Profit share: a share of profit left after deficit recovery, never from a deficit
      // and, under the capital test, only from capital above required capital + buffer.
      const offered = p.profitShareRate * Math.max(profit - recovery, 0);
      let dividend = 0;
      if (closingDeficit <= 0) {
        if (p.dividendRule === 'capital-test') {
          dividend = Math.min(offered, Math.max(0, equityBeforeDividend - targetCapital));
        } else if (p.dividendRule === 'deficit-only') {
          dividend = Math.min(offered, Math.max(0, equityBeforeDividend));
        }
      }

      equity = equityBeforeDividend - dividend;
      rows.push({
        year,
        gwp,
        commission,
        insurerFees,
        expenses,
        grossClaims: claims,
        lossRatio: lossRatios[year - 1],
        quotaPremium,
        cedingCommission,
        quotaRecovery,
        stopLossPremium,
        stopLossRecovery,
        reinsurancePremium,
        reinsuranceRecoveries,
        netClaims,
        underwritingResult,
        investmentIncome,
        profit,
        openingEquity,
        funding,
        deficitRecovery: recovery,
        deficitBalance: closingDeficit,
        dividend,
        closingEquity: equity,
        reserves,
        assets: equity + reserves,
        premiumRisk,
        reserveRisk,
        creditRisk,
        operationalRisk,
        requiredCapital,
        targetCapital,
        capitalRatio: equity / requiredCapital,
        capitalShortfall: equity < requiredCapital - 1e-6,
        excessCapital: equity - targetCapital,
        capitalReleased: Math.max(0, previousRequired - requiredCapital),
        insurerNetFee: insurerFees - p.insurerCostRate * gwp,
        insurerCapital: p.insurerCapitalRate * gwp
      });
      previousRequired = requiredCapital;
      deficit = closingDeficit;
    }
    return rows;
  }

  // Deterministic base case: loss ratios at their expectation (including any adverse year).
  function projectCell(params, lossRatios) {
    const p = validateParams(params);
    const ratios = lossRatios === undefined ? expectedLossRatios(p) : lossRatios;
    if (!Array.isArray(ratios) || ratios.length < p.years ||
        ratios.slice(0, p.years).some(v => !Number.isFinite(v) || v < 0)) {
      throw new Error('lossRatios must give a non-negative loss ratio for every year.');
    }
    return runAccount(p, ratios);
  }

  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

  // Whole-horizon totals for validated parameters `p`.
  function totalsOf(rows, p) {
    const last = rows[rows.length - 1];
    const dividends = sum(rows, 'dividend');
    const ownerCapitalYears = sum(rows, 'openingEquity');
    const grossFunding = sum(rows, 'funding');
    return {
      premium: sum(rows, 'gwp'),
      profit: sum(rows, 'profit'),
      dividends,
      ownerCommission: sum(rows, 'commission'),
      ownerCapitalYears,
      ownerROC: ownerCapitalYears > 0 ? dividends / ownerCapitalYears : null,
      insurerFees: sum(rows, 'insurerFees'),
      insurerNetFee: sum(rows, 'insurerNetFee'),
      insurerCapitalYears: sum(rows, 'insurerCapital'),
      grossFunding,
      // Funding still unrecovered at the horizon: the residual risk the insurer retains.
      // With the carry-forward clause that is the closing deficit; without it, all funding is lost.
      retainedShortfall: p.deficitCarryForward ? last.deficitBalance : grossFunding,
      capitalReleased: sum(rows, 'capitalReleased'),
      finalExcessCapital: last.excessCapital,
      anyCapitalShortfall: rows.some(r => r.capitalShortfall),
      minCapitalRatio: Math.min(...rows.map(r => r.capitalRatio))
    };
  }

  function summariseAccount(rows, params) {
    return totalsOf(rows, validateParams(params));
  }

  /* ---------- Monte Carlo ---------- */

  // Linear-interpolation percentile (type 7) of an ascending-sorted array, q in [0, 1].
  function percentile(sorted, q) {
    if (!sorted.length) throw new Error('Cannot take a percentile of no data.');
    if (!(q >= 0 && q <= 1)) throw new Error('Percentile must be between 0 and 1.');
    const position = q * (sorted.length - 1);
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  }

  const ascending = values => Float64Array.from(values).sort();
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

  // Mean of the worst (1 - level) share of outcomes (tail value at risk / expected shortfall).
  function tailMean(values, level) {
    const sorted = ascending(values);
    const count = Math.max(1, Math.ceil((1 - level) * sorted.length));
    return mean(sorted.slice(sorted.length - count));
  }

  // Zero outcomes get their own bar; positive outcomes are split into equal-width bins.
  function histogram(values, bins = 20) {
    const positive = values.filter(v => v > 0);
    const nilShare = (values.length - positive.length) / values.length;
    if (!positive.length) return { nilShare, edges: [0, 1], shares: [0] };
    const max = Math.max(...positive);
    const width = max / bins;
    const counts = new Array(bins).fill(0);
    positive.forEach(v => { counts[Math.min(bins - 1, Math.floor(v / width))] += 1; });
    return {
      nilShare,
      edges: Array.from({ length: bins + 1 }, (_, i) => i * width),
      shares: counts.map(c => c / values.length)
    };
  }

  function checkSimulationOptions({ paths = 5000, seed = 20260101 } = {}) {
    if (!Number.isInteger(paths) || paths < 100 || paths > 200000) {
      throw new Error('paths must be a whole number between 100 and 200000.');
    }
    createRng(seed); // validates the seed
    return { paths, seed };
  }

  function simulateStructure(p, shocks) {
    const accounts = shocks.map(path => runAccount(p, lossRatiosFromShocks(p, path)));
    const totals = accounts.map(rows => totalsOf(rows, p));
    const dividends = totals.map(t => t.dividends);
    const retained = totals.map(t => t.retainedShortfall);
    const sortedDividends = ascending(dividends);
    const n = totals.length;
    const meanDividends = mean(dividends);
    const sdDividends = Math.sqrt(dividends.reduce((s, v) => s + (v - meanDividends) ** 2, 0) / Math.max(1, n - 1));
    const meanRetained = mean(retained);
    const insurerNetFee = totals[0].insurerNetFee; // fees depend on premium only, not on claims
    const insurerCapitalYears = totals[0].insurerCapitalYears;
    const byYear = Array.from({ length: p.years }, (_, i) => {
      const ratios = ascending(accounts.map(rows => rows[i].capitalRatio));
      return {
        year: i + 1,
        p05: percentile(ratios, 0.05),
        p50: percentile(ratios, 0.5),
        p95: percentile(ratios, 0.95),
        probShortfall: accounts.filter(rows => rows[i].capitalShortfall).length / n
      };
    });
    const ownerCapitalYears = mean(totals.map(t => t.ownerCapitalYears));
    return {
      paths: n,
      meanDividends,
      sdDividends,
      standardError: sdDividends / Math.sqrt(n),
      p05Dividends: percentile(sortedDividends, 0.05),
      p50Dividends: percentile(sortedDividends, 0.5),
      p95Dividends: percentile(sortedDividends, 0.95),
      probNoProfitShare: dividends.filter(v => v <= 0).length / n,
      ownerROC: ownerCapitalYears > 0 ? meanDividends / ownerCapitalYears : null,
      probCapitalShortfall: totals.filter(t => t.anyCapitalShortfall).length / n,
      probInsurerFunding: totals.filter(t => t.grossFunding > 0).length / n,
      meanGrossFunding: mean(totals.map(t => t.grossFunding)),
      meanRetainedShortfall: meanRetained,
      tvar95RetainedShortfall: tailMean(retained, 0.95),
      insurerNetFee,
      insurerROC: insurerCapitalYears > 0 ? (insurerNetFee - meanRetained) / insurerCapitalYears : null,
      meanCapitalReleased: mean(totals.map(t => t.capitalReleased)),
      capitalRatioByYear: byYear,
      histogram: histogram(dividends)
    };
  }

  function simulate(params, options) {
    const p = validateParams(params);
    const { paths, seed } = checkSimulationOptions(options);
    return { ...simulateStructure(p, generateShocks(seed, paths, p.years)), seed };
  }

  // Same claims shocks, different reinsurance / clause structures, so differences are
  // due to the structure rather than sampling noise.
  function compareStructures(params, options) {
    const p = validateParams(params);
    const { paths, seed } = checkSimulationOptions(options);
    const shocks = generateShocks(seed, paths, p.years);
    const variants = [
      { label: 'No reinsurance, no deficit clause', overrides: { quotaShare: 0, stopLoss: false, deficitCarryForward: false } },
      { label: 'No reinsurance, deficit clause', overrides: { quotaShare: 0, stopLoss: false, deficitCarryForward: true } },
      { label: 'Quota share 30%, no deficit clause', overrides: { quotaShare: 0.3, stopLoss: false, deficitCarryForward: false } },
      { label: 'Quota share 30%, deficit clause', overrides: { quotaShare: 0.3, stopLoss: false, deficitCarryForward: true } },
      { label: 'Quota share 30% + stop-loss, deficit clause', overrides: { quotaShare: 0.3, stopLoss: true, deficitCarryForward: true } },
      { label: 'Quota share 100%, deficit clause', overrides: { quotaShare: 1, stopLoss: false, deficitCarryForward: true } },
      { label: 'Current settings', overrides: {} }
    ];
    return variants.map(({ label, overrides }) => {
      const summary = simulateStructure(validateParams({ ...p, ...overrides }), shocks);
      return { label, overrides, ...summary };
    });
  }

  /* ---------- Export ---------- */

  const ACCOUNT_COLUMNS = [
    'year', 'gwp', 'commission', 'insurerFees', 'expenses', 'grossClaims', 'lossRatio',
    'quotaPremium', 'cedingCommission', 'quotaRecovery', 'stopLossPremium', 'stopLossRecovery',
    'reinsurancePremium', 'reinsuranceRecoveries', 'netClaims', 'underwritingResult',
    'investmentIncome', 'profit', 'openingEquity', 'funding', 'deficitRecovery', 'deficitBalance',
    'dividend', 'closingEquity', 'reserves', 'assets', 'requiredCapital', 'targetCapital',
    'capitalRatio', 'excessCapital', 'capitalReleased', 'insurerNetFee', 'insurerCapital'
  ];

  // Rand amounts are written to the cent, ratios to six decimals.
  function accountToCsv(rows) {
    const cell = (key, value) => (key === 'year' ? String(value)
      : key === 'lossRatio' || key === 'capitalRatio' ? value.toFixed(6) : value.toFixed(2));
    const lines = rows.map(row => ACCOUNT_COLUMNS.map(key => cell(key, row[key])).join(','));
    return [`# ${DISCLAIMER} Amounts in ZAR.`, ACCOUNT_COLUMNS.join(','), ...lines].join('\n');
  }

  const api = {
    DISCLAIMER, DEFAULTS, LIMITS, PRESETS, DIVIDEND_RULES, ACCOUNT_COLUMNS,
    validateParams, applyPreset, createRng, generateShocks, expectedLossRatios, lossRatiosFromShocks,
    projectCell, summariseAccount, percentile, tailMean, histogram, simulate, compareStructures, accountToCsv
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CellCaptiveModel = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
