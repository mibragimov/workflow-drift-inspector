const $ = (id) => document.getElementById(id);
const baselineEl = $("baseline");
const targetEl = $("target");
const driftEl = $("drift");
const planEl = $("plan");
const summaryEl = $("summary");
const metaEl = $("meta");
const errorEl = $("error");
const ignoreTextEl = $("ignoreText");

const SAMPLE_BASELINE = `name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm ci
      - run: npm run lint
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test -- --ci
`;

const SAMPLE_TARGET = `name: CI
on: [push]
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - run: npm install
      - run: npm run lint
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm run build
`;

function normalizeStep(step) {
  if (!step) return "";
  if (typeof step === "string") return step;
  const clone = structuredClone(step);
  if (clone.with && typeof clone.with === "object") clone.with = sortObject(clone.with);
  return JSON.stringify(sortObject(clone));
}

function sortObject(obj) {
  if (Array.isArray(obj)) return obj.map(sortObject);
  if (!obj || typeof obj !== "object") return obj;
  return Object.keys(obj).sort().reduce((acc, key) => {
    acc[key] = sortObject(obj[key]);
    return acc;
  }, {});
}

function parseWorkflow(raw, label) {
  let parsed;
  try {
    parsed = jsyaml.load(raw);
  } catch (err) {
    throw new Error(`${label}: invalid YAML (${err.message})`);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.jobs) {
    throw new Error(`${label}: missing jobs object`);
  }
  return parsed;
}

function shouldIgnoreStep(step, patterns) {
  if (!patterns.length) return false;
  const raw = typeof step === "string" ? step : JSON.stringify(step || {});
  return patterns.some(p => raw.toLowerCase().includes(p));
}

function compareWorkflows(base, target, patterns = []) {
  const baseJobs = base.jobs || {};
  const targetJobs = target.jobs || {};

  const missingJobs = Object.keys(baseJobs).filter(j => !targetJobs[j]);
  const extraJobs = Object.keys(targetJobs).filter(j => !baseJobs[j]);
  const changedJobs = [];

  for (const [jobName, baseJob] of Object.entries(baseJobs)) {
    const targetJob = targetJobs[jobName];
    if (!targetJob) continue;

    const baseStepRaw = (baseJob.steps || []).filter(s => !shouldIgnoreStep(s, patterns));
    const targetStepRaw = (targetJob.steps || []).filter(s => !shouldIgnoreStep(s, patterns));
    const baseSteps = baseStepRaw.map(normalizeStep);
    const targetSteps = targetStepRaw.map(normalizeStep);
    const baseRunsOn = JSON.stringify(sortObject(baseJob["runs-on"]));
    const targetRunsOn = JSON.stringify(sortObject(targetJob["runs-on"]));

    const stepChanges = [];
    const maxLen = Math.max(baseSteps.length, targetSteps.length);
    for (let i = 0; i < maxLen; i++) {
      if (baseSteps[i] !== targetSteps[i]) {
        stepChanges.push({ index: i, baseline: baseStepRaw?.[i] ?? null, target: targetStepRaw?.[i] ?? null });
      }
    }

    if (baseRunsOn !== targetRunsOn || stepChanges.length) {
      changedJobs.push({
        job: jobName,
        runsOnChanged: baseRunsOn !== targetRunsOn,
        stepChanges
      });
    }
  }

  const severity = missingJobs.length * 3 + changedJobs.length * 2 + extraJobs.length;
  const score = Math.max(0, 100 - severity * 5);
  const riskBand = score >= 85 ? "Low" : score >= 65 ? "Medium" : "High";
  return {
    score,
    riskBand,
    missingJobs,
    extraJobs,
    changedJobs,
    stats: {
      baselineJobs: Object.keys(baseJobs).length,
      targetJobs: Object.keys(targetJobs).length,
      changedJobs: changedJobs.length,
      totalStepDiffs: changedJobs.reduce((acc, j) => acc + j.stepChanges.length, 0)
    }
  };
}

function makePlan(diff) {
  const lines = ["# Workflow Drift Remediation Plan", ""]; 
  if (!diff.missingJobs.length && !diff.extraJobs.length && !diff.changedJobs.length) {
    lines.push("✅ No drift detected. Keep current workflow.");
    return lines.join("\n");
  }

  if (diff.missingJobs.length) {
    lines.push("## 1) Restore Missing Jobs");
    diff.missingJobs.forEach(job => lines.push(`- [ ] Add missing job: \`${job}\``));
    lines.push("");
  }

  if (diff.changedJobs.length) {
    lines.push("## 2) Align Changed Jobs");
    diff.changedJobs.forEach(({ job, runsOnChanged, stepChanges }) => {
      lines.push(`- [ ] Review \`${job}\` (${stepChanges.length} step diffs${runsOnChanged ? ", runs-on mismatch" : ""})`);
      stepChanges.forEach(sc => lines.push(`  - Step ${sc.index + 1}: replace target step with baseline equivalent`));
    });
    lines.push("");
  }

  if (diff.extraJobs.length) {
    lines.push("## 3) Evaluate Extra Jobs");
    diff.extraJobs.forEach(job => lines.push(`- [ ] Decide whether to keep extra job: \`${job}\` (document reason if intentional)`));
    lines.push("");
  }

  lines.push("## 4) Guardrails");
  lines.push("- [ ] Add CODEOWNERS for .github/workflows/");
  lines.push("- [ ] Add workflow lint check (actionlint)");
  lines.push("- [ ] Re-run CI on a pull request and verify all required checks");
  return lines.join("\n");
}

function renderSummary(diff) {
  summaryEl.classList.remove("hidden");
  summaryEl.innerHTML = [
    ["Health Score", `${diff.score}/100`],
    ["Risk Band", diff.riskBand],
    ["Missing Jobs", diff.missingJobs.length],
    ["Changed Jobs", diff.changedJobs.length],
    ["Step Diffs", diff.stats.totalStepDiffs]
  ].map(([k, v]) => `<div class="card"><span>${k}</span><strong>${v}</strong></div>`).join("");
}

function setMeta(diff) {
  const now = new Date().toISOString();
  metaEl.textContent = `Last analyzed: ${now} • Baseline jobs: ${diff.stats.baselineJobs} • Target jobs: ${diff.stats.targetJobs}`;
}

function compare() {
  errorEl.classList.add("hidden");
  try {
    const base = parseWorkflow(baselineEl.value, "Baseline");
    const target = parseWorkflow(targetEl.value, "Target");
    const patterns = (ignoreTextEl.value || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    const diff = compareWorkflows(base, target, patterns);
    driftEl.textContent = JSON.stringify(diff, null, 2);
    planEl.textContent = makePlan(diff);
    renderSummary(diff);
    setMeta(diff);
    localStorage.setItem("wdi-last", JSON.stringify({ baseline: baselineEl.value, target: targetEl.value, diff }));
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove("hidden");
  }
}

$("compareBtn").addEventListener("click", compare);
$("loadSample").addEventListener("click", () => {
  baselineEl.value = SAMPLE_BASELINE;
  targetEl.value = SAMPLE_TARGET;
  compare();
});
$("swapBtn").addEventListener("click", () => {
  [baselineEl.value, targetEl.value] = [targetEl.value, baselineEl.value];
  compare();
});
$("copyPlanBtn").addEventListener("click", async () => {
  await navigator.clipboard.writeText(planEl.textContent || "");
});

$("downloadPlanBtn").addEventListener("click", () => {
  const content = planEl.textContent || "";
  const blob = new Blob([content], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `workflow-remediation-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
});
$("downloadBtn").addEventListener("click", () => {
  const payload = localStorage.getItem("wdi-last");
  if (!payload) return;
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `workflow-drift-report-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

function uploadYaml(target) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".yml,.yaml,text/yaml,text/plain";
  input.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (target === "base") baselineEl.value = text;
    if (target === "target") targetEl.value = text;
    compare();
  };
  input.click();
}

$("uploadBaseBtn").addEventListener("click", () => uploadYaml("base"));
$("uploadTargetBtn").addEventListener("click", () => uploadYaml("target"));

(() => {
  const last = localStorage.getItem("wdi-last");
  if (last) {
    try {
      const parsed = JSON.parse(last);
      baselineEl.value = parsed.baseline || "";
      targetEl.value = parsed.target || "";
      compare();
      return;
    } catch {}
  }
  baselineEl.value = SAMPLE_BASELINE;
  targetEl.value = SAMPLE_TARGET;
  compare();
})();
