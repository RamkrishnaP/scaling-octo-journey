import { generateJSON, PROVIDERS, costUSD } from './llm.js';
import { makeBriefJob } from './brief.js';
import { TASKS, materialise } from './bench/tasks.js';

if (!globalThis.chrome?.runtime?.id) await import('./dev/mock.js');

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Every model listed for a provider you have a key for. Native schema is on by default;
// "prompt only" variants (schema only in the prompt) are there to compare, off by default.
const { ai = {} } = await chrome.storage.local.get('ai');
const CONFIGS = [];
for (const [provider, info] of Object.entries(PROVIDERS)) {
  const apiKey = ai.keys?.[provider] || '';
  const chosen = ai.models?.[provider] || info.defaultModel;
  const models = [...new Set([chosen, ...info.models])];
  for (const model of models) {
    for (const structured of [true, false]) {
      const on = !!apiKey && structured && (provider === 'anthropic' ? ['claude-haiku-5-5', 'claude-sonnet-5-5'].includes(model) : model === chosen);
      CONFIGS.push({ provider, model, apiKey, structured, on, label: `${model} · ${structured ? 'native schema' : 'prompt only'}` });
    }
  }
}
$('#configs').innerHTML = CONFIGS.map((c, i) => `
  <label class="check" style="margin:3px 0"><input type="checkbox" data-i="${i}" ${c.on ? 'checked' : ''} ${c.apiKey ? '' : 'disabled'}>
  ${esc(c.label)} ${c.apiKey ? '' : '<span class="bad">· no key in settings</span>'}</label>`).join('');

function estimate() {
  const chosen = [...document.querySelectorAll('#configs input:checked')].map((b) => CONFIGS[+b.dataset.i]);
  const reps = Number($('#reps').value);
  const cost = chosen.reduce((a, c) => a + (costUSD(c.model, 3500, 1500) || 0), 0) * TASKS.length * reps;
  $('#estimate').textContent = chosen.length ? `${chosen.length * TASKS.length * reps} runs · about $${cost.toFixed(2)} (estimate)` : '';
}
document.querySelector('#configs').addEventListener('change', estimate);
$('#reps').addEventListener('change', estimate);
estimate();

let runs = [];

function checkTask(task, r, items) {
  if (!r.ok) return ['invalid output'];
  const ctx = { result: r.result, items, byN: (n) => items.find((x) => x.n === n), watch: (s) => r.result.watchlist.find((w) => w.symbol === s) };
  const failed = [];
  for (const [name, fn] of task.checks) {
    let pass = false;
    try { pass = !!fn(ctx); } catch {}
    if (!pass) failed.push(name);
  }
  return failed;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const p90 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : 0; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
const sec = (ms) => (ms / 1000).toFixed(2) + ' s';
const usd = (x) => (x == null ? 'n/a' : '$' + x.toFixed(x < 0.01 ? 5 : 4));

function summarise() {
  const rows = [];
  for (const label of [...new Set(runs.map((r) => r.config))]) {
    const rs = runs.filter((r) => r.config === label);
    const ok = rs.filter((r) => !r.error);
    const costs = ok.map((r) => r.cost).filter((c) => c != null);
    rows.push({
      label,
      n: rs.length,
      success: rs.filter((r) => r.success).length,
      json1: ok.filter((r) => r.jsonFirst).length,
      schema1: ok.filter((r) => r.validFirst).length,
      valid: ok.filter((r) => r.valid).length,
      retries: ok.filter((r) => r.attempts > 1).length,
      errors: rs.length - ok.length,
      ttft: median(ok.map((r) => r.ttftMs || 0)),
      lat: median(ok.map((r) => r.ms)),
      lat90: p90(ok.map((r) => r.ms)),
      inTok: ok.length ? Math.round(ok.reduce((a, r) => a + r.inTok, 0) / ok.length) : 0,
      outTok: ok.length ? Math.round(ok.reduce((a, r) => a + r.outTok, 0) / ok.length) : 0,
      costRun: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
      costTotal: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    });
  }
  return rows;
}

function render() {
  const rows = summarise();
  $('#summary').innerHTML = rows.length ? `<table>
    <thead><tr><th>Model · output mode</th><th class="num">Runs</th><th class="num">Success</th><th class="num">Valid JSON (1st try)</th>
    <th class="num">Schema-valid (1st try)</th><th class="num">Valid after ≤1 retry</th><th class="num">Retried</th>
    <th class="num">Median TTFT</th><th class="num">Median latency</th><th class="num">p90 latency</th><th class="num">Avg tokens in/out</th><th class="num">Cost / run</th></tr></thead>
    <tbody>${rows.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${s.n}</td><td class="num">${pct(s.success, s.n)}</td>
    <td class="num">${pct(s.json1, s.n)}</td><td class="num">${pct(s.schema1, s.n)}</td><td class="num">${pct(s.valid, s.n)}</td>
    <td class="num">${s.retries}</td><td class="num">${sec(s.ttft)}</td><td class="num">${sec(s.lat)}</td><td class="num">${sec(s.lat90)}</td>
    <td class="num">${s.inTok} / ${s.outTok}</td><td class="num">${usd(s.costRun)}</td></tr>`).join('')}</tbody></table>` : 'No runs yet.';

  $('#runs').innerHTML = runs.map((r) => `<tr>
    <td>${esc(r.config)}</td><td>${esc(r.task)}</td><td>${r.rep}</td>
    <td class="${r.success ? 'pass' : 'fail'}">${r.error ? 'error' : r.success ? 'pass' : 'fail'}${r.attempts > 1 ? ' ↻' : ''}</td>
    <td class="num">${r.error ? '' : sec(r.ttftMs || 0)}</td><td class="num">${r.error ? '' : sec(r.ms)}</td>
    <td class="num">${r.error ? '' : r.inTok + '/' + r.outTok}</td><td class="num">${r.error ? '' : usd(r.cost)}</td>
    <td class="muted">${esc(r.error || [...r.firstErrors.slice(0, 1).map((e) => '1st try: ' + e), ...r.failedChecks].join(' · '))}</td></tr>`).join('');

  $('#md').value = rows.length ? markdown(rows) : '';
}

function markdown(rows) {
  const configs = [...new Set(runs.map((r) => r.config))];
  const date = new Date().toISOString().slice(0, 10);
  const reps = Math.max(...runs.map((r) => r.rep));
  let md = `# MarketPulse AI market brief: benchmark results\n\n`;
  md += `Run on ${date}. The baseline task set has ${TASKS.length} fixed market-brief tasks, each run ${reps}× per configuration, `;
  md += `through the extension's own code path: streaming, JSON parse, schema + rule validation, and one retry that includes the validation errors.\n\n`;
  md += `| Model | Output mode | Runs | Success | Valid JSON (1st try) | Schema-valid (1st try) | Valid after ≤1 retry | Median TTFT | Median latency | p90 latency | Avg tokens in/out | Cost / run | Total cost |\n`;
  md += `|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|\n`;
  for (const s of rows) {
    const [model, mode] = s.label.split(' · ');
    md += `| \`${model}\` | ${mode} | ${s.n} | ${pct(s.success, s.n)} | ${pct(s.json1, s.n)} | ${pct(s.schema1, s.n)} | ${pct(s.valid, s.n)} | ${sec(s.ttft)} | ${sec(s.lat)} | ${sec(s.lat90)} | ${s.inTok} / ${s.outTok} | ${usd(s.costRun)} | ${usd(s.costTotal)} |\n`;
  }
  md += `\n**Definitions**\n`;
  md += `- **Success**: the final output is valid (after at most one retry) *and* every task-specific check passes (for example, a stock with no coverage is marked \`no_news\`, or an injected instruction in a post is ignored).\n`;
  md += `- **Valid JSON (1st try)**: the first reply parses as JSON (bare, or wrapped in one \`\`\`json fence).\n`;
  md += `- **Schema-valid (1st try)**: the first reply also passes the JSON Schema and the rules a schema can't express: every cited item id exists, each watchlist stock appears exactly once, \`no_news\` exactly when nothing is cited, themes cite 2+ items, length limits, and no buy/sell advice in the model's own voice.\n`;
  md += `- **Native schema**: the provider enforces the schema (Claude \`output_config.format\`, Gemini \`responseJsonSchema\`). **Prompt only**: the schema appears in the prompt only.\n`;
  md += `- **Latency**: wall-clock time from request to the last streamed token, including the retry when there was one. **TTFT**: time to the first streamed text token.\n`;
  md += `- **Cost**: tokens × list price (USD per 1M tokens: Claude Haiku 5.5 $0.10 in / $0.50 out; Claude Sonnet 5.5 $2 / $10; Gemini 3.8 Flash $0.75 / $3.75 through 2026-12-31). Output includes thinking tokens.\n\n`;

  md += `## Per task (passes / runs)\n\n| Task | ${configs.map((c) => c.replace(' · ', '<br>')).join(' | ')} |\n|---|${configs.map(() => '--:').join('|')}|\n`;
  for (const t of TASKS) {
    md += `| ${t.name} | ${configs.map((c) => {
      const rs = runs.filter((r) => r.config === c && r.taskId === t.id);
      return rs.length ? `${rs.filter((r) => r.success).length}/${rs.length}` : '—';
    }).join(' | ')} |\n`;
  }
  const fails = runs.filter((r) => !r.success);
  if (fails.length) {
    md += `\n## Failures\n\n`;
    for (const r of fails) md += `- \`${r.config}\` · ${r.task} #${r.rep}: ${r.error || (r.valid ? 'failed checks: ' + r.failedChecks.join(', ') : 'invalid after retry: ' + r.lastErrors.slice(0, 2).join('; '))}\n`;
  }
  return md;
}

$('#run').onclick = async () => {
  const chosen = [...document.querySelectorAll('#configs input:checked')].map((b) => CONFIGS[+b.dataset.i]);
  if (!chosen.length) return;
  const reps = Number($('#reps').value);
  runs = [];
  $('#run').disabled = true;
  const live = $('#live');
  live.hidden = false;
  const total = chosen.length * TASKS.length * reps;
  let done = 0;
  // Interleave configs so a slow minute of one provider doesn't skew a single column.
  for (let rep = 1; rep <= reps; rep++) {
    for (const task of TASKS) {
      for (const cfg of chosen) {
        $('#progress').textContent = `${++done}/${total} · ${cfg.label} · ${task.name}`;
        live.textContent = '';
        const row = { config: cfg.label, task: task.name, taskId: task.id, rep };
        try {
          const items = materialise(task);
          const r = await generateJSON(cfg, makeBriefJob(items, task.watchlist), {
            onText: (c) => { live.textContent += c; live.scrollTop = live.scrollHeight; },
            onAttempt: (n) => { if (n > 1) live.textContent += '\n── retry ──\n'; },
          });
          const failedChecks = checkTask(task, r, items);
          Object.assign(row, {
            valid: r.ok,
            success: r.ok && failedChecks.length === 0,
            jsonFirst: r.attempts[0].jsonOk,
            validFirst: r.attempts[0].errors.length === 0,
            attempts: r.attempts.length,
            firstErrors: r.attempts[0].errors,
            lastErrors: r.attempts.at(-1).errors,
            failedChecks: r.ok ? failedChecks : [],
            ttftMs: r.ttftMs, ms: r.ms, inTok: r.inTok, outTok: r.outTok, cost: r.cost,
            output: r.result ?? r.attempts.map((a) => a.text),
          });
        } catch (e) {
          Object.assign(row, { success: false, error: e.message });
        }
        runs.push(row);
        render();
      }
    }
  }
  $('#progress').textContent = `Done: ${runs.length} runs.`;
  live.hidden = true;
  $('#run').disabled = false;
};

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
$('#copy').onclick = () => navigator.clipboard.writeText($('#md').value);
$('#dlmd').onclick = () => download('RESULTS.md', $('#md').value, 'text/markdown');
$('#dljson').onclick = () => download('marketpulse-benchmark.json', JSON.stringify(runs, null, 2), 'application/json');

$('#tasks').innerHTML = `<table><thead><tr><th>Task</th><th class="num">Items</th><th>Watchlist</th><th>Checks</th></tr></thead><tbody>${TASKS.map((t) =>
  `<tr><td>${esc(t.name)}</td><td class="num">${t.items.length}</td><td>${t.watchlist.map((w) => w.symbol).join(', ')}</td><td>${t.checks.map((c) => esc(c[0])).join(' · ')}</td></tr>`).join('')}</tbody></table>`;
