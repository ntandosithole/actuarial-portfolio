/*
 * SYNTHETIC, ILLUSTRATIVE inputs for the SAM-style capital aggregation lab.
 * None of these charges or correlations is an official FSCA / Prudential
 * Authority calibration, nor a figure from any real insurer. The correlation
 * structure is representative of a standard-formula approach in nature only.
 * Monetary amounts are in R million (ZAR), as a one-year 99.5% loss.
 */
(function (root) {
  'use strict';

  // Build a symmetric unit-diagonal matrix from the upper-triangle entries
  // listed row by row: [r01, r02, ..., r12, r13, ...].
  function fromUpperTriangle(size, upper) {
    const matrix = Array.from({length: size}, (_, i) => Array.from({length: size}, (_, j) => (i === j ? 1 : 0)));
    let k = 0;
    for (let i = 0; i < size; i++) {
      for (let j = i + 1; j < size; j++) {
        matrix[i][j] = upper[k];
        matrix[j][i] = upper[k];
        k += 1;
      }
    }
    return matrix;
  }

  const defaults = {
    currency: 'ZAR',
    unit: 'R million',
    confidence: 0.995,
    disclaimer: 'Synthetic, illustrative parameters for a fictitious life/short-term insurer. Not official FSCA/Prudential Authority calibrations, not company data.',
    modules: [
      {
        id: 'market',
        name: 'Market risk',
        risks: [
          {id: 'equity', name: 'Equity', charge: 1500},
          {id: 'interest_rate', name: 'Interest rate', charge: 600},
          {id: 'property', name: 'Property', charge: 400},
          {id: 'currency', name: 'Currency', charge: 350},
          {id: 'spread', name: 'Credit spread', charge: 500}
        ],
        // equity, interest rate, property, currency, spread
        corr: fromUpperTriangle(5, [0.30, 0.75, 0.25, 0.70, 0.30, 0.25, 0.35, 0.25, 0.50, 0.25])
      },
      {
        id: 'life',
        name: 'Life underwriting risk',
        risks: [
          {id: 'mortality', name: 'Mortality', charge: 450},
          {id: 'longevity', name: 'Longevity', charge: 300},
          {id: 'disability', name: 'Disability / morbidity', charge: 350},
          {id: 'lapse', name: 'Lapse', charge: 700},
          {id: 'expense', name: 'Expense', charge: 250},
          {id: 'life_cat', name: 'Life catastrophe', charge: 150}
        ],
        // mortality, longevity, disability, lapse, expense, catastrophe
        corr: fromUpperTriangle(6, [-0.25, 0.25, 0, 0.25, 0.25, 0, 0.25, 0.25, 0, 0.25, 0.50, 0.25, 0.50, 0.25, 0.25])
      },
      {
        id: 'nonlife',
        name: 'Non-life underwriting risk',
        risks: [
          {id: 'premium_reserve', name: 'Premium & reserve', charge: 800},
          {id: 'nl_cat', name: 'Non-life catastrophe', charge: 400}
        ],
        corr: fromUpperTriangle(2, [0.25])
      },
      {
        id: 'counterparty',
        name: 'Counterparty default risk',
        risks: [
          {id: 'cp_reinsurance', name: 'Reinsurance counterparties', charge: 250},
          {id: 'cp_other', name: 'Other counterparties', charge: 120}
        ],
        corr: fromUpperTriangle(2, [0.25])
      }
    ],
    // market, life, non-life, counterparty
    moduleCorr: fromUpperTriangle(4, [0.25, 0.25, 0.25, 0, 0.25, 0.50]),
    operational: 350,
    lacRate: 0,
    ownFunds: 6000,
    managementBuffer: 0.30,
    stress: {mode: 'none', factor: 1.5, rho: 0.75, scope: 'both'},
    simulation: {count: 50000, seed: 20240601, marginal: 'normal', sigma: 0.5, nu: 4, scope: 'bscr'}
  };

  function defaultConfig() {
    return JSON.parse(JSON.stringify(defaults));
  }

  const api = {defaults, defaultConfig, fromUpperTriangle};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SamCapitalData = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
