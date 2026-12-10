(function () {
  'use strict';

  const M = window.CellCaptiveModel;
  const $ = id => document.getElementById(id);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const INK = '#263f51';
  const MUTED = '#465d6d';

  /* ---------- Formatting (ZAR) ---------- */

  const num = (x, digits = 1) => x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = x => (x < -1e-9 ? '−' : '');
  const rm = (x, digits = 1) => `${sign(x)}R${num(Math.abs(x) / 1e6, digits)}m`;
  const mm = x => `${sign(x)}${num(Math.abs(x) / 1e6, 2)}`;
  const pct = (x, digits = 1) => `${sign(x)}${num(Math.abs(x) * 100, digits)}%`;

  /* ---------- DOM helpers ---------- */

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function svgEl(tag, attrs = {}, text) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = el('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fillTable(bodyId, rows, { highlightLast = false } = {}) {
    const body = $(bodyId);
    body.replaceChildren();
    rows.forEach((cells, index) => {
      const tr = el('tr');
      if (highlightLast && index === rows.length - 1) tr.className = 'cc-current';
      cells.forEach((value, column) => {
        const cell = column === 0 ? el('th', value) : el('td', value);
        if (column === 0) cell.setAttribute('scope', 'row');
        tr.append(cell);
      });
      body.append(tr);
    });
  }

  function legend(id, items) {
    const list = $(id);
    list.replaceChildren();
    items.forEach(({ color, label, kind = 'box' }) => {
      const item = el('li');
      const swatch = el('i');
      swatch.className = `cc-swatch cc-${kind}`;
      swatch.style.setProperty('--swatch', color);
      item.append(swatch, document.createTextNode(label));
      list.append(item);
    });
  }

  /* ---------- Controls ---------- */

  const controls = Array.from(document.querySelectorAll('[data-param]'));
  const unitFactor = control => Number(control.dataset.factor || 1);

  function readParams() {
    const params = {};
    controls.forEach(control => {
      const key = control.dataset.param;
      if (control.type === 'checkbox') params[key] = control.checked;
      else if (control.dataset.type === 'text') params[key] = control.value;
      else if (control.value === '') params[key] = NaN;
      else params[key] = Number((Number(control.value) * unitFactor(control)).toPrecision(12));
    });
    return params;
  }

  function readSimulation() {
    return { paths: Number($('cc-paths').value), seed: $('cc-seed').value === '' ? NaN : Number($('cc-seed').value) };
  }

  function showOutputs() {
    controls.forEach(control => {
      const output = $(`${control.id}-out`);
      if (output) output.textContent = `${control.value}${control.dataset.unit || ''}`;
    });
  }

  function writeParams(params) {
    controls.forEach(control => {
      const value = params[control.dataset.param];
      if (control.type === 'checkbox') control.checked = value;
      else if (control.dataset.type === 'text') control.value = value;
      else control.value = String(Number((value / unitFactor(control)).toPrecision(10)));
    });
    syncAdverseYearOptions();
    showOutputs();
  }

  // The adverse year must fall inside the projection horizon.
  function syncAdverseYearOptions() {
    const years = Number($('cc-years').value);
    const select = $('cc-adverseYear');
    Array.from(select.options).forEach(option => { option.disabled = Number(option.value) > years; });
    if (Number(select.value) > years) select.value = '0';
  }

  /* ---------- Charts ---------- */

  function niceAxis(min, max, target = 5) {
    const span = max > min ? max - min : 1;
    const raw = span / target;
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(s => s * magnitude).find(s => s >= raw);
    const low = Math.floor(min / step + 1e-9) * step;
    const high = Math.max(Math.ceil(max / step - 1e-9) * step, low + step);
    const ticks = [];
    for (let t = low; t <= high + step / 1e6; t += step) ticks.push(Number(t.toPrecision(12)));
    return { min: low, max: high, ticks };
  }

  // Category x-axis (years or bins) with a numeric y-axis.
  function makePlot(id, { labels, axis, yFormat, xTitle, yTitle, desc, labelEvery = 1 }) {
    const host = $(id);
    host.replaceChildren();
    const ariaLabel = host.getAttribute('aria-label');
    const width = Math.max(300, host.clientWidth);
    const height = 340;
    const margin = { left: 62, right: 16, top: 30, bottom: 56 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;
    const band = innerWidth / labels.length;
    const x = index => margin.left + band * (index + 0.5);
    const y = value => margin.top + innerHeight * (1 - (Math.min(axis.max, Math.max(axis.min, value)) - axis.min) / (axis.max - axis.min));
    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': ariaLabel });
    svg.append(svgEl('title', {}, ariaLabel), svgEl('desc', {}, desc));
    axis.ticks.forEach(tick => {
      svg.append(svgEl('line', { x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick), stroke: tick === 0 ? '#8394a0' : '#e0e8ed' }));
      svg.append(svgEl('text', { x: margin.left - 8, y: y(tick) + 4, 'text-anchor': 'end', fill: MUTED, 'font-size': 12 }, yFormat(tick)));
    });
    labels.forEach((label, index) => {
      if (index % labelEvery) return;
      svg.append(svgEl('text', { x: x(index), y: height - margin.bottom + 20, 'text-anchor': 'middle', fill: MUTED, 'font-size': 12 }, label));
    });
    svg.append(svgEl('text', { x: margin.left + innerWidth / 2, y: height - 8, 'text-anchor': 'middle', fill: INK, 'font-size': 12 }, xTitle));
    svg.append(svgEl('text', { x: margin.left, y: 16, fill: INK, 'font-size': 12 }, yTitle));
    host.append(svg);
    return { svg, x, y, band, left: margin.left, right: width - margin.right, top: margin.top, bottom: height - margin.bottom };
  }

  const linePath = points => points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');

  function drawLine(plot, values, { color, width = 2.5, dash = '', markers = true, title }) {
    const points = values.map((v, i) => [plot.x(i), plot.y(v)]);
    plot.svg.append(svgEl('path', { d: linePath(points), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-dasharray': dash }));
    if (markers) {
      points.forEach(([px, py], i) => {
        const dot = svgEl('circle', { cx: px, cy: py, r: 3.5, fill: color });
        dot.append(svgEl('title', {}, title(i)));
        plot.svg.append(dot);
      });
    }
  }

  const WATERFALL_SERIES = [
    { key: 'commission', label: 'Commission to cell owner', color: '#a8752a' },
    { key: 'insurerFees', label: 'Insurer fronting & admin fees', color: '#425b79' },
    { key: 'expenses', label: 'Cell expenses', color: '#8a9ba8' },
    { key: 'reinsurancePremium', label: 'Reinsurance premium (net of ceding commission)', color: '#7a5aa6' },
    { key: 'netClaims', label: 'Claims net of reinsurance recoveries', color: '#b14a53' },
    { key: 'underwritingResult', label: 'Underwriting result', color: '#167f78' },
    { key: 'investmentIncome', label: 'Investment income', color: '#4f9d69' }
  ];

  function drawWaterfall(rows) {
    const stacks = rows.map(row => {
      let up = 0;
      let down = 0;
      return WATERFALL_SERIES.map(series => {
        const value = row[series.key];
        const base = value >= 0 ? up : down;
        if (value >= 0) up += value; else down += value;
        return { series, value, from: base, to: base + value };
      });
    });
    const highest = Math.max(...stacks.map(s => Math.max(...s.map(p => Math.max(p.from, p.to)))), ...rows.map(r => r.gwp));
    const lowest = Math.min(0, ...stacks.map(s => Math.min(...s.map(p => Math.min(p.from, p.to)))));
    const plot = makePlot('cc-chart-waterfall', {
      labels: rows.map(r => `Y${r.year}`),
      axis: niceAxis(lowest, highest * 1.04),
      yFormat: v => num(v / 1e6, 0),
      xTitle: 'Projection year',
      yTitle: 'Rand millions (premium split into uses)',
      desc: 'Stacked bars per year show where each rand of premium goes: commission, fees, expenses, reinsurance, claims and the result. A tick marks gross written premium. Values are in the table below.'
    });
    const barWidth = Math.min(54, plot.band * 0.66);
    stacks.forEach((pieces, index) => {
      pieces.forEach(({ series, value, from, to }) => {
        const top = plot.y(Math.max(from, to));
        const bottom = plot.y(Math.min(from, to));
        const rect = svgEl('rect', { x: plot.x(index) - barWidth / 2, y: top, width: barWidth, height: Math.max(0, bottom - top), fill: series.color });
        rect.append(svgEl('title', {}, `Year ${rows[index].year}, ${series.label}: ${rm(value, 2)}`));
        plot.svg.append(rect);
      });
      const tick = svgEl('line', { x1: plot.x(index) - barWidth / 2 - 4, x2: plot.x(index) + barWidth / 2 + 4, y1: plot.y(rows[index].gwp), y2: plot.y(rows[index].gwp), stroke: '#111', 'stroke-width': 2 });
      tick.append(svgEl('title', {}, `Year ${rows[index].year} gross written premium: ${rm(rows[index].gwp, 2)}`));
      plot.svg.append(tick);
    });
    legend('cc-legend-waterfall', [
      ...WATERFALL_SERIES.map(({ label, color }) => ({ label, color })),
      { label: 'Gross written premium', color: '#111', kind: 'line' }
    ]);
  }

  function drawCapitalLines(rows, params) {
    const series = [rows.map(r => r.closingEquity), rows.map(r => r.requiredCapital), rows.map(r => r.targetCapital)];
    const plot = makePlot('cc-chart-capital', {
      labels: rows.map(r => `Y${r.year}`),
      axis: niceAxis(0, Math.max(...series.flat()) * 1.06),
      yFormat: v => num(v / 1e6, 0),
      xTitle: 'Projection year (year-end, after profit share)',
      yTitle: 'Rand millions',
      desc: 'Lines compare year-end cell capital with required capital and with required capital plus the management buffer.'
    });
    drawLine(plot, series[2], { color: '#a8752a', dash: '7 4', width: 2, title: i => `Year ${i + 1} target capital (required + ${pct(params.capitalBuffer, 0)} buffer): ${rm(series[2][i], 2)}` });
    drawLine(plot, series[1], { color: '#b14a53', title: i => `Year ${i + 1} required capital: ${rm(series[1][i], 2)}` });
    drawLine(plot, series[0], { color: '#167f78', title: i => `Year ${i + 1} cell capital: ${rm(series[0][i], 2)}` });
    legend('cc-legend-capital', [
      { label: 'Cell capital', color: '#167f78', kind: 'line' },
      { label: 'Required capital', color: '#b14a53', kind: 'line' },
      { label: `Required + ${pct(params.capitalBuffer, 0)} buffer`, color: '#a8752a', kind: 'dash' }
    ]);
  }

  const RATIO_CAP = 6;

  function drawFan(stochastic, rows, params) {
    const fan = stochastic.capitalRatioByYear;
    const rawMax = Math.max(...fan.map(f => f.p95), 1 + params.capitalBuffer);
    const axis = niceAxis(0, Math.min(rawMax * 1.06, RATIO_CAP));
    const plot = makePlot('cc-chart-fan', {
      labels: fan.map(f => `Y${f.year}`),
      axis,
      yFormat: v => `${Math.round(v * 100)}%`,
      xTitle: 'Projection year',
      yTitle: `Cell capital ÷ required capital${rawMax * 1.06 > RATIO_CAP ? ` (axis capped at ${RATIO_CAP * 100}%)` : ''}`,
      desc: 'Fan chart of the simulated capital ratio: shaded band between the 5th and 95th percentile with the median as a line. A dashed line marks 100%, the point at which capital equals the requirement.'
    });
    const upper = fan.map((f, i) => [plot.x(i), plot.y(f.p95)]);
    const lower = fan.map((f, i) => [plot.x(i), plot.y(f.p05)]).reverse();
    plot.svg.append(svgEl('path', { d: `${linePath(upper)} ${linePath(lower).replace('M', 'L')} Z`, fill: '#167f78', 'fill-opacity': 0.18, stroke: 'none' }));
    [['100% (capital = requirement)', 1, '#b14a53', '6 4'], [`${pct(1 + params.capitalBuffer, 0)} (requirement + buffer)`, 1 + params.capitalBuffer, '#a8752a', '2 4']].forEach(([label, level, color, dash]) => {
      const line = svgEl('line', { x1: plot.left, x2: plot.right, y1: plot.y(level), y2: plot.y(level), stroke: color, 'stroke-width': 1.5, 'stroke-dasharray': dash });
      line.append(svgEl('title', {}, label));
      plot.svg.append(line);
    });
    drawLine(plot, fan.map(f => f.p95), { color: '#167f78', width: 1, markers: false });
    drawLine(plot, fan.map(f => f.p05), { color: '#167f78', width: 1, markers: false });
    drawLine(plot, fan.map(f => f.p50), { color: '#167f78', width: 3, title: i => `Year ${i + 1} capital ratio: 5th ${pct(fan[i].p05, 0)}, median ${pct(fan[i].p50, 0)}, 95th ${pct(fan[i].p95, 0)}` });
    drawLine(plot, rows.map(r => r.capitalRatio), { color: '#263f51', width: 1.5, dash: '1 4', markers: false });
    legend('cc-legend-fan', [
      { label: 'Median', color: '#167f78', kind: 'line' },
      { label: '5th–95th percentile', color: '#167f78', kind: 'band' },
      { label: 'Deterministic base case', color: '#263f51', kind: 'dot' },
      { label: '100% of required capital', color: '#b14a53', kind: 'dash' },
      { label: 'Required + buffer', color: '#a8752a', kind: 'dot' }
    ]);
  }

  function drawHistogram(stochastic) {
    const { histogram } = stochastic;
    const bins = histogram.shares.length;
    const labels = ['Nil', ...histogram.shares.map((_, i) => num(histogram.edges[i] / 1e6, 0))];
    const shares = [histogram.nilShare, ...histogram.shares];
    const plot = makePlot('cc-chart-hist', {
      labels,
      axis: niceAxis(0, Math.max(...shares) * 100 * 1.08),
      yFormat: v => `${num(v, 0)}%`,
      xTitle: 'Cumulative profit share to the cell owner over the horizon (R m, lower edge of each bin)',
      yTitle: 'Share of simulated paths',
      desc: 'Histogram of cumulative profit share across simulated paths. The first bar counts paths that paid no profit share at all.',
      labelEvery: Math.ceil((bins + 1) / 9)
    });
    const barWidth = plot.band * 0.86;
    shares.forEach((share, index) => {
      const top = plot.y(share * 100);
      const rect = svgEl('rect', { x: plot.x(index) - barWidth / 2, y: top, width: barWidth, height: plot.bottom - top, fill: index === 0 ? '#b14a53' : '#167f78' });
      const range = index === 0 ? 'no profit share' : `R${num(histogram.edges[index - 1] / 1e6, 1)}m to R${num(histogram.edges[index] / 1e6, 1)}m`;
      rect.append(svgEl('title', {}, `${range}: ${pct(share)} of paths`));
      plot.svg.append(rect);
    });
    if (histogram.edges[bins] > 0 && stochastic.meanDividends > 0) {
      const position = plot.left + plot.band * (1 + stochastic.meanDividends / (histogram.edges[bins] / bins));
      const marker = svgEl('line', { x1: position, x2: position, y1: plot.top, y2: plot.bottom, stroke: '#111', 'stroke-width': 2, 'stroke-dasharray': '5 3' });
      marker.append(svgEl('title', {}, `Mean ${rm(stochastic.meanDividends, 2)}`));
      plot.svg.append(marker);
    }
    legend('cc-legend-hist', [
      { label: 'No profit share paid', color: '#b14a53' },
      { label: 'Positive profit share', color: '#167f78' },
      { label: 'Mean', color: '#111', kind: 'dash' }
    ]);
  }

  /* ---------- Rendering ---------- */

  let state = null;
  let runToken = 0;
  let debounce;

  function metricCard(value, label, note) {
    const box = el('div');
    box.append(el('strong', value), el('span', label), el('small', note));
    return box;
  }

  function renderMetrics({ totals, stochastic, rows, params }) {
    const base = $('cc-metrics-base');
    base.replaceChildren(
      metricCard(rm(totals.dividends), 'Cumulative profit share to cell owner', `base case, ${params.years} years`),
      metricCard(totals.ownerROC === null ? 'n/a' : pct(totals.ownerROC), 'Cell owner return on capital', 'profit share ÷ cell capital-years'),
      metricCard(rm(totals.insurerNetFee), 'Insurer net fee income', 'fronting & admin fees less hosting cost'),
      metricCard(rm(totals.capitalReleased), 'Required capital released', `surplus over target at end: ${rm(rows[rows.length - 1].excessCapital)}`)
    );
    const mc = $('cc-metrics-mc');
    mc.replaceChildren(
      metricCard(rm(stochastic.meanDividends), 'Mean cumulative profit share', `5th–95th percentile ${rm(stochastic.p05Dividends)} to ${rm(stochastic.p95Dividends)}`),
      metricCard(pct(stochastic.probCapitalShortfall), 'Probability of a capital shortfall', 'cell capital below required at any year-end'),
      metricCard(rm(stochastic.meanRetainedShortfall, 2), 'Insurer expected retained shortfall', `mean gross funding ${rm(stochastic.meanGrossFunding, 2)}; worst 5% average ${rm(stochastic.tvar95RetainedShortfall, 1)}`),
      metricCard(stochastic.insurerROC === null ? 'n/a' : pct(stochastic.insurerROC), 'Insurer return on capital', 'net fees less expected shortfall ÷ insurer capital')
    );
  }

  function renderTables({ rows, stochastic }) {
    const sum = key => rows.reduce((total, row) => total + row[key], 0);
    fillTable('cc-waterfall-body', [
      ...rows.map(r => [`Year ${r.year}`, mm(r.gwp), mm(r.commission), mm(r.insurerFees), mm(r.reinsurancePremium), mm(r.grossClaims), mm(r.reinsuranceRecoveries), mm(r.investmentIncome), mm(r.expenses), mm(r.profit)]),
      ['Total', mm(sum('gwp')), mm(sum('commission')), mm(sum('insurerFees')), mm(sum('reinsurancePremium')), mm(sum('grossClaims')), mm(sum('reinsuranceRecoveries')), mm(sum('investmentIncome')), mm(sum('expenses')), mm(sum('profit'))]
    ], { highlightLast: true });
    fillTable('cc-capital-body', rows.map(r => [`Year ${r.year}`, mm(r.closingEquity), mm(r.requiredCapital), mm(r.targetCapital), pct(r.capitalRatio, 0), mm(r.dividend), mm(r.funding), mm(r.deficitBalance), mm(r.capitalReleased)]));
    fillTable('cc-fan-body', stochastic.capitalRatioByYear.map(f => [`Year ${f.year}`, pct(f.p05, 0), pct(f.p50, 0), pct(f.p95, 0), pct(f.probShortfall)]));
    const { histogram } = stochastic;
    fillTable('cc-hist-body', [
      ['Nil (no profit share)', pct(histogram.nilShare)],
      ...histogram.shares.map((share, i) => [`R${num(histogram.edges[i] / 1e6, 1)}m to R${num(histogram.edges[i + 1] / 1e6, 1)}m`, pct(share)])
    ]);
  }

  function renderComparison(comparison) {
    fillTable('cc-compare-body', comparison.map(c => [c.label, rm(c.meanDividends), rm(c.p05Dividends), pct(c.probCapitalShortfall), pct(c.probInsurerFunding), rm(c.meanGrossFunding, 2), rm(c.meanRetainedShortfall, 2), rm(c.tvar95RetainedShortfall, 1)]), { highlightLast: true });
  }

  function renderCharts() {
    if (!state) return;
    drawWaterfall(state.rows);
    drawCapitalLines(state.rows, state.params);
    drawFan(state.stochastic, state.rows, state.params);
    drawHistogram(state.stochastic);
  }

  function describeScenario(params, sim) {
    const preset = $('cc-preset').selectedOptions[0].textContent;
    return `${preset} · ${params.years} years · year-1 premium ${rm(params.initialPremium)} · growth ${pct(params.premiumGrowth)} a year · expected loss ratio ${pct(params.expectedLossRatio, 0)} · quota share ${pct(params.quotaShare, 0)}${params.stopLoss ? ' + stop-loss' : ''} · ${sim.paths.toLocaleString('en-US')} simulated paths, seed ${sim.seed} · synthetic data, tax ignored.`;
  }

  function run() {
    const token = ++runToken;
    const status = $('cc-status');
    status.classList.remove('cc-error');
    try {
      const params = M.validateParams(readParams());
      const sim = readSimulation();
      const rows = M.projectCell(params);
      const totals = M.summariseAccount(rows, params);
      const stochastic = M.simulate(params, sim);
      state = { params, sim, rows, totals, stochastic, comparison: null };
      status.textContent = describeScenario(params, sim);
      renderMetrics(state);
      renderTables(state);
      renderCharts();
      $('cc-compare-body').replaceChildren();
      $('cc-compare-status').textContent = 'Comparing structures…';
      // The seven-structure comparison is the slowest step; run it after the main view has painted.
      setTimeout(() => {
        if (token !== runToken) return;
        state.comparison = M.compareStructures(params, sim);
        renderComparison(state.comparison);
        $('cc-compare-status').textContent = `Same ${sim.paths.toLocaleString('en-US')} claims paths and seed ${sim.seed} for every row, so differences come from the structure, not from sampling noise.`;
      }, 30);
    } catch (error) {
      status.textContent = `Cannot run this scenario: ${error.message}`;
      status.classList.add('cc-error');
    }
  }

  function scheduleRun() {
    clearTimeout(debounce);
    debounce = setTimeout(run, 200);
  }

  /* ---------- Events ---------- */

  $('cc-controls').addEventListener('input', event => {
    if (event.target.id === 'cc-preset') {
      if (event.target.value === 'custom') return;
      writeParams(M.applyPreset(event.target.value));
      run();
      return;
    }
    if (event.target.id === 'cc-years') syncAdverseYearOptions();
    if (event.target.dataset.param) $('cc-preset').value = 'custom';
    showOutputs();
    scheduleRun();
  });

  $('cc-download-csv').addEventListener('click', () => {
    if (state) download('cell-captive-base-case.csv', M.accountToCsv(state.rows), 'text/csv');
  });

  $('cc-download-json').addEventListener('click', () => {
    if (!state) return;
    const { params, sim, rows, totals, stochastic, comparison } = state;
    download('cell-captive-results.json', JSON.stringify({
      disclaimer: M.DISCLAIMER,
      currency: 'ZAR',
      parameters: params,
      simulation: sim,
      baseCaseAccount: rows,
      baseCaseTotals: totals,
      stochasticSummary: stochastic,
      structureComparison: comparison
    }, null, 2), 'application/json');
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderCharts, 120);
  });

  writeParams(M.applyPreset('baseline'));
  run();
}());
