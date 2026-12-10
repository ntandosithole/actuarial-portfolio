(function () {
  'use strict';

  const M = window.Ifrs17Model;
  const $ = id => document.getElementById(id);
  const svgNS = 'http://www.w3.org/2000/svg';

  const PRESETS = {
    default: {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0045,
      mortalityMultiplier: 1.0,
      lapseRate: 0.06,
      expenseInflation: 0.05,
      baseRate: 0.085,
      confidenceLevel: 0.75,
      direction: 'adverse',
      shockYear: 3,
      shockSize: 0.25,
      rateShock: 0,
      stepsPerYear: 1,
      experienceAligned: true
    },
    unshocked: {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0045,
      mortalityMultiplier: 1.0,
      lapseRate: 0.06,
      expenseInflation: 0.05,
      baseRate: 0.085,
      confidenceLevel: 0.75,
      direction: 'none',
      shockYear: 3,
      shockSize: 0,
      rateShock: 0,
      stepsPerYear: 1,
      experienceAligned: true
    },
    severe: {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0045,
      mortalityMultiplier: 1.0,
      lapseRate: 0.06,
      expenseInflation: 0.05,
      baseRate: 0.085,
      confidenceLevel: 0.75,
      direction: 'adverse',
      shockYear: 3,
      shockSize: 0.40,
      rateShock: -0.015,
      stepsPerYear: 1,
      experienceAligned: true
    },
    onerous: {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0032,
      mortalityMultiplier: 1.0,
      lapseRate: 0.06,
      expenseInflation: 0.05,
      baseRate: 0.085,
      confidenceLevel: 0.75,
      direction: 'none',
      shockYear: 3,
      shockSize: 0,
      rateShock: 0,
      stepsPerYear: 1,
      experienceAligned: true
    },
    favourable: {
      policies: 10000,
      sumAssured: 500000,
      premiumRate: 0.0045,
      mortalityMultiplier: 1.0,
      lapseRate: 0.06,
      expenseInflation: 0.05,
      baseRate: 0.085,
      confidenceLevel: 0.75,
      direction: 'favourable',
      shockYear: 3,
      shockSize: 0.20,
      rateShock: 0,
      stepsPerYear: 1,
      experienceAligned: true
    }
  };

  const CONTROL_IDS = [
    'if17-policies',
    'if17-sum-assured',
    'if17-premium-rate',
    'if17-mortality-mult',
    'if17-lapse',
    'if17-inflation',
    'if17-base-rate',
    'if17-confidence',
    'if17-direction',
    'if17-shock-year',
    'if17-shock-size',
    'if17-rate-shock',
    'if17-steps',
    'if17-experience'
  ];

  let state = null;

  const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const dec1Fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function zar(x) {
    const rounded = Math.round(x);
    if (Object.is(rounded, -0) || rounded === 0) return 'R0';
    return (rounded < 0 ? '-R' : 'R') + intFmt.format(Math.abs(rounded));
  }

  function zarShort(x) {
    const abs = Math.abs(x);
    if (abs < 500) return 'R0';
    const sign = x < 0 ? '-R' : 'R';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2) + 'bn';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2) + 'm';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(0) + 'k';
    return sign + Math.round(abs);
  }

  const pct = (x, digits = 2) => (100 * x).toFixed(digits) + '%';

  function elem(tag, text, className) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  function svgElem(tag, attr = {}, text) {
    const e = document.createElementNS(svgNS, tag);
    Object.entries(attr).forEach(([k, v]) => e.setAttribute(k, String(v)));
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function applyPresetValues(p) {
    $('if17-policies').value = String(p.policies);
    $('if17-sum-assured').value = String(p.sumAssured);
    $('if17-premium-rate').value = String(p.premiumRate);
    $('if17-mortality-mult').value = String(p.mortalityMultiplier);
    $('if17-lapse').value = String(p.lapseRate);
    $('if17-inflation').value = String(p.expenseInflation);
    $('if17-base-rate').value = String(p.baseRate);
    $('if17-confidence').value = String(p.confidenceLevel);
    $('if17-direction').value = p.direction;
    $('if17-shock-year').value = String(p.shockYear);
    $('if17-shock-size').value = String(p.shockSize);
    $('if17-rate-shock').value = String(p.rateShock);
    $('if17-steps').value = String(p.stepsPerYear);
    $('if17-experience').value = String(p.experienceAligned);
  }

  function readInputs() {
    const direction = $('if17-direction').value;
    const shockSize = direction === 'none' ? 0 : Number($('if17-shock-size').value);
    return {
      policies: Number($('if17-policies').value),
      sumAssured: Number($('if17-sum-assured').value),
      premiumRate: Number($('if17-premium-rate').value),
      stepsPerYear: Number($('if17-steps').value),
      mortality: { multiplier: Number($('if17-mortality-mult').value) },
      lapseRate: Number($('if17-lapse').value),
      expenseInflation: Number($('if17-inflation').value),
      curve: { baseRate: Number($('if17-base-rate').value) },
      confidenceLevel: Number($('if17-confidence').value),
      scenario: {
        direction,
        year: Number($('if17-shock-year').value),
        size: shockSize,
        rateShock: Number($('if17-rate-shock').value),
        experienceAligned: $('if17-experience').value === 'true'
      }
    };
  }

  function renderWaterfall(initial) {
    const host = $('if17-waterfall');
    host.replaceChildren();
    const W = Math.max(310, host.clientWidth || 460);
    const H = 345;
    const L = 66;
    const R = 16;
    const T = 28;
    const B = 64;

    const s0 = 0;
    const s1 = -initial.pvPremiums;
    const s2 = s1 + initial.pvClaims;
    const s3 = initial.bel; // s2 + initial.pvExpenses
    const s4 = initial.fcf; // s3 + initial.riskAdjustment
    const s5 = initial.netOutflow; // s4 + initial.pvAcquisition

    const bars = [
      { label: '-PV Prem.', from: s0, to: s1, delta: -initial.pvPremiums, color: '#167f78', kind: 'flow', detail: 'Present value of expected future premiums (inflow reduces liability)' },
      { label: '+PV Claims', from: s1, to: s2, delta: initial.pvClaims, color: '#425b79', kind: 'flow', detail: 'Present value of expected death claims' },
      { label: '+PV Exp.', from: s2, to: s3, delta: initial.pvExpenses, color: '#5d748a', kind: 'flow', detail: 'Present value of attributable maintenance expenses' },
      { label: 'BEL', from: 0, to: s3, delta: s3, color: '#0d2742', kind: 'total', detail: 'Best Estimate Liability before acquisition cash flows (PV outflows minus PV premiums)' },
      { label: '+Risk Adj.', from: s3, to: s4, delta: initial.riskAdjustment, color: '#a8752a', kind: 'flow', detail: 'Risk Adjustment for non-financial mortality process risk' },
      { label: '+Acq. CF', from: s4, to: s5, delta: initial.pvAcquisition, color: '#6b7d8c', kind: 'flow', detail: 'Directly attributable day-one acquisition cash flows' }
    ];

    if (!initial.onerous) {
      bars.push({
        label: '+Init. CSM',
        from: s5,
        to: 0,
        delta: initial.csm,
        color: '#2a8c8c',
        kind: 'csm',
        detail: 'Initial Contractual Service Margin: eliminates day-one gain so net LRC at recognition equals R0'
      });
    } else {
      bars.push({
        label: 'Loss Comp.',
        from: 0,
        to: initial.lossComponent,
        delta: initial.lossComponent,
        color: '#b14a53',
        kind: 'loss',
        detail: 'Onerous group at initial recognition: CSM = R0 and net fulfilment outflow is recognised immediately as a Loss Component'
      });
    }

    const vals = [0, ...bars.flatMap(b => [b.from, b.to])];
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const span = Math.max(1, rawMax - rawMin);
    const ymin = rawMin - span * 0.14;
    const ymax = rawMax + span * 0.16;

    const y = v => H - B - ((v - ymin) / (ymax - ymin)) * (H - T - B);
    const slotW = (W - L - R) / bars.length;
    const barW = Math.min(44, Math.max(20, slotW * 0.62));

    const svg = svgElem('svg', {
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': host.getAttribute('aria-label')
    });
    svg.append(svgElem('title', {}, host.getAttribute('aria-label')));

    for (let i = 0; i <= 4; i++) {
      const yv = ymin + ((ymax - ymin) * i) / 4;
      svg.append(svgElem('line', { x1: L, x2: W - R, y1: y(yv), y2: y(yv), stroke: '#e2eaef' }));
      svg.append(svgElem('text', { x: L - 8, y: y(yv) + 4, 'text-anchor': 'end', fill: '#465d6d', 'font-size': 11 }, zarShort(yv)));
    }

    // Zero reference line
    svg.append(svgElem('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), stroke: '#6f8291', 'stroke-width': 1.3 }));
    svg.append(svgElem('text', { x: L, y: 15, 'font-size': 11.5, fill: '#263f51' }, 'Liability sign convention (+outflow / -inflow, ZAR)'));

    bars.forEach((b, i) => {
      const cx = L + slotW * (i + 0.5);
      const yTop = Math.min(y(b.from), y(b.to));
      const yBot = Math.max(y(b.from), y(b.to));
      const rectH = Math.max(2, yBot - yTop);

      if (i > 0) {
        const prev = bars[i - 1];
        const prevCx = L + slotW * (i - 0.5);
        const connY = y(prev.to);
        if (b.kind !== 'total' && b.kind !== 'loss') {
          svg.append(svgElem('line', {
            x1: prevCx + barW / 2,
            x2: cx - barW / 2,
            y1: connY,
            y2: connY,
            stroke: '#94a6b3',
            'stroke-dasharray': '3 3'
          }));
        }
      }

      const rect = svgElem('rect', {
        x: cx - barW / 2,
        y: yTop,
        width: barW,
        height: rectH,
        rx: 2.5,
        fill: b.color
      });
      rect.append(svgElem('title', {}, `${b.label}: ${zar(b.delta)}. ${b.detail}`));
      svg.append(rect);

      const labelAbove = b.to >= b.from;
      const valY = labelAbove ? yTop - 6 : yBot + 13;
      svg.append(svgElem('text', {
        x: cx,
        y: valY,
        'text-anchor': 'middle',
        'font-size': 10,
        'font-weight': '600',
        fill: b.kind === 'loss' ? '#9e333d' : '#1e3547'
      }, zarShort(b.delta)));

      svg.append(svgElem('text', {
        x: cx,
        y: H - B + 20,
        'text-anchor': 'middle',
        'font-size': 10.5,
        fill: '#263f51'
      }, b.label));
    });

    svg.append(svgElem('text', {
      x: (L + W - R) / 2,
      y: H - 10,
      'text-anchor': 'middle',
      'font-size': 11.5,
      fill: '#263f51'
    }, initial.onerous ? 'Day-1 onerous group: CSM = R0, Loss Component recognised immediately' : 'Non-onerous group: CSM absorbs net expected inflow so day-1 LRC = R0'));

    host.append(svg);
  }

  function renderTrajectory(result) {
    const host = $('if17-trajectory');
    host.replaceChildren();
    const W = Math.max(310, host.clientWidth || 500);
    const H = 345;
    const L = 66;
    const R = 18;
    const T = 28;
    const B = 56;

    const { initial, annual, inputs } = result;
    const N = annual.length;

    const csmPts = [{ t: 0, v: initial.csm }, ...annual.map(r => ({ t: r.year, v: r.csmClose }))];
    const lrcPts = [{ t: 0, v: initial.lossComponent }, ...annual.map(r => ({ t: r.year, v: r.lrcClose }))];
    const revPts = annual.map(r => ({ t: r.year, v: r.revenue }));
    const lossPts = [{ t: 0, v: initial.lossComponent }, ...annual.map(r => ({ t: r.year, v: r.lossClose }))];
    const hasLoss = lossPts.some(p => p.v > 0.5);

    const allVals = [
      0,
      ...csmPts.map(p => p.v),
      ...lrcPts.map(p => p.v),
      ...revPts.map(p => p.v),
      ...(hasLoss ? lossPts.map(p => p.v) : [])
    ];
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const span = Math.max(1, rawMax - rawMin);
    const ymin = rawMin < 0 ? rawMin - span * 0.08 : 0;
    const ymax = rawMax + span * 0.12;

    const x = t => L + (t / N) * (W - L - R);
    const y = v => H - B - ((v - ymin) / (ymax - ymin)) * (H - T - B);

    const svg = svgElem('svg', {
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': host.getAttribute('aria-label')
    });
    svg.append(svgElem('title', {}, host.getAttribute('aria-label')));

    for (let i = 0; i <= 4; i++) {
      const yv = ymin + ((ymax - ymin) * i) / 4;
      svg.append(svgElem('line', { x1: L, x2: W - R, y1: y(yv), y2: y(yv), stroke: '#e2eaef' }));
      svg.append(svgElem('text', { x: L - 8, y: y(yv) + 4, 'text-anchor': 'end', fill: '#465d6d', 'font-size': 11 }, zarShort(yv)));
    }

    if (ymin < 0) {
      svg.append(svgElem('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), stroke: '#8c9eab', 'stroke-width': 1.2 }));
    }
    svg.append(svgElem('line', { x1: L, x2: W - R, y1: H - B, y2: H - B, stroke: '#8394a0' }));

    for (let t = 0; t <= N; t++) {
      svg.append(svgElem('text', { x: x(t), y: H - B + 20, 'text-anchor': 'middle', fill: '#465d6d', 'font-size': 11 }, String(t)));
    }

    const sc = inputs.scenario;
    const shockActive = sc.direction !== 'none' || sc.rateShock !== 0;
    if (shockActive) {
      const sx = x(sc.year);
      svg.append(svgElem('line', {
        x1: sx,
        x2: sx,
        y1: T,
        y2: H - B,
        stroke: '#b14a53',
        'stroke-width': 1.4,
        'stroke-dasharray': '4 3'
      }));
      svg.append(svgElem('text', {
        x: Math.min(W - R - 4, sx + 5),
        y: T + 11,
        'font-size': 10.5,
        'font-weight': '600',
        fill: '#9e333d'
      }, `Unlock (Yr ${sc.year})`));
    }

    const seriesList = [
      { name: 'Closing LRC', pts: lrcPts, color: '#0d2742', width: 2.3, dash: '' },
      { name: 'Insurance Revenue', pts: revPts, color: '#a8752a', width: 2.2, dash: '6 4' },
      { name: 'Closing CSM', pts: csmPts, color: '#167f78', width: 3.0, dash: '' }
    ];
    if (hasLoss) {
      seriesList.push({ name: 'Closing Loss Component', pts: lossPts, color: '#b14a53', width: 2.4, dash: '2 3' });
    }

    seriesList.forEach(s => {
      const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)},${y(p.v)}`).join(' ');
      const pathAttr = { d, fill: 'none', stroke: s.color, 'stroke-width': s.width };
      if (s.dash) pathAttr['stroke-dasharray'] = s.dash;
      svg.append(svgElem('path', pathAttr));

      s.pts.forEach(p => {
        const dot = svgElem('circle', {
          cx: x(p.t),
          cy: y(p.v),
          r: s.name === 'Closing CSM' ? 4.2 : 3.4,
          fill: s.color,
          stroke: '#fff',
          'stroke-width': 1.2
        });
        dot.append(svgElem('title', {}, `${s.name} at Year ${p.t}: ${zar(p.v)}`));
        svg.append(dot);
      });
    });

    svg.append(svgElem('text', { x: (L + W - R) / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 11.5, fill: '#263f51' }, 'Policy year (0 = initial recognition)'));
    svg.append(svgElem('text', { x: L, y: 15, 'font-size': 11.5, fill: '#263f51' }, 'Balance / annual revenue (ZAR)'));
    host.append(svg);
  }

  function renderCharts() {
    if (!state) return;
    renderWaterfall(state.result.initial);
    renderTrajectory(state.result);
  }

  function ensureFoot(bodyEl, footId) {
    let foot = $(footId);
    if (!foot && bodyEl && bodyEl.parentElement) {
      foot = elem('tfoot');
      foot.id = footId;
      bodyEl.parentElement.append(foot);
    }
    return foot;
  }

  function renderTables(result) {
    const { initial, annual, totals, inputs } = result;
    const sc = inputs.scenario;
    const shockYear = (sc.direction !== 'none' || sc.rateShock !== 0) ? sc.year : -1;

    // 1. CSM & Loss Component Roll-forward
    const csmBody = $('if17-csm-body');
    const csmFoot = ensureFoot(csmBody, 'if17-csm-foot');
    csmBody.replaceChildren();
    csmFoot.replaceChildren();

    annual.forEach(r => {
      const tr = elem('tr', undefined, r.year === shockYear ? 'if17-shock-row' : '');
      const cells = [
        String(r.year),
        zar(r.csmBroughtForward),
        zar(r.csmNewBusiness),
        zar(r.csmAccretion),
        zar(r.csmAdjustment),
        zar(-r.csmRelease),
        zar(r.csmClose),
        zar(r.lossClose)
      ];
      cells.forEach((v, idx) => {
        const isLoss = idx === 7 && r.lossClose > 0.5;
        tr.append(elem('td', v, isLoss ? 'if17-loss-cell' : ''));
      });
      csmBody.append(tr);
    });

    const csmTotalRow = elem('tr');
    [
      'Total / End',
      zar(0),
      zar(totals.csmNewBusiness),
      zar(totals.csmAccretion),
      zar(totals.csmAdjustment),
      zar(-totals.csmRelease),
      zar(annual[annual.length - 1].csmClose),
      zar(annual[annual.length - 1].lossClose)
    ].forEach(v => csmTotalRow.append(elem('td', v)));
    csmFoot.append(csmTotalRow);

    // 2. LRC & Profit or Loss Summary
    const pnlBody = $('if17-pnl-body');
    const pnlFoot = ensureFoot(pnlBody, 'if17-pnl-foot');
    pnlBody.replaceChildren();
    pnlFoot.replaceChildren();

    annual.forEach(r => {
      const tr = elem('tr', undefined, r.year === shockYear ? 'if17-shock-row' : '');
      const cells = [
        String(r.year),
        dec1Fmt.format(r.inForceClose),
        zar(r.lrcBroughtForward + r.lrcNewBusiness),
        zar(r.premiums),
        zar(r.revenue),
        zar(r.insuranceServiceExpenses),
        zar(r.insuranceServiceResult),
        zar(r.financeExpense),
        zar(r.profit),
        zar(r.lrcClose)
      ];
      cells.forEach((v, idx) => {
        const negProfit = (idx === 6 && r.insuranceServiceResult < -0.5) || (idx === 8 && r.profit < -0.5);
        tr.append(elem('td', v, negProfit ? 'if17-loss-cell' : ''));
      });
      pnlBody.append(tr);
    });

    const pnlTotalRow = elem('tr');
    [
      'Lifetime',
      dec1Fmt.format(annual[annual.length - 1].inForceClose),
      zar(annual[0].lrcBroughtForward + totals.lrcNewBusiness),
      zar(totals.premiums),
      zar(totals.revenue),
      zar(totals.insuranceServiceExpenses),
      zar(totals.insuranceServiceResult),
      zar(totals.financeExpense),
      zar(totals.profit),
      zar(annual[annual.length - 1].lrcClose)
    ].forEach(v => pnlTotalRow.append(elem('td', v)));
    pnlFoot.append(pnlTotalRow);

    // 3A. Initial Recognition Building Blocks
    const initBody = $('if17-init-body');
    initBody.replaceChildren();
    [
      ['PV of future premiums (inflow)', zar(-initial.pvPremiums)],
      ['PV of future death claims', zar(initial.pvClaims)],
      ['PV of maintenance expenses', zar(initial.pvExpenses)],
      ['Best Estimate Liability (BEL)', zar(initial.bel)],
      [`Risk Adjustment (${pct(inputs.confidenceLevel, 0)} conf., z = ${initial.zScore.toFixed(3)})`, zar(initial.riskAdjustment)],
      ['Fulfilment Cash Flows (FCF = BEL + RA)', zar(initial.fcf)],
      ['Direct acquisition cash flows (t = 0)', zar(initial.pvAcquisition)],
      ['Initial Contractual Service Margin (CSM)', zar(initial.csm)],
      ['Day-one Loss Component', zar(initial.lossComponent)]
    ].forEach(([label, val]) => {
      const tr = elem('tr');
      tr.append(elem('td', label), elem('td', val));
      initBody.append(tr);
    });

    // 3B. Lifetime Revenue & Cash-Profit Reconciliation
    const revBody = $('if17-rev-body');
    revBody.replaceChildren();
    const netCash = totals.premiums - totals.claimsActual - totals.expenses - totals.acquisitionPaid;
    [
      ['Expected claims release (excl. loss share)', zar(totals.revenueClaims)],
      ['Expected expenses release (excl. loss share)', zar(totals.revenueExpenses)],
      ['Risk Adjustment release (excl. loss share)', zar(totals.revenueRa)],
      ['CSM release (profit recognition)', zar(totals.revenueCsm)],
      ['Acquisition cash-flow recovery', zar(totals.revenueAcquisition)],
      ['Total Insurance Revenue', zar(totals.revenue)],
      ['Less: Insurance Service Expenses', zar(-totals.insuranceServiceExpenses)],
      ['Insurance Service Result', zar(totals.insuranceServiceResult)],
      ['Less: Insurance Finance Expense', zar(-totals.financeExpense)],
      ['Lifetime Profit Before Tax (= Net Cash Flow ' + zar(netCash) + ')', zar(totals.profit)]
    ].forEach(([label, val]) => {
      const tr = elem('tr');
      tr.append(elem('td', label), elem('td', val));
      revBody.append(tr);
    });
  }

  function buildInterpretation(result) {
    const { initial, annual, totals, inputs } = result;
    const sc = inputs.scenario;
    const netCash = totals.premiums - totals.claimsActual - totals.expenses - totals.acquisitionPaid;
    const parts = [];

    if (initial.onerous) {
      parts.push(
        `At initial recognition, expected outflows plus the ${zar(initial.riskAdjustment)} Risk Adjustment and ${zar(initial.pvAcquisition)} acquisition cost exceed expected premiums by ${zar(initial.lossComponent)}. Under IFRS 17.47 the group is onerous: initial CSM is R0 and a day-one loss of ${zar(initial.lossComponent)} is recognised immediately in Insurance Service Expenses.`
      );
    } else {
      parts.push(
        `At initial recognition, expected premiums exceed expected claims, maintenance expenses, the ${zar(initial.riskAdjustment)} Risk Adjustment and ${zar(initial.pvAcquisition)} acquisition cash flows by ${zar(initial.csm)}. IFRS 17 defers this unearned profit in an initial CSM of ${zar(initial.csm)} so no day-one gain is recognised.`
      );
    }

    const shockActive = sc.direction !== 'none' || sc.rateShock !== 0;
    if (shockActive) {
      const yrRow = annual[sc.year - 1];
      if (sc.direction !== 'none' && sc.size > 0) {
        const dirWord = sc.direction === 'adverse' ? 'adverse' : 'favourable';
        const signStr = sc.direction === 'adverse' ? '+' : '-';
        if (yrRow.lossClose > 0.5 && yrRow.csmClose < 0.5) {
          parts.push(
            `At the end of Year ${sc.year}, the ${dirWord} ${signStr}${pct(sc.size, 0)} mortality/lapse revision produces a locked-in FCF change of ${zar(yrRow.deltaFcf)}, exhausting the pre-change CSM (${zar(Math.abs(yrRow.csmAdjustment))} absorbed) and creating a closing Loss Component of ${zar(yrRow.lossClose)} (${zar(yrRow.lossRecognised)} net loss recognised in P&L).`
          );
        } else {
          parts.push(
            `At the end of Year ${sc.year}, the ${dirWord} ${signStr}${pct(sc.size, 0)} mortality/lapse revision changes locked-in FCF by ${zar(yrRow.deltaFcf)}, which is ${yrRow.lossRecognised !== 0 ? 'partially applied to the Loss Component (' + zar(yrRow.lossRecognised) + ') and ' : ''}absorbed through a ${zar(yrRow.csmAdjustment)} CSM unlock, leaving ${zar(yrRow.csmClose)} closing CSM.`
          );
        }
      }
      if (sc.rateShock !== 0) {
        const bps = Math.round(sc.rateShock * 10000);
        parts.push(
          `Under the General Measurement Model, the ${bps > 0 ? '+' : ''}${bps} bps current discount-rate shift at Year ${sc.year} does not unlock the CSM (which stays anchored to the locked-in curve); instead it flows through Insurance Finance Expense (${zar(yrRow.deltaFinance)} rate-change impact in Year ${sc.year}).`
        );
      }
    } else {
      parts.push(
        `With no mid-term assumption changes, the CSM accretes ${zar(totals.csmAccretion)} of locked-in interest and releases ${zar(totals.csmRelease)} smoothly over coverage units.`
      );
    }

    parts.push(
      `Across the full ${inputs.termYears}-year coverage period, cumulative IFRS 17 profit before tax is ${zar(totals.profit)}, reconciling identically to lifetime net cash flows (${zar(netCash)}): IFRS 17 changes the timing and attribution of profit emergence, never total lifetime cash profit.`
    );

    return parts.join(' ');
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = elem('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function run() {
    try {
      // Disable shock-size control visually when direction is 'none'
      const noNonFinShock = $('if17-direction').value === 'none';
      $('if17-shock-size').disabled = noNonFinShock;

      const raw = readInputs();
      const result = M.project(raw);
      state = { result };

      const { initial, inputs, totals } = result;
      const sc = inputs.scenario;
      const stepLabel = inputs.stepsPerYear === 12 ? 'monthly steps aggregated to annual' : 'annual steps';
      const shockSummary =
        sc.direction === 'none' && sc.rateShock === 0
          ? 'no mid-term assumption shock'
          : `${sc.direction !== 'none' ? sc.direction + ' ' + pct(sc.size, 0) + ' decrement revision' : 'unchanged decrements'}${sc.rateShock !== 0 ? ' + ' + Math.round(sc.rateShock * 10000) + ' bps rate shift' : ''} at end of Year ${sc.year}`;

      $('if17-status').textContent =
        `Synthetic cohort: ${intFmt.format(inputs.policies)} policies · ${zar(inputs.sumAssured)} sum assured · ${pct(inputs.premiumRate, 2)} premium rate · ${pct(inputs.curve.baseRate, 1)} locked-in base spot (+1.0% slope) · ${stepLabel} · ${shockSummary}.`;

      const metrics = $('if17-metrics');
      metrics.replaceChildren();
      const cards = [
        [zarShort(initial.bel), `Initial BEL (${zar(initial.bel)})`, false],
        [zarShort(initial.riskAdjustment), `Initial Risk Adjustment (${pct(inputs.confidenceLevel, 0)} conf.)`, false],
        initial.onerous
          ? [zarShort(initial.lossComponent), `Day-1 Loss Component (CSM = R0)`, true]
          : [zarShort(initial.csm), `Initial CSM (${zar(initial.csm)})`, false],
        [zarShort(totals.revenue), `Lifetime Insurance Revenue`, false],
        [zarShort(totals.insuranceServiceResult), `Lifetime Service Result`, totals.insuranceServiceResult < -0.5],
        [zarShort(totals.profit), `Lifetime Profit Before Tax`, totals.profit < -0.5]
      ];
      cards.forEach(([val, label, alert]) => {
        const box = elem('div', undefined, alert ? 'if17-metric-alert' : '');
        box.append(elem('strong', val), elem('span', label));
        metrics.append(box);
      });

      renderTables(result);
      $('if17-interpretation').textContent = buildInterpretation(result);
      renderCharts();
    } catch (error) {
      const prefix = (M.InputError && error instanceof M.InputError) ? 'Input error: ' : 'Calculation error: ';
      $('if17-status').textContent = prefix + error.message;
    }
  }

  $('if17-preset').addEventListener('change', () => {
    const key = $('if17-preset').value;
    if (PRESETS[key]) {
      applyPresetValues(PRESETS[key]);
      run();
    }
  });

  $('if17-reset').addEventListener('click', () => {
    $('if17-preset').value = 'default';
    applyPresetValues(PRESETS.default);
    run();
  });

  CONTROL_IDS.forEach(id => {
    $(id).addEventListener('change', () => {
      $('if17-preset').value = 'custom';
      run();
    });
  });

  $('if17-download-csv').addEventListener('click', () => {
    if (!state) return;
    download('ifrs17-csm-rollforward.csv', M.toCsv(state.result), 'text/csv');
  });

  $('if17-download-json').addEventListener('click', () => {
    if (!state) return;
    download(
      'ifrs17-gmm-projection.json',
      JSON.stringify(M.buildExport(state.result), null, 2),
      'application/json'
    );
  });

  applyPresetValues(PRESETS.default);
  run();

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderCharts, 100);
  });
}());
