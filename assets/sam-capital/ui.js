(function () {
  'use strict';

  const M = window.SamCapital;
  const D = window.SamCapitalData;
  const $ = id => document.getElementById(id);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const COLORS = {navy: '#0d2742', teal: '#167f78', red: '#b14a53', blue: '#425b79', amber: '#a8752a', grid: '#e0e8ed', axis: '#8394a0', text: '#263f51', muted: '#465d6d'};
  const BANDS = {red: '#b14a53', amber: '#c9962f', green: '#2d8a5b'};
  const SIM_CHUNK = 5000;

  let config = D.defaultConfig();
  let stress = {mode: 'none'};
  let result = null;
  let position = null;
  let erosion = [];
  let simulation = null; // {result, meta}: last finished simulation
  let running = null; // handle of the in-flight simulation, if any

  // ---------------------------------------------------------------- formatting
  const groupedNumber = new Intl.NumberFormat('en-ZA', {maximumFractionDigits: 0});
  const rand = value => `${value < 0 ? '−' : ''}R${groupedNumber.format(Math.abs(Math.round(value)))} m`;
  const plain = value => groupedNumber.format(Math.round(value));
  const pct = (value, digits = 1) => `${(100 * value).toFixed(digits)}%`;
  const signedPct = (value, digits = 2) => `${value >= 0 ? '+' : '−'}${Math.abs(100 * value).toFixed(digits)}%`;
  const signedRand = value => `${value >= 0 ? '+' : '−'}${rand(Math.abs(value))}`;
  const fixed = (value, digits = 2) => value.toFixed(digits).replace('-', '−');
  const parseNumber = text => (text.trim() === '' ? Number.NaN : Number(text));

  // ---------------------------------------------------------------- DOM helpers
  function h(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    children.forEach(child => node.append(child));
    return node;
  }

  function svgNode(tag, attributes = {}, text) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function appendRow(tbody, cells, options = {}) {
    const row = h('tr');
    if (options.className) row.className = options.className;
    cells.forEach((cell, index) => row.append(index === 0 ? h('th', {scope: 'row'}, cell) : h('td', {}, cell)));
    tbody.append(row);
  }

  function setMetrics(host, items) {
    host.replaceChildren();
    items.forEach(({value, label, className}) => {
      const box = h('div', className ? {class: className} : {});
      box.append(h('strong', {}, value), h('span', {}, label));
      host.append(box);
    });
  }

  // Create an accessible responsive SVG inside a host div; width follows the container.
  function createChart(hostId, height) {
    const host = $(hostId);
    host.replaceChildren();
    const width = Math.max(290, host.clientWidth);
    const svg = svgNode('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img'});
    host.append(svg);
    return {host, svg, width, height};
  }

  function describeChart(chart, summary) {
    const title = chart.host.getAttribute('data-title');
    chart.svg.setAttribute('aria-label', `${title}. ${summary}`);
    chart.svg.prepend(svgNode('title', {}, title), svgNode('desc', {}, summary));
  }

  // Round an axis maximum up to 1, 2 or 5 times a power of ten and return the tick values.
  function niceAxis(maximum, targetTicks = 4) {
    const rawStep = Math.max(maximum, 1e-9) / targetTicks;
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const step = [1, 2, 5, 10].map(m => m * magnitude).find(s => s >= rawStep);
    const ticks = [];
    for (let value = 0; value <= maximum + step * 0.999; value += step) ticks.push(value);
    return {max: ticks[ticks.length - 1], ticks};
  }

  function wrapLabel(text, maxChars) {
    const lines = [];
    let line = '';
    text.split(' ').forEach(word => {
      if (line && (line + ' ' + word).length > maxChars) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    });
    lines.push(line);
    return lines;
  }

  function addText(svg, x, y, text, options = {}) {
    svg.append(svgNode('text', {x, y, fill: options.fill || COLORS.text, 'font-size': options.size || 11, 'text-anchor': options.anchor || 'start', 'font-weight': options.weight || 'normal'}, text));
  }

  // ---------------------------------------------------------------- inputs
  function matrixSpecs() {
    return [{key: 'modules', title: 'Between modules', labels: config.modules.map(m => m.name), matrix: () => config.moduleCorr},
      ...config.modules.map(module => ({key: module.id, title: module.name, labels: module.risks.map(r => r.name), matrix: () => module.corr}))];
  }

  function buildChargeInputs() {
    const host = $('sc-charges');
    host.replaceChildren();
    config.modules.forEach(module => {
      const card = h('fieldset', {class: 'sc-module'}, h('legend', {}, module.name));
      module.risks.forEach(risk => {
        const id = `sc-charge-${risk.id}`;
        const input = h('input', {id, type: 'number', min: '0', step: 'any', value: String(risk.charge), inputmode: 'decimal'});
        input.addEventListener('input', () => {
          risk.charge = parseNumber(input.value);
          update();
        });
        card.append(h('label', {for: id}, risk.name, input));
      });
      host.append(card);
    });
  }

  function buildCorrelationEditors() {
    const host = $('sc-corr-editor');
    host.replaceChildren();
    matrixSpecs().forEach(spec => {
      const matrix = spec.matrix();
      const table = h('table', {class: 'sc-table sc-matrix'});
      table.append(h('caption', {}, `${spec.title}: illustrative correlations (edit the upper triangle; the lower triangle mirrors it).`));
      const head = h('tr', {}, h('td', {}));
      spec.labels.forEach(label => head.append(h('th', {scope: 'col'}, label)));
      table.append(h('thead', {}, head));
      const body = h('tbody');
      const mirrors = {};
      spec.labels.forEach((rowLabel, i) => {
        const row = h('tr', {}, h('th', {scope: 'row'}, rowLabel));
        spec.labels.forEach((colLabel, j) => {
          if (i === j) {
            row.append(h('td', {}, '1'));
          } else if (i < j) {
            const input = h('input', {type: 'number', min: '-1', max: '1', step: '0.05', value: String(matrix[i][j]), 'aria-label': `Correlation between ${rowLabel} and ${colLabel}`});
            input.addEventListener('input', () => {
              const value = parseNumber(input.value);
              matrix[i][j] = value;
              matrix[j][i] = value;
              mirrors[`${j},${i}`].textContent = Number.isNaN(value) ? '–' : String(value);
              update();
            });
            row.append(h('td', {}, input));
          } else {
            const mirror = h('td', {class: 'sc-mirror'}, String(matrix[i][j]));
            mirrors[`${i},${j}`] = mirror;
            row.append(mirror);
          }
        });
        body.append(row);
      });
      table.append(body);
      host.append(h('div', {class: 'sc-scroll', role: 'region', tabindex: '0', 'aria-label': `${spec.title} correlation matrix editor`}, table));
    });
  }

  function populateScopeSelects() {
    const options = (select, entries) => {
      select.replaceChildren(...entries.map(([value, label]) => h('option', {value}, label)));
    };
    options($('sc-heat-scope'), matrixSpecs().map(spec => [spec.key, spec.title]));
    options($('sc-sim-scope'), [['bscr', 'Between modules (BSCR level)'], ...config.modules.map(m => [m.id, `${m.name} sub-risks`])]);
  }

  function syncGlobalInputs() {
    $('sc-op').value = config.operational;
    $('sc-lac').value = 100 * config.lacRate;
    $('sc-own').value = config.ownFunds;
    $('sc-buffer').value = 100 * config.managementBuffer;
    $('sc-stress-mode').value = config.stress.mode;
    $('sc-stress-factor').value = config.stress.factor;
    $('sc-stress-rho').value = config.stress.rho;
    $('sc-stress-scope').value = config.stress.scope;
    const sim = config.simulation;
    $('sc-sim-count').value = sim.count;
    $('sc-sim-seed').value = sim.seed;
    $('sc-sim-marginal').value = sim.marginal;
    $('sc-sim-sigma').value = sim.sigma;
    $('sc-sim-nu').value = sim.nu;
    $('sc-sim-scope').value = sim.scope;
  }

  function readGlobalInputs() {
    config.operational = parseNumber($('sc-op').value);
    config.lacRate = parseNumber($('sc-lac').value) / 100;
    config.ownFunds = parseNumber($('sc-own').value);
    config.managementBuffer = parseNumber($('sc-buffer').value) / 100;
    const mode = $('sc-stress-mode').value;
    stress = {mode, factor: parseNumber($('sc-stress-factor').value), rho: parseNumber($('sc-stress-rho').value), scope: $('sc-stress-scope').value};
    $('sc-stress-factor').disabled = mode !== 'scalar';
    $('sc-stress-rho').disabled = mode !== 'uniform';
    $('sc-stress-scope').disabled = mode === 'none';
    $('sc-sim-sigma').disabled = $('sc-sim-marginal').value !== 'lognormal';
  }

  // ---------------------------------------------------------------- charts
  function drawBars() {
    const level = $('sc-bar-level').value;
    const rows = level === 'modules'
      ? result.modules.map(m => ({label: m.name, standalone: m.scr, diversified: m.bscrContribution}))
      : result.modules.flatMap(m => m.risks.map(r => ({label: r.name, standalone: r.charge, diversified: r.contribution})));
    rows.push({label: 'Operational (add-on)', standalone: result.operational, diversified: result.operational});
    const rowHeight = 38;
    const margin = {top: 12, right: 58, bottom: 40, left: $('sc-bars').clientWidth < 480 ? 112 : 168};
    const chart = createChart('sc-bars', margin.top + margin.bottom + rows.length * rowHeight);
    const axis = niceAxis(Math.max(...rows.map(r => r.standalone), 1), 4);
    const x = value => margin.left + value / axis.max * (chart.width - margin.left - margin.right);
    axis.ticks.forEach(tick => {
      chart.svg.append(svgNode('line', {x1: x(tick), x2: x(tick), y1: margin.top, y2: chart.height - margin.bottom, stroke: COLORS.grid}));
      addText(chart.svg, x(tick), chart.height - margin.bottom + 16, plain(tick), {anchor: 'middle', fill: COLORS.muted});
    });
    addText(chart.svg, (margin.left + chart.width - margin.right) / 2, chart.height - 6, 'R million, one-year 99.5% (synthetic)', {anchor: 'middle'});
    rows.forEach((row, index) => {
      const top = margin.top + index * rowHeight + 5;
      wrapLabel(row.label, chart.width < 480 ? 16 : 24).slice(0, 2).forEach((line, k, lines) => addText(chart.svg, margin.left - 8, top + 14 + (k - (lines.length - 1) / 2) * 12, line, {anchor: 'end'}));
      [[row.standalone, '#b9c9d4', 'Stand-alone'], [row.diversified, COLORS.teal, 'Diversified contribution']].forEach(([value, color, name], k) => {
        const bar = svgNode('rect', {x: margin.left, y: top + k * 14, width: Math.max(0, x(value) - margin.left), height: 12, fill: color});
        bar.append(svgNode('title', {}, `${row.label} · ${name}: ${rand(value)}`));
        chart.svg.append(bar);
        addText(chart.svg, x(value) + 4, top + k * 14 + 10, plain(value), {size: 10, fill: COLORS.muted});
      });
    });
    describeChart(chart, `Horizontal bars for ${rows.length} items. Total stand-alone ${rand(result.sumCharges)} reduces to a BSCR of ${rand(result.bscr)}; see the tables for every value.`);
  }

  function drawWaterfall() {
    const steps = result.waterfall;
    const margin = {top: 22, right: 12, bottom: 64, left: 54};
    const chart = createChart('sc-waterfall', 360);
    const peak = Math.max(...steps.map(s => s.value), result.sumCharges);
    const axis = niceAxis(peak, 4);
    const y = value => chart.height - margin.bottom - value / axis.max * (chart.height - margin.top - margin.bottom);
    axis.ticks.forEach(tick => {
      chart.svg.append(svgNode('line', {x1: margin.left, x2: chart.width - margin.right, y1: y(tick), y2: y(tick), stroke: COLORS.grid}));
      addText(chart.svg, margin.left - 6, y(tick) + 4, plain(tick), {anchor: 'end', fill: COLORS.muted});
    });
    chart.svg.append(svgNode('line', {x1: margin.left, x2: chart.width - margin.right, y1: y(0), y2: y(0), stroke: COLORS.axis}));
    const slot = (chart.width - margin.left - margin.right) / steps.length;
    const barWidth = Math.min(64, slot * 0.68);
    let cumulative = 0;
    steps.forEach((step, index) => {
      const start = step.kind === 'total' ? 0 : cumulative;
      const end = step.kind === 'total' ? step.value : cumulative + step.value;
      cumulative = end;
      const color = step.kind === 'total' ? COLORS.navy : step.value < 0 ? COLORS.teal : COLORS.amber;
      const left = margin.left + index * slot + (slot - barWidth) / 2;
      const bar = svgNode('rect', {x: left, y: y(Math.max(start, end)), width: barWidth, height: Math.max(1, Math.abs(y(start) - y(end))), fill: color});
      bar.append(svgNode('title', {}, `${step.label}: ${step.kind === 'total' ? rand(step.value) : signedRand(step.value)}`));
      chart.svg.append(bar);
      addText(chart.svg, left + barWidth / 2, y(Math.max(start, end)) - 5, step.kind === 'total' ? plain(step.value) : `${step.value < 0 ? '−' : '+'}${plain(Math.abs(step.value))}`, {size: 10, anchor: 'middle', weight: 'bold'});
      wrapLabel(step.label, Math.max(8, Math.floor(slot / 6.2))).forEach((line, k) => addText(chart.svg, left + barWidth / 2, chart.height - margin.bottom + 15 + k * 12, line, {size: 10, anchor: 'middle', fill: COLORS.muted}));
      if (index < steps.length - 1) chart.svg.append(svgNode('line', {x1: left + barWidth, x2: left + slot, y1: y(end), y2: y(end), stroke: COLORS.axis, 'stroke-dasharray': '3 3'}));
    });
    addText(chart.svg, margin.left, 12, 'R million (synthetic)', {fill: COLORS.muted});
    describeChart(chart, `Waterfall from the sum of stand-alone charges ${rand(result.sumCharges)}, less diversification ${rand(result.diversification.total)}, giving BSCR ${rand(result.bscr)}, plus operational ${rand(result.operational)}, less loss-absorbing capacity ${rand(result.lac)}, giving SCR ${rand(result.scr)}.`);
  }

  // Diverging colour scale for correlations: blue (negative) to white to orange-red (positive).
  function heatColor(value) {
    const t = Math.min(1, Math.abs(value));
    const target = value >= 0 ? [201, 96, 54] : [47, 111, 163];
    const rgb = target.map(channel => Math.round(255 + (channel - 255) * t));
    const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return {fill: `rgb(${rgb.join(',')})`, text: luminance < 0.55 ? '#fff' : '#172633'};
  }

  function selectedMatrix() {
    const key = $('sc-heat-scope').value || 'modules';
    if (key === 'modules') return {title: 'Between modules', labels: result.modules.map(m => m.name), matrix: result.moduleCorr};
    const module = result.modules.find(m => m.id === key);
    return {title: module.name, labels: module.risks.map(r => r.name), matrix: module.corr};
  }

  function drawHeatmap() {
    const {title, labels, matrix} = selectedMatrix();
    const size = labels.length;
    const labelWidth = $('sc-heatmap').clientWidth < 480 ? 112 : 168;
    const top = 26;
    const chart = createChart('sc-heatmap', 0);
    const cell = Math.max(24, Math.min(58, (chart.width - labelWidth - 8) / size));
    const height = top + size * cell + 8;
    chart.svg.setAttribute('viewBox', `0 0 ${chart.width} ${height}`);
    labels.forEach((label, i) => {
      addText(chart.svg, labelWidth + i * cell + cell / 2, top - 8, String(i + 1), {anchor: 'middle', fill: COLORS.muted});
      addText(chart.svg, labelWidth - 8, top + i * cell + cell / 2 + 4, `${i + 1} · ${label.length > 22 ? label.slice(0, 21) + '…' : label}`, {anchor: 'end'});
    });
    matrix.forEach((row, i) => row.forEach((value, j) => {
      const colors = heatColor(value);
      const rect = svgNode('rect', {x: labelWidth + j * cell, y: top + i * cell, width: cell - 1, height: cell - 1, fill: colors.fill});
      rect.append(svgNode('title', {}, `${labels[i]} and ${labels[j]}: correlation ${fixed(value)}`));
      chart.svg.append(rect);
      addText(chart.svg, labelWidth + j * cell + cell / 2, top + i * cell + cell / 2 + 4, fixed(value), {size: cell < 34 ? 9 : 11, anchor: 'middle', fill: colors.text});
    }));
    describeChart(chart, `Correlation heatmap for ${title}, ${size} by ${size}, after any stress. The same values are in the table below the chart.`);

    const table = $('sc-heat-table');
    table.replaceChildren(h('caption', {}, `${title}: effective correlation matrix${stress.mode === 'none' ? '' : ' after the selected stress'} (illustrative).`));
    const headRow = h('tr', {}, h('td', {}));
    labels.forEach(label => headRow.append(h('th', {scope: 'col'}, label)));
    table.append(h('thead', {}, headRow));
    const body = h('tbody');
    matrix.forEach((row, i) => appendRow(body, [labels[i], ...row.map(fixed)]));
    table.append(body);
  }

  function drawHistogram() {
    const chart = createChart('sc-histogram', 340);
    if (!simulation) {
      chart.svg.append(svgNode('text', {x: chart.width / 2, y: 150, 'text-anchor': 'middle', fill: COLORS.muted, 'font-size': 13}, 'Press “Run simulation” to draw the histogram.'));
      describeChart(chart, 'No simulation has been run yet.');
      return;
    }
    const {result: sim} = simulation;
    const {gaussian, student} = sim.losses;
    const low = M.quantileSorted(gaussian, 0.001);
    const high = Math.max(M.quantileSorted(student, 0.9995), M.quantileSorted(gaussian, 0.9995));
    const bins = 60;
    const densities = {gaussian: M.histogram(gaussian, low, high, bins), student: M.histogram(student, low, high, bins)};
    const margin = {top: 56, right: 14, bottom: 46, left: 14};
    const peak = Math.max(...densities.gaussian, ...densities.student);
    const x = value => margin.left + (value - low) / (high - low) * (chart.width - margin.left - margin.right);
    const y = density => chart.height - margin.bottom - density / peak * (chart.height - margin.top - margin.bottom);
    const tickStep = niceAxis(high - low, 4).ticks[1];
    for (let tick = Math.ceil(low / tickStep) * tickStep; tick <= high; tick += tickStep) {
      addText(chart.svg, x(tick), chart.height - margin.bottom + 16, plain(tick), {anchor: 'middle', fill: COLORS.muted});
      chart.svg.append(svgNode('line', {x1: x(tick), x2: x(tick), y1: chart.height - margin.bottom, y2: chart.height - margin.bottom + 4, stroke: COLORS.axis}));
    }
    chart.svg.append(svgNode('line', {x1: margin.left, x2: chart.width - margin.right, y1: chart.height - margin.bottom, y2: chart.height - margin.bottom, stroke: COLORS.axis}));
    addText(chart.svg, chart.width / 2, chart.height - 6, 'Simulated aggregate loss, R million (synthetic)', {anchor: 'middle'});
    const binWidth = (chart.width - margin.left - margin.right) / bins;
    densities.gaussian.forEach((density, i) => {
      if (density > 0) chart.svg.append(svgNode('rect', {x: margin.left + i * binWidth, y: y(density), width: Math.max(0.5, binWidth - 0.5), height: chart.height - margin.bottom - y(density), fill: COLORS.blue, 'fill-opacity': 0.4}));
    });
    const outline = densities.student.map((density, i) => `${i ? 'L' : 'M'}${margin.left + i * binWidth},${y(density)}L${margin.left + (i + 1) * binWidth},${y(density)}`).join('');
    chart.svg.append(svgNode('path', {d: outline, fill: 'none', stroke: COLORS.red, 'stroke-width': 1.6}));
    const markers = [
      {label: `Formula ${plain(sim.formula)}`, value: sim.formula, color: COLORS.teal, dash: ''},
      {label: `Gaussian ${plain(sim.gaussian.var)}`, value: sim.gaussian.var, color: COLORS.blue, dash: '6 3'},
      {label: `t copula ${plain(sim.student.var)}`, value: sim.student.var, color: COLORS.red, dash: '2 3'}
    ];
    markers.forEach((marker, k) => {
      const line = svgNode('line', {x1: x(marker.value), x2: x(marker.value), y1: 48, y2: chart.height - margin.bottom, stroke: marker.color, 'stroke-width': 2, 'stroke-dasharray': marker.dash});
      line.append(svgNode('title', {}, `99.5% VaR: ${marker.label}`));
      chart.svg.append(line);
    });
    // Labels are staggered in rows and anchored away from the chart edges so they stay readable.
    markers.forEach((marker, k) => {
      const anchor = x(marker.value) > chart.width * 0.7 ? 'end' : 'start';
      addText(chart.svg, x(marker.value) + (anchor === 'end' ? -4 : 4), 16 + k * 13, `${marker.label}`, {size: 11, fill: marker.color, anchor, weight: 'bold'});
    });
    describeChart(chart, `Histogram of ${plain(sim.count)} simulated aggregate losses, shown from the 0.1st to the 99.95th percentile. 99.5% VaR: formula ${rand(sim.formula)}, Gaussian copula ${rand(sim.gaussian.var)}, Student-t copula ${rand(sim.student.var)}.`);
  }

  function drawGauge() {
    const chart = createChart('sc-gauge', 96);
    const ratio = position.ratio;
    const target = 1 + config.managementBuffer;
    const maximum = Math.max(2, target * 1.2, ratio * 1.1);
    const left = 12;
    const x = value => left + value / maximum * (chart.width - 2 * left);
    [[0, 1, BANDS.red, 'Below SCR'], [1, target, BANDS.amber, 'Management buffer'], [target, maximum, BANDS.green, 'Above buffered target']].forEach(([from, to, color, label]) => {
      chart.svg.append(svgNode('rect', {x: x(from), y: 34, width: x(to) - x(from), height: 24, fill: color}));
      if (x(to) - x(from) > 70) addText(chart.svg, (x(from) + x(to)) / 2, 50, label, {size: 11, anchor: 'middle', fill: '#fff', weight: 'bold'});
    });
    [[1, '100%'], [target, pct(target, 0)]].forEach(([value, text]) => addText(chart.svg, x(value), 75, text, {size: 10, anchor: 'middle', fill: COLORS.muted}));
    chart.svg.append(svgNode('path', {d: `M${x(ratio)},62 l-7,-12 h14 z`, fill: COLORS.navy, stroke: '#fff'}));
    addText(chart.svg, Math.min(chart.width - 40, Math.max(40, x(ratio))), 22, `Cover ${pct(ratio, 0)}`, {size: 12, anchor: 'middle', weight: 'bold', fill: COLORS.navy});
    describeChart(chart, `Solvency cover ${pct(ratio, 0)}: ${position.label}. Bands: red below 100%, amber up to ${pct(target, 0)}, green above.`);
  }

  // ---------------------------------------------------------------- tables and metrics
  function renderMetrics() {
    const diversification = result.diversification;
    setMetrics($('sc-metrics'), [
      {value: rand(result.scr), label: 'SCR = BSCR + operational − LAC (illustrative)'},
      {value: rand(result.bscr), label: 'Basic SCR after diversification'},
      {value: rand(result.sumCharges), label: 'Sum of stand-alone charges'},
      {value: `${rand(diversification.total)} (${pct(diversification.fraction)})`, label: 'Diversification benefit vs sum of stand-alone'},
      {value: pct(position.ratio, 0), label: `Solvency cover ratio · ${position.label}`, className: `sc-band sc-band-${position.band}`},
      {value: signedRand(position.surplus), label: `Own funds less SCR (target buffer ${signedRand(position.surplusOverTarget)})`}
    ]);
  }

  function renderTables() {
    const modules = $('sc-module-rows');
    modules.replaceChildren();
    result.modules.forEach(m => appendRow(modules, [m.name, rand(m.sumCharges), rand(m.scr), rand(m.withinDiversification), rand(m.bscrContribution), pct(m.share)]));
    appendRow(modules, ['Basic SCR (BSCR)', rand(result.sumCharges), rand(result.sumModuleScr), rand(result.diversification.within), rand(result.bscr), '100.0%'], {className: 'sc-total'});
    appendRow(modules, ['Operational add-on (not diversified)', rand(result.operational), '—', '—', rand(result.operational), '—']);
    appendRow(modules, ['Loss-absorbing capacity (LAC)', '—', '—', '—', signedRand(-result.lac), '—']);
    appendRow(modules, ['SCR', '—', '—', '—', rand(result.scr), '—'], {className: 'sc-total'});

    const risks = $('sc-risk-rows');
    risks.replaceChildren();
    result.modules.forEach(m => m.risks.forEach(r => appendRow(risks, [`${m.name} · ${r.name}`, rand(r.charge), rand(r.contribution), pct(r.charge > 0 ? r.contribution / r.charge : 0, 0), fixed(r.marginal, 3)])));

    const rows = $('sc-erosion-rows');
    rows.replaceChildren();
    erosion.forEach(row => appendRow(rows, [row.label, rand(row.bscr), rand(row.scr), rand(row.diversification), pct(row.fraction), pct(config.ownFunds / row.scr, 0)]));
  }

  function renderOutputs() {
    renderMetrics();
    renderTables();
    drawBars();
    drawWaterfall();
    drawHeatmap();
    drawGauge();
    drawHistogram();
  }

  // ---------------------------------------------------------------- simulation
  function describeMarginal(sim) {
    return sim.marginal === 'normal' ? 'normal marginals' : `lognormal marginals (σ = ${sim.sigma})`;
  }

  function renderSimulation() {
    const rows = $('sc-sim-rows');
    rows.replaceChildren();
    const tails = $('sc-tail-rows');
    tails.replaceChildren();
    if (!simulation) {
      $('sc-sim-note').textContent = '';
      return;
    }
    const {result: sim, meta} = simulation;
    appendRow(rows, ['Square-root formula', rand(sim.formula), '—', '—', '—', '—']);
    [['Gaussian copula', sim.gaussian], [`Student-t copula (ν = ${sim.nu})`, sim.student]].forEach(([label, v]) => {
      appendRow(rows, [label, rand(v.var), `${signedRand(v.gap)} (${signedPct(v.gapFraction)})`, rand(v.standardError), `${rand(v.ci95[0])} to ${rand(v.ci95[1])}`, fixed(v.gapInStandardErrors, 1)]);
    });
    meta.labels.forEach((labelI, i) => meta.labels.forEach((labelJ, j) => {
      if (j <= i) return;
      appendRow(tails, [`${labelI} / ${labelJ}`, fixed(meta.corr[i][j]), pct(M.tailDependence(meta.corr[i][j], sim.nu), 1), meta.corr[i][j] >= 1 ? '100.0%' : '0.0%']);
    }));
    const gaussianExact = sim.marginal === 'normal';
    $('sc-sim-note').textContent = `${plain(sim.count)} scenarios, seed ${sim.seed}, ${describeMarginal(sim)}, scope: ${meta.scope}. ` +
      (gaussianExact
        ? `With normal marginals the Gaussian-copula aggregate is exactly normal, so the formula is exact in theory: the Gaussian gap of ${signedPct(sim.gaussian.gapFraction)} is ${Math.abs(sim.gaussian.gapInStandardErrors).toFixed(1)} standard errors of sampling noise. `
        : `With skewed lognormal marginals the aggregate is no longer normal, so the normal-based formula is only an approximation: the Gaussian gap is ${signedPct(sim.gaussian.gapFraction)} (${Math.abs(sim.gaussian.gapInStandardErrors).toFixed(1)} standard errors). `) +
      `The t copula, with the same correlations but tail dependence, moves the 99.5% VaR by ${signedPct(sim.student.var / sim.gaussian.var - 1)} relative to the Gaussian copula — a risk the correlation-matrix formula cannot see.`;
  }

  function currentKey() {
    return JSON.stringify({config, stress, sim: simulationInputs()});
  }

  function simulationInputs() {
    return {count: parseNumber($('sc-sim-count').value), seed: parseNumber($('sc-sim-seed').value), marginal: $('sc-sim-marginal').value, sigma: parseNumber($('sc-sim-sigma').value), nu: parseNumber($('sc-sim-nu').value), scope: $('sc-sim-scope').value};
  }

  function simulationTarget(scope) {
    if (scope === 'bscr') return {labels: result.modules.map(m => m.name), charges: result.modules.map(m => m.scr), corr: result.moduleCorr, scope: 'between modules (BSCR level)'};
    const module = result.modules.find(m => m.id === scope);
    return {labels: module.risks.map(r => r.name), charges: module.risks.map(r => r.charge), corr: module.corr, scope: `${module.name} sub-risks`};
  }

  function setSimStatus(text, isError = false) {
    const status = $('sc-sim-status');
    status.textContent = text;
    status.classList.toggle('sc-error', isError);
  }

  function setRunning(isRunning) {
    $('sc-run').disabled = isRunning;
    $('sc-cancel').hidden = !isRunning;
    $('sc-progress').hidden = !isRunning;
  }

  function runSimulation() {
    if (running || !result) {
      if (!result) setSimStatus('Fix the capital inputs above before running the simulation.', true);
      return;
    }
    const inputs = simulationInputs();
    const target = simulationTarget(inputs.scope);
    let engine;
    try {
      engine = M.createSimulation({charges: target.charges, corr: target.corr, count: inputs.count, seed: inputs.seed, marginal: inputs.marginal, sigma: inputs.sigma, nu: inputs.nu});
    } catch (error) {
      setSimStatus(error.message, true);
      return;
    }
    const key = currentKey();
    running = {cancelled: false};
    const handle = running;
    setRunning(true);
    setSimStatus('Simulating…');
    const progress = $('sc-progress');
    (function tick() {
      if (handle.cancelled) {
        running = null;
        setRunning(false);
        setSimStatus('Simulation cancelled.');
        return;
      }
      const fraction = engine.step(SIM_CHUNK);
      progress.value = fraction;
      progress.textContent = pct(fraction, 0);
      setSimStatus(`Simulating… ${pct(fraction, 0)} (${plain(engine.completed)} of ${plain(engine.count)})`);
      if (fraction < 1) {
        setTimeout(tick, 0);
        return;
      }
      simulation = {result: engine.finish(), meta: {...target, key}};
      running = null;
      setRunning(false);
      setSimStatus(`Finished ${plain(inputs.count)} scenarios.`);
      renderSimulation();
      drawHistogram();
      markSimulationFreshness();
    }());
  }

  function markSimulationFreshness() {
    const stale = Boolean(simulation) && simulation.meta.key !== currentKey();
    $('sc-sim-results').classList.toggle('sc-stale', stale);
    $('sc-sim-stale').textContent = stale ? 'Inputs have changed since the last run. Press “Run simulation” to refresh these results.' : '';
  }

  // ---------------------------------------------------------------- orchestration
  function erosionScenarios() {
    const uniform = rho => ({label: `All correlations → ${rho.toFixed(2)} (both levels)`, stress: {mode: 'uniform', rho, scope: 'both'}});
    return [{label: stress.mode === 'none' ? 'Current setting (no stress)' : 'Current setting (with selected stress)', stress},
      {label: 'Base correlations (no stress)', stress: {mode: 'none'}},
      {label: 'Correlation scalar × 1.5 (capped, repaired if needed)', stress: {mode: 'scalar', factor: 1.5, scope: 'both'}},
      uniform(0.25), uniform(0.5), uniform(0.75), uniform(1)];
  }

  function update() {
    const status = $('sc-status');
    try {
      readGlobalInputs();
      result = M.computeScr(config, stress);
      position = M.solvencyPosition(config.ownFunds, result.scr, config.managementBuffer);
      erosion = M.erosionTable(config, erosionScenarios());
      const repairNote = result.repairs.length
        ? ` Stress correlations were not positive semi-definite and were shrunk towards identity (${result.repairs.map(r => `${r.level}: λ = ${r.lambda.toFixed(3)}`).join('; ')}).` : '';
      status.textContent = `Synthetic illustration · one-year 99.5% VaR · R million · stress: ${stress.mode === 'none' ? 'none' : stress.mode === 'scalar' ? `correlations × ${stress.factor}` : `all correlations → ${stress.rho}`}.${repairNote}`;
      status.classList.remove('sc-error');
      $('sc-outputs').classList.remove('sc-stale');
      renderOutputs();
    } catch (error) {
      result = null;
      status.textContent = `Cannot compute: ${error.message}`;
      status.classList.add('sc-error');
      $('sc-outputs').classList.add('sc-stale');
    }
    markSimulationFreshness();
  }

  function repairInvalidMatrices() {
    const notes = [];
    matrixSpecs().forEach(spec => {
      const matrix = spec.matrix();
      if (M.correlationIssues(matrix).length === 0) return;
      const repaired = M.repairCorrelation(matrix);
      matrix.forEach((row, i) => row.forEach((_, j) => { matrix[i][j] = repaired.matrix[i][j]; }));
      notes.push(`${spec.title} (shrinkage λ = ${repaired.lambda.toFixed(3)})`);
    });
    buildCorrelationEditors();
    update();
    if (notes.length) $('sc-status').textContent += ` Repaired: ${notes.join('; ')}.`;
  }

  function resetDefaults() {
    if (running) running.cancelled = true;
    config = D.defaultConfig();
    simulation = null;
    buildChargeInputs();
    buildCorrelationEditors();
    populateScopeSelects();
    syncGlobalInputs();
    renderSimulation();
    update();
  }

  // ---------------------------------------------------------------- downloads
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], {type}));
    const link = h('a', {href: url, download: name});
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function resultsCsv() {
    const lines = ['level,module,risk,standalone_r_million,diversified_contribution_to_bscr_r_million'];
    result.modules.forEach(m => {
      m.risks.forEach(r => lines.push(`sub_risk,"${m.name}","${r.name}",${r.charge},${r.contribution}`));
      lines.push(`module,"${m.name}",,${m.scr},${m.bscrContribution}`);
    });
    lines.push(`total,BSCR,,${result.sumModuleScr},${result.bscr}`);
    lines.push(`add_on,Operational,,${result.operational},${result.operational}`);
    lines.push(`adjustment,Loss-absorbing capacity,,,${-result.lac}`);
    lines.push(`total,SCR,,,${result.scr}`);
    return lines.join('\n');
  }

  function resultsJson() {
    // Raw simulated losses are deliberately left out of the export.
    const {losses: omittedLosses, ...simulationSummary} = simulation ? simulation.result : {};
    return JSON.stringify({
      disclaimer: D.defaults.disclaimer, unit: D.defaults.unit, confidence: D.defaults.confidence,
      inputs: {modules: config.modules, moduleCorrelation: config.moduleCorr, operational: config.operational, lacRate: config.lacRate, ownFunds: config.ownFunds, managementBuffer: config.managementBuffer, stress},
      results: result, solvency: position, diversificationErosion: erosion,
      simulation: simulation ? {...simulationSummary, scope: simulation.meta.scope, note: 'Raw simulated losses are not exported.'} : null
    }, null, 2);
  }

  // ---------------------------------------------------------------- wiring
  function init() {
    buildChargeInputs();
    buildCorrelationEditors();
    populateScopeSelects();
    syncGlobalInputs();
    ['sc-op', 'sc-lac', 'sc-own', 'sc-buffer', 'sc-stress-mode', 'sc-stress-factor', 'sc-stress-rho', 'sc-stress-scope', 'sc-sim-count', 'sc-sim-seed', 'sc-sim-marginal', 'sc-sim-sigma', 'sc-sim-nu', 'sc-sim-scope']
      .forEach(id => $(id).addEventListener('input', update));
    $('sc-bar-level').addEventListener('change', () => result && drawBars());
    $('sc-heat-scope').addEventListener('change', () => result && drawHeatmap());
    $('sc-run').addEventListener('click', runSimulation);
    $('sc-cancel').addEventListener('click', () => { if (running) running.cancelled = true; });
    $('sc-reset').addEventListener('click', resetDefaults);
    $('sc-repair').addEventListener('click', repairInvalidMatrices);
    $('sc-download-csv').addEventListener('click', () => result && download('sam-capital-contributions.csv', resultsCsv(), 'text/csv'));
    $('sc-download-json').addEventListener('click', () => result && download('sam-capital-results.json', resultsJson(), 'application/json'));
    update();
    renderSimulation();
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => result && renderOutputs(), 120);
    });
  }

  init();
}());
