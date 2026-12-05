(function () {
  "use strict";

  const $ = id => document.getElementById(id);

  const STEP_MS = 220;
  const WINDOW_SIZE = 20;
  const MAX_SQUARES = 72;
  const VERIFY_TAU = 0.5;

  let timer = null;
  let running = false;
  let driftMode = false;
  let suspended = false;

  let normalIndex = 0;
  let driftIndex = 0;

  let baseTau = 1.01;
  let liveTau = 1.01;
  let epsilon = 0.08;

  let recent = [];
  let history = [];
  const cache = new Map();
  let savedStamp = null;

  function getUIState() {
    return window.UI && typeof window.UI.getState === "function"
      ? window.UI.getState()
      : null;
  }

  function pHat(row) {
    const v = Number(row?.phat);
    return Number.isFinite(v) ? v : 0;
  }

  function cheapCorrect(row) {
    return Boolean(row?.cheap?.correct === true);
  }

  function frontierCorrect(row) {
    return Boolean(row?.frontier?.correct === true);
  }

  function verificationScore(row) {
    const consistency = Number(row?.self_consistency) || 0;
    const rating = Number(row?.self_rating) || 0;
    return (consistency * rating) / 100;
  }

  function driftPool(rows) {
    if (!Array.isArray(rows)) return [];
    const strict = rows
      .filter(row => pHat(row) >= baseTau && verificationScore(row) >= VERIFY_TAU && !cheapCorrect(row) && frontierCorrect(row))
      .sort((a, b) => pHat(b) - pHat(a));

    if (strict.length) return strict;

    return rows
      .filter(row => verificationScore(row) >= VERIFY_TAU && !cheapCorrect(row) && frontierCorrect(row))
      .sort((a, b) => pHat(b) - pHat(a));
  }

  function routeOne(row) {
    const query = String(row?.query || "").trim();
    const phat = pHat(row);

    let route = "frontier";
    let finalCorrect = false;
    let cacheHit = false;
    let escalated = false;
    let verifyScore = null;

    if (!driftMode && query && cache.has(query)) {
      cacheHit = true;
      route = "cache";
      finalCorrect = cache.get(query).finalCorrect;
    } else {
      if (phat >= liveTau) {
        verifyScore = verificationScore(row);
        if (verifyScore < VERIFY_TAU) {
          escalated = true;
          route = "escalated";
          finalCorrect = frontierCorrect(row);
        } else {
          route = "cheap";
          finalCorrect = cheapCorrect(row);
        }
      } else {
        route = "frontier";
        finalCorrect = frontierCorrect(row);
      }

      if (query) {
        cache.set(query, { finalCorrect });
      }
    }

    const regression = !finalCorrect && frontierCorrect(row);

    return {
      row,
      id: row?.id || "",
      query,
      phat,
      tau: liveTau,
      route,
      cacheHit,
      escalated,
      verificationScore: verifyScore,
      finalCorrect,
      regression
    };
  }

  function regressionStats() {
    const n = recent.length;
    if (!n) {
      return { rate: 0, failures: 0, n: 0, ci: { lower: 0, upper: 0 } };
    }
    const failures = recent.reduce((sum, v) => sum + v, 0);
    const rate = failures / n;
    const ci = typeof window.wilson === "function"
      ? window.wilson(failures, n)
      : { lower: rate, upper: rate };

    return { rate, failures, n, ci };
  }

  function updateAuditVisuals(stats) {
    const maxVal = Math.max(0.12, epsilon * 1.6);
    if (window.Charts && typeof window.Charts.drawGauge === "function") {
      window.Charts.drawGauge("regression-gauge", stats.rate, maxVal, {
        epsilon,
        wilsonUpper: stats.n >= 4 ? stats.ci.upper : null
      });
    }

    const readout = $("audit-ci-readout");
    if (readout) {
      if (!stats.n) {
        readout.textContent = `Idle · ε budget = ${(epsilon * 100).toFixed(0)}% · click Replay to stream test traffic`;
      } else {
        readout.textContent =
          `Window ${stats.failures}/${stats.n} (${(stats.rate * 100).toFixed(1)}%) · ` +
          `Wilson 95% CI [${(stats.ci.lower * 100).toFixed(1)}%, ${(stats.ci.upper * 100).toFixed(1)}%] · ` +
          `live τ = ${liveTau.toFixed(3)}`;
      }
    }
  }

  function addSquare(result) {
    const ticker = $("replay-ticker");
    if (!ticker) return;

    const placeholder = ticker.querySelector(".ticker-placeholder");
    if (placeholder) placeholder.remove();

    const square = document.createElement("button");
    square.type = "button";
    square.className = "ticker-sq";

    if (result.cacheHit) {
      square.classList.add("is-cache");
    } else if (result.regression) {
      square.classList.add("is-regression");
    } else if (result.route === "cheap" && result.finalCorrect) {
      square.classList.add("is-cheap");
    } else if (result.route === "escalated") {
      square.classList.add("is-escalated");
    } else if (result.route === "frontier") {
      square.classList.add("is-frontier");
    } else {
      square.classList.add("is-both-wrong");
    }

    square.title =
      `${result.route.toUpperCase()} | p-hat ${result.phat.toFixed(2)} | τ ${result.tau.toFixed(2)}` +
      (result.regression ? " | REGRESSION" : "");
    square.setAttribute("aria-label", `Inspect trace for ${result.id || "query"}: ${square.title}`);
    square._warrantyTrace = result;

    square.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("warranty:trace", { detail: result }));
    });

    ticker.appendChild(square);
    while (ticker.children.length > MAX_SQUARES) {
      ticker.removeChild(ticker.firstElementChild);
    }
    ticker.scrollLeft = ticker.scrollWidth;
  }

  function saveCurrentStamp() {
    const stamp = $("certStamp");
    const detail = $("stampDetail");
    savedStamp = {
      status: stamp?.dataset.status || "certified",
      label: stamp?.textContent || "",
      detail: detail?.textContent || ""
    };
  }

  function restoreStamp() {
    if (!savedStamp || !window.UI) return;
    window.UI.setStamp(savedStamp.status, savedStamp.label, savedStamp.detail);
  }

  function tick() {
    const state = getUIState();
    if (!state || !Array.isArray(state.test) || !state.test.length) return;

    if (suspended) {
      liveTau = Math.min(1.01, liveTau + 0.03);
    }

    let row = null;
    if (driftMode) {
      const pool = driftPool(state.test);
      if (pool.length) {
        row = pool[driftIndex % pool.length];
        driftIndex++;
      } else {
        driftMode = false;
      }
    }

    if (!row) {
      row = state.test[normalIndex % state.test.length];
      normalIndex++;
    }

    const result = routeOne(row);
    history.push(result);

    recent.push(result.regression ? 1 : 0);
    if (recent.length > WINDOW_SIZE) recent.shift();

    const stats = regressionStats();
    addSquare(result);
    updateAuditVisuals(stats);

    const latestBtn = $("trace-latest-btn");
    if (latestBtn) latestBtn.disabled = false;

    if (driftMode && !suspended && recent.length >= 10 && stats.rate > epsilon) {
      suspended = true;
      window.UI.setStamp(
        "suspended",
        "Suspended — Drift detected",
        `Live regression ${(stats.rate * 100).toFixed(1)}% exceeded ε = ${(epsilon * 100).toFixed(0)}% · raising τ to ${liveTau.toFixed(2)}`
      );
      return;
    }

    if (suspended) {
      window.UI.setStamp(
        "suspended",
        "Suspended — Tightening τ",
        `Live τ = ${liveTau.toFixed(2)} · rolling ${(stats.rate * 100).toFixed(1)}% · Wilson CI upper ${(stats.ci.upper * 100).toFixed(1)}%`
      );

      if (recent.length >= 12 && stats.rate <= epsilon) {
        suspended = false;
        driftMode = false;
        window.UI.setStamp(
          "recovered",
          "Certified — Recovered",
          `Risk back inside budget (${(stats.rate * 100).toFixed(1)}% ≤ ${(epsilon * 100).toFixed(0)}%) at live τ = ${liveTau.toFixed(2)}`
        );
        const driftBtn = $("drift-btn");
        if (driftBtn) driftBtn.textContent = "Inject drift";
      }
    }
  }

  function startReplay() {
    if (running) return;
    const state = getUIState();
    if (!state || !Array.isArray(state.test) || !state.test.length) return;

    saveCurrentStamp();
    baseTau = Number.isFinite(Number(state.tau)) ? Number(state.tau) : 1.01;
    liveTau = baseTau;
    epsilon = Math.max(0, Number(state.eps) || 0) / 100;

    recent = [];
    history = [];
    normalIndex = 0;
    driftIndex = 0;
    driftMode = false;
    suspended = false;
    cache.clear();

    const ticker = $("replay-ticker");
    if (ticker) ticker.replaceChildren();

    running = true;
    const replayBtn = $("replay-btn");
    if (replayBtn) replayBtn.textContent = "Stop replay";

    updateAuditVisuals(regressionStats());
    tick();
    timer = setInterval(tick, STEP_MS);
  }

  function stopReplay(restore = true) {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }

    running = false;
    driftMode = false;
    suspended = false;

    const replayBtn = $("replay-btn");
    const driftBtn = $("drift-btn");
    if (replayBtn) replayBtn.textContent = "Replay test traffic";
    if (driftBtn) driftBtn.textContent = "Inject drift";

    if (restore) restoreStamp();
  }

  function injectDrift() {
    if (!running) startReplay();
    const state = getUIState();
    if (!state) return;

    const driftBtn = $("drift-btn");
    if (Number(state.eps) <= 0) {
      if (driftBtn) {
        driftBtn.textContent = "Switch to Normal mode first";
        setTimeout(() => { driftBtn.textContent = "Inject drift"; }, 1800);
      }
      return;
    }

    const pool = driftPool(state.test);
    if (!pool.length) {
      if (driftBtn) {
        driftBtn.textContent = "No drift cases available";
        setTimeout(() => { driftBtn.textContent = "Inject drift"; }, 1800);
      }
      return;
    }

    // If baseTau was refused (1.01), lower liveTau to the top drift candidate
    // so the user can observe drift detection and automatic tightening cleanly.
    if (liveTau > 1) {
      liveTau = Math.max(0.5, pHat(pool[0]) - 0.02);
    }

    driftMode = true;
    suspended = false;
    driftIndex = 0;

    if (driftBtn) driftBtn.textContent = "Drift active";
    window.UI.setStamp(
      "warning",
      "Monitoring drift",
      `Shifted traffic injected · auditing rolling window at τ = ${liveTau.toFixed(2)}`
    );
  }

  function resetReplay() {
    stopReplay(true);
    recent = [];
    history = [];
    cache.clear();
    normalIndex = 0;
    driftIndex = 0;

    const ticker = $("replay-ticker");
    if (ticker) {
      ticker.replaceChildren();
      const ph = document.createElement("span");
      ph.className = "ticker-placeholder";
      ph.textContent = "Streamed query tiles appear here — click any tile to inspect its decision trace.";
      ticker.appendChild(ph);
    }
    const latestBtn = $("trace-latest-btn");
    if (latestBtn) latestBtn.disabled = true;

    updateAuditVisuals(regressionStats());
  }

  function syncBudget(nextEps) {
    if (running) return;
    epsilon = Math.max(0, Number(nextEps) || 0);
    updateAuditVisuals(regressionStats());
  }

  document.addEventListener("DOMContentLoaded", () => {
    const replayBtn = $("replay-btn");
    const driftBtn = $("drift-btn");
    const latestBtn = $("trace-latest-btn");

    if (replayBtn) {
      replayBtn.addEventListener("click", () => {
        if (running) stopReplay(true);
        else startReplay();
      });
    }

    if (driftBtn) {
      driftBtn.addEventListener("click", injectDrift);
    }

    if (latestBtn) {
      latestBtn.addEventListener("click", () => {
        if (!history.length) return;
        window.dispatchEvent(new CustomEvent("warranty:trace", { detail: history[history.length - 1] }));
      });
    }

    updateAuditVisuals(regressionStats());
  });

  window.Replay = {
    start: startReplay,
    stop: stopReplay,
    reset: resetReplay,
    injectDrift,
    syncBudget,
    getHistory: () => history.slice(),
    getState: () => ({
      running,
      driftMode,
      suspended,
      epsilon,
      baseTau,
      liveTau,
      regressionRate: regressionStats().rate
    })
  };
})();
