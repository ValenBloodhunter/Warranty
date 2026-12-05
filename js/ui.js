// WARRANTY — Offline Certification Benchmark Lab UI

(() => {
  "use strict";

  const DEFAULT_PRICES = {
    benchmark: {
      cheap: { in_per_1m: 0.075, out_per_1m: 0.30 },
      frontier: { in_per_1m: 0.15, out_per_1m: 0.60 }
    }
  };

  const $ = id => document.getElementById(id);

  const state = {
    eps: 8,
    requestedEps: 8,
    lastNormalEps: 8,
    mode: "normal",
    useVerify: true,
    useCache: true,
    tau: 1.01,
    train: [],
    cal: [],
    test: [],
    prices: DEFAULT_PRICES,
    warrantyCurve: [],
    baselines: [],
    current: null,
    certification: null
  };

  function pct(x) {
    const n = Number(x);
    return Number.isFinite(n) ? n.toFixed(1) + "%" : "0.0%";
  }

  function money1k(x) {
    const n = Number(x);
    return Number.isFinite(n) ? "$" + n.toFixed(3) : "$0.000";
  }

  function clamp01(x) {
    const n = Number(x);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  }

  async function loadJSON(primary, fallback = null) {
    try {
      const response = await fetch(primary, { cache: "no-store" });
      if (!response.ok) throw new Error(`${primary} returned ${response.status}`);
      return await response.json();
    } catch (error) {
      if (!fallback) throw error;
      const response = await fetch(fallback, { cache: "no-store" });
      if (!response.ok) throw new Error(`${fallback} returned ${response.status}`);
      return await response.json();
    }
  }

  function rowsFrom(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.rows)) return data.rows;
    if (data && Array.isArray(data.data)) return data.data;
    return [];
  }

  function split(rows) {
    return {
      train: rows.filter(r => r.split === "train"),
      cal: rows.filter(r => r.split === "cal"),
      test: rows.filter(r => r.split === "test")
    };
  }

  function cheapCorrect(row) {
    return Boolean(row.cheap_correct ?? row.cheap?.correct ?? false);
  }

  function frontierCorrect(row) {
    return Boolean(row.frontier_correct ?? row.frontier?.correct ?? false);
  }

  function queryLength(row) {
    return String(row.query ?? "").length;
  }

  function directPolicy(rows, choose) {
    const n = rows.length;
    if (!n) {
      return {
        accuracy: 0,
        cost: 0,
        costPer1k: 0,
        regression: 0,
        cheapPercent: 0,
        costSavedPercent: 0
      };
    }

    let totalCost = 0;
    let frontierTotal = 0;
    let correctCount = 0;
    let regressionCount = 0;
    let cheapCount = 0;

    rows.forEach((row, index) => {
      const route = choose(row, index);
      if (route === "cheap") cheapCount++;

      const rowCorrect = route === "cheap" ? cheapCorrect(row) : frontierCorrect(row);
      if (rowCorrect) correctCount++;
      if (!rowCorrect && frontierCorrect(row)) regressionCount++;

      totalCost += window.Router.costOf(row, route, state.prices);
      frontierTotal += window.Router.costOf(row, "frontier", state.prices);
    });

    const avgCost = totalCost / n;
    const costSavedPercent = frontierTotal > 0 ? Math.max(0, (1 - totalCost / frontierTotal) * 100) : 0;

    return {
      accuracy: correctCount / n,
      cost: avgCost,
      costPer1k: avgCost * 1000,
      regression: regressionCount / n,
      cheapPercent: (cheapCount / n) * 100,
      costSavedPercent
    };
  }

  function routerSim(rows, tau, options = {}) {
    const raw = window.Router.simulate(rows, tau, state.prices, options);
    const n = Math.max(1, rows.length);
    const totalCost = Number(raw.cost) || 0;
    const frontierCost = Number(raw.costAlwaysFrontier) || 0;

    const cheapFraction = clamp01(raw.pctCheap);
    const cheapAcceptedFraction = clamp01(raw.pctCheapAccepted);
    const escalatedFraction = clamp01(raw.pctEscalated);
    const cacheFraction = clamp01(raw.pctCache);
    const frontierFraction = clamp01(raw.pctFrontier);
    const regressionFraction = clamp01(raw.regressionRate);

    const costSavedPercent = frontierCost > 0 ? Math.max(0, (1 - totalCost / frontierCost) * 100) : 0;
    const overheadPercent = frontierCost > 0 ? ((Number(raw.overheadCost) || 0) / frontierCost) * 100 : 0;

    return {
      ...raw,
      totalCost,
      cost: totalCost / n,
      costPer1k: (totalCost / n) * 1000,
      costSavedPercent,
      accuracy: clamp01(raw.accuracy),
      regression: regressionFraction,
      regressionPercent: regressionFraction * 100,
      cheapPercent: cheapFraction * 100,
      cacheHitPercent: cacheFraction * 100,
      cheapAcceptedPercent: cheapAcceptedFraction * 100,
      escalatedPercent: escalatedFraction * 100,
      frontierPercent: frontierFraction * 100,
      overheadPercent
    };
  }

  function certification(customEps) {
    if (!window.Router || typeof window.certify !== "function" || !state.cal.length) {
      return null;
    }

    const epsPct = customEps !== undefined ? Number(customEps) : state.eps;
    const scores = state.cal.map(row => clamp01(row.phat));
    const losses = state.cal.map(row => (window.Router.lossIfCheap(row) === 1 ? 1 : 0));

    return window.certify(scores, losses, epsPct / 100, 0.05);
  }

  function setStamp(status, label, detailText) {
    const stamp = $("certStamp");
    const detail = $("stampDetail");
    if (stamp) {
      stamp.textContent = label;
      stamp.dataset.status = status;
    }
    if (detail && detailText !== undefined) {
      detail.textContent = detailText;
    }
  }

  function updateStamp(result) {
    if (!result) {
      state.tau = 1.01;
      state.certification = null;
      const reason = state.mode === "critical"
        ? "Critical mode active (ε = 0%) — routing 100% to frontier · δ = 0.05"
        : `No threshold meets ε = ${state.eps}% at 95% confidence — routing 100% to frontier`;
      setStamp("refused", "Refused — 100% Frontier", reason);
      return;
    }

    state.tau = Number.isFinite(Number(result.tau)) ? Number(result.tau) : 1.01;
    state.certification = result;

    const detailText =
      `τ = ${state.tau.toFixed(3)} · cal n = ${result.n} · ` +
      `failures = ${result.failures} · upper bound = ${(result.risk * 100).toFixed(2)}% ≤ ${state.eps}% (δ = ${result.delta})`;

    setStamp("certified", "Certified (95% CI)", detailText);
  }

  function updateTiles(result) {
    if (!result) return;
    if ($("stat-cost-saved")) $("stat-cost-saved").textContent = pct(result.costSavedPercent);
    if ($("stat-cheap-traffic")) $("stat-cheap-traffic").textContent = pct(result.cheapPercent);
    if ($("stat-regression")) $("stat-regression").textContent = pct(result.regressionPercent);
    if ($("stat-overhead")) $("stat-overhead").textContent = pct(result.overheadPercent);
    if ($("stat-accuracy")) $("stat-accuracy").textContent = pct(result.accuracy * 100);
  }

  function updateFlow(result) {
    if (!result) return;
    const segments = [
      ["cache", result.cacheHitPercent],
      ["cheap", result.cheapAcceptedPercent],
      ["escalated", result.escalatedPercent],
      ["frontier", result.frontierPercent]
    ];

    segments.forEach(([key, val]) => {
      const clamped = Math.max(0, Math.min(100, Number(val) || 0));
      const labelEl = $("flow-" + key);
      if (labelEl) labelEl.textContent = pct(clamped);
      const barEl = $("flow-bar-" + key);
      if (barEl) barEl.style.width = clamped.toFixed(2) + "%";
    });
  }

  function updateSliceBreakdown() {
    const container = $("slice-breakdown");
    if (!container || !state.test.length) return;

    const slices = [
      { key: "math", label: "Math", evalType: "Exact match" },
      { key: "mcq", label: "Multiple choice", evalType: "Exact match" },
      { key: "support", label: "Customer support", evalType: "LLM-judged" }
    ];

    container.replaceChildren();
    slices.forEach(slice => {
      const subset = state.test.filter(r => r.slice === slice.key);
      if (!subset.length) return;
      const sim = routerSim(subset, state.tau, {
        verify: state.useVerify,
        cache: state.useCache,
        tau2: 0.5
      });

      const card = document.createElement("div");
      card.className = "slice-card";

      const head = document.createElement("div");
      head.className = "slice-head";
      const title = document.createElement("strong");
      title.textContent = slice.label;
      const tag = document.createElement("span");
      tag.className = "slice-eval-tag";
      tag.textContent = `${slice.evalType} · n=${subset.length}`;
      head.append(title, tag);

      const stats = document.createElement("div");
      stats.className = "slice-metrics";
      stats.textContent = `Acc ${pct(sim.accuracy * 100)} · Reg ${pct(sim.regressionPercent)} · Saved ${pct(sim.costSavedPercent)}`;

      card.append(head, stats);
      container.appendChild(card);
    });
  }

  function baselinePoints() {
    const rows = state.test;
    if (!rows.length) return [];

    const lengths = rows.map(queryLength).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];

    const policies = [
      { name: "Always Frontier", choose: () => "frontier" },
      { name: "Always Cheap", choose: () => "cheap" },
      { name: "Random 50/50", choose: (_, idx) => (idx % 2 === 0 ? "cheap" : "frontier") },
      { name: "Length Heuristic", choose: row => (queryLength(row) <= median ? "cheap" : "frontier") },
      { name: "Fixed p-hat = 0.7", choose: row => (Number(row.phat || 0) >= 0.7 ? "cheap" : "frontier") }
    ];

    return policies.map(policy => {
      const res = directPolicy(rows, policy.choose);
      return {
        name: policy.name,
        x: res.costPer1k,
        y: res.accuracy,
        costPer1k: res.costPer1k,
        accuracy: res.accuracy,
        regression: res.regression
      };
    });
  }

  function buildCurve() {
    const curve = [];
    const epsValues = [1, 3, 5, 8, 10, 12, 15, 18, 21, 25];

    epsValues.forEach(eps => {
      const cert = certification(eps);
      const tau = cert ? Number(cert.tau) : 1.01;
      const res = routerSim(state.test, tau, {
        verify: state.useVerify,
        cache: state.useCache,
        tau2: 0.5
      });

      curve.push({
        eps,
        x: res.costPer1k,
        y: res.accuracy,
        costPer1k: res.costPer1k,
        accuracy: res.accuracy,
        regression: res.regression,
        certified: Boolean(cert)
      });
    });

    return curve;
  }

  function updateAblation() {
    const body = $("ablationBody");
    if (!body) return;
    body.replaceChildren();

    const rows = state.test;
    if (!rows.length) return;

    const lengths = rows.map(queryLength).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];
    const isCert = Boolean(state.certification);

    const entries = [
      { name: "Always Frontier", res: directPolicy(rows, () => "frontier"), certified: "Baseline" },
      { name: "Always Cheap", res: directPolicy(rows, () => "cheap"), certified: "No" },
      { name: "Random 50/50", res: directPolicy(rows, (_, i) => (i % 2 === 0 ? "cheap" : "frontier")), certified: "No" },
      { name: "Length Heuristic", res: directPolicy(rows, r => (queryLength(r) <= median ? "cheap" : "frontier")), certified: "No" },
      { name: "Fixed Threshold 0.7", res: directPolicy(rows, r => (Number(r.phat || 0) >= 0.7 ? "cheap" : "frontier")), certified: "No" },
      {
        name: "WARRANTY (route only)",
        res: routerSim(rows, state.tau, { verify: false, cache: false }),
        certified: isCert ? "Yes" : "Refused",
        highlight: !state.useVerify && !state.useCache
      },
      {
        name: "WARRANTY + Verify",
        res: routerSim(rows, state.tau, { verify: true, cache: false, tau2: 0.5 }),
        certified: isCert ? "Yes" : "Refused",
        highlight: state.useVerify && !state.useCache
      },
      {
        name: "WARRANTY + Verify + Cache",
        res: routerSim(rows, state.tau, { verify: true, cache: true, tau2: 0.5 }),
        certified: isCert ? "Yes" : "Refused",
        highlight: state.useVerify && state.useCache
      }
    ];

    entries.forEach(entry => {
      const tr = document.createElement("tr");
      if (entry.highlight) tr.className = "is-active-row";

      const cells = [
        entry.name,
        money1k(entry.res.costPer1k),
        pct(entry.res.accuracy * 100),
        pct((entry.res.regression || 0) * 100),
        entry.certified
      ];

      cells.forEach((text, index) => {
        const td = document.createElement("td");
        if (index >= 1 && index <= 3) td.className = "num";
        if (index === 4) {
          const badge = document.createElement("span");
          badge.className =
            text === "Yes"
              ? "table-pill is-yes"
              : text === "Refused"
                ? "table-pill is-refused"
                : "table-pill is-muted";
          badge.textContent = text;
          td.appendChild(badge);
        } else {
          td.textContent = text;
        }
        tr.appendChild(td);
      });

      body.appendChild(tr);
    });
  }

  function preparePHAT() {
    if (!window.Router || typeof window.Router.predictPHat !== "function") {
      throw new Error("Router.predictPHat() is not available.");
    }
    const rows = [...state.cal, ...state.test];
    rows.forEach(row => {
      row.phat = clamp01(window.Router.predictPHat(row, state.train, 20));
    });
  }

  async function render() {
    const slider = $("epsSlider");
    const modeSelect = $("criticalityMode");

    const rawVal = Number(slider?.value ?? state.requestedEps);
    state.requestedEps = Number.isFinite(rawVal) ? Math.max(0, Math.min(25, rawVal)) : 8;
    state.mode = modeSelect?.value === "critical" ? "critical" : "normal";
    state.eps = state.mode === "critical" ? 0 : state.requestedEps;

    const epsValueEl = $("epsValue");
    if (epsValueEl) {
      epsValueEl.textContent =
        state.mode === "critical"
          ? `${state.requestedEps}% (Critical → 0%)`
          : `${state.eps}%`;
    }

    if (slider) {
      slider.disabled = state.mode === "critical";
    }

    const cert = certification();
    updateStamp(cert);

    const result = routerSim(state.test, state.tau, {
      verify: state.useVerify,
      cache: state.useCache,
      tau2: 0.5
    });

    updateTiles(result);
    updateFlow(result);
    updateSliceBreakdown();
    updateAblation();

    state.current = {
      x: result.costPer1k,
      y: result.accuracy,
      costPer1k: result.costPer1k,
      accuracy: result.accuracy,
      regression: result.regression,
      eps: state.eps,
      certified: Boolean(cert)
    };

    if (window.Charts && typeof window.Charts.updatePareto === "function") {
      window.Charts.updatePareto(state.warrantyCurve, state.baselines, state.current);
    }

    // Keep idle audit gauge synchronized with current epsilon
    if (window.Replay && typeof window.Replay.syncBudget === "function") {
      window.Replay.syncBudget(state.eps / 100);
    }
  }

  async function init() {
    if (!$("epsSlider") && !$("paretoChart")) return;

    try {
      const bank = await loadJSON("data/bank.json", "data/bank.sample.json");
      const rows = rowsFrom(bank);
      if (!rows.length) throw new Error("No benchmark rows found.");

      try {
        const prices = await loadJSON("data/prices.json");
        state.prices = prices || DEFAULT_PRICES;
      } catch (_) {
        state.prices = DEFAULT_PRICES;
      }

      const parts = split(rows);
      state.train = parts.train;
      state.cal = parts.cal;
      state.test = parts.test;

      if (!state.train.length || !state.cal.length || !state.test.length) {
        throw new Error("Dataset must contain train, cal, and test rows.");
      }

      const datasetMeta = $("lab-dataset-meta");
      if (datasetMeta) {
        datasetMeta.textContent = `${rows.length} queries · ${state.train.length} train / ${state.cal.length} cal / ${state.test.length} test`;
      }

      preparePHAT();
      state.baselines = baselinePoints();
      state.warrantyCurve = buildCurve();

      if (window.Charts && typeof window.Charts.initPareto === "function") {
        window.Charts.initPareto();
      }

      await render();
    } catch (error) {
      setStamp("refused", "Benchmark error", error.message || "Unable to initialize benchmark.");
    }
  }

  window.UI = {
    getState() {
      return {
        mode: state.mode,
        requestedEps: state.requestedEps,
        eps: state.eps,
        tau: state.tau,
        useVerify: state.useVerify,
        useCache: state.useCache,
        certification: state.certification,
        train: state.train,
        cal: state.cal,
        test: state.test,
        prices: state.prices,
        baselines: state.baselines,
        warrantyCurve: state.warrantyCurve,
        current: state.current
      };
    },
    setStamp,
    certifyNow: () => certification(),
    renderNow: () => render()
  };

  document.addEventListener("DOMContentLoaded", () => {
    const slider = $("epsSlider");
    const modeSelect = $("criticalityMode");
    const verifyToggle = $("opt-verify");
    const cacheToggle = $("opt-cache");

    if (slider) {
      slider.addEventListener("input", async () => {
        state.requestedEps = Number(slider.value);
        state.lastNormalEps = state.requestedEps;
        await render();
      });
    }

    if (modeSelect) {
      modeSelect.addEventListener("change", async () => {
        if (modeSelect.value === "critical") {
          const current = Number(slider?.value);
          if (Number.isFinite(current)) {
            state.lastNormalEps = current;
            state.requestedEps = current;
          }
        } else {
          state.requestedEps = state.lastNormalEps;
          if (slider) slider.value = String(state.lastNormalEps);
        }
        await render();
      });
    }

    if (verifyToggle) {
      verifyToggle.addEventListener("change", async () => {
        state.useVerify = verifyToggle.checked;
        state.warrantyCurve = buildCurve();
        await render();
      });
    }

    if (cacheToggle) {
      cacheToggle.addEventListener("change", async () => {
        state.useCache = cacheToggle.checked;
        state.warrantyCurve = buildCurve();
        await render();
      });
    }

    init();
  });
})();
