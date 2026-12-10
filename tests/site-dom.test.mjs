import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');

const LABS = [
  {
    name: 'IFRS 17 Measurement & CSM Roll-forward Lab',
    ui: 'assets/ifrs17/ui.js',
    qmd: 'projects/ifrs17-csm/index.qmd',
    html: '_site/projects/ifrs17-csm/index.html',
    pattern: /\$\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: true
  },
  {
    name: 'SAM-style Capital Aggregation & Diversification Lab',
    ui: 'assets/sam-capital/ui.js',
    qmd: 'projects/sam-capital/index.qmd',
    html: '_site/projects/sam-capital/index.html',
    pattern: /\$\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: true
  },
  {
    name: 'Cell Captive Economics & Capital Release Lab',
    ui: 'assets/cell-captive/ui.js',
    qmd: 'projects/cell-captive/index.qmd',
    html: '_site/projects/cell-captive/index.html',
    // In cell-captive/ui.js, el(...) is document.createElement, so match $(...) only.
    pattern: /\$\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: true
  },
  {
    name: 'Mean–Variance Portfolio Lab',
    ui: 'assets/portfolio/ui.js',
    qmd: 'projects/efficient-frontier/index.qmd',
    html: '_site/projects/efficient-frontier/index.html',
    pattern: /\$\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: true
  },
  {
    name: 'AI-Assisted Workflow Triage',
    ui: 'assets/automation/review-ui.js',
    qmd: 'projects/workflow-triage/index.qmd',
    html: '_site/projects/workflow-triage/index.html',
    pattern: /\bel\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: false
  },
  {
    name: 'Stochastic Claims & Reinsurance Simulation',
    ui: 'assets/automation/reinsurance-sim.js',
    qmd: 'research/claims-reinsurance-simulation/index.qmd',
    html: '_site/research/claims-reinsurance-simulation/index.html',
    pattern: /getElementById\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g,
    requireNoHtmlTableProcessing: false
  }
];

for (const lab of LABS) {
  test(`${lab.name}: every static DOM ID in UI script exists in .qmd source`, () => {
    const uiSrc = read(lab.ui);
    const qmdSrc = read(lab.qmd);
    const ids = [...new Set([...uiSrc.matchAll(lab.pattern)].map(m => m[1]))];
    assert.ok(ids.length > 0, `Expected DOM ID lookups in ${lab.ui}`);

    if (lab.requireNoHtmlTableProcessing) {
      assert.match(
        qmdSrc,
        /^---[\s\S]*?\bhtml-table-processing:\s*none\b[\s\S]*?---/,
        `${lab.qmd} must set html-table-processing: none so Quarto preserves empty dynamic table sections`
      );
    }

    const missingInQmd = ids.filter(
      id => !qmdSrc.includes(`id="${id}"`) && !qmdSrc.includes(`id='${id}'`)
    );
    assert.deepEqual(missingInQmd, [], `${lab.qmd} is missing DOM IDs referenced by ${lab.ui}`);

    const htmlPath = path.join(ROOT, lab.html);
    if (existsSync(htmlPath)) {
      const htmlSrc = read(lab.html);
      const missingInHtml = ids.filter(
        id => !htmlSrc.includes(`id="${id}"`) && !htmlSrc.includes(`id='${id}'`)
      );
      assert.deepEqual(
        missingInHtml,
        [],
        `${lab.html} had DOM IDs stripped during Quarto render`
      );
    }
  });
}
