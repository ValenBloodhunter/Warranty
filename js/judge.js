(function () {
  "use strict";

  const $ = id => document.getElementById(id);

  let running = false;
  let abortRequested = false;
  let startedAt = 0;
  let originalEpsilon = 8;
  let originalMode = "normal";

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function wait(ms) {
    const pieces = Math.ceil(ms / 150);
    for (let i = 0; i < pieces; i++) {
      if (abortRequested) throw new Error("JUDGE_ABORT");
      await sleep(Math.min(150, ms - i * 150));
    }
  }

  function caption(text) {
    const element = $("judge-caption");
    if (!element) return;
    element.textContent = text;
    element.hidden = false;
  }

  function hideCaption() {
    const element = $("judge-caption");
    if (element) element.hidden = true;
  }

  async function setMode(mode) {
    const select = $("criticalityMode");
    if (!select) return;
    select.value = mode;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(350);
  }

  async function setEpsilon(value) {
    const slider = $("epsSlider");
    if (!slider) return;
    slider.value = String(value);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    if (window.UI && typeof window.UI.renderNow === "function") {
      await window.UI.renderNow();
    }
    await wait(350);
  }

  async function waitForReplay(condition, timeout = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (abortRequested) throw new Error("JUDGE_ABORT");
      if (window.Replay && typeof window.Replay.getState === "function") {
        if (condition(window.Replay.getState())) return true;
      }
      await sleep(200);
    }
    return false;
  }

  function updateButton() {
    const button = $("judge-mode-btn");
    if (!button) return;
    button.textContent = running ? "Stop walkthrough" : "Guided walkthrough";
    button.setAttribute("aria-pressed", String(running));
  }

  function requestAbort() {
    if (!running) return;
    if (Date.now() - startedAt < 800) return;
    abortRequested = true;
  }

  function highlight(element, duration = 3500) {
    if (!element) return;
    element.classList.add("is-spotlight");
    setTimeout(() => element.classList.remove("is-spotlight"), duration);
  }

  async function runJudgeMode() {
    if (running) {
      requestAbort();
      return;
    }

    const labSection = $("lab");
    if (labSection) {
      labSection.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    running = true;
    abortRequested = false;
    startedAt = Date.now();

    originalEpsilon = Number($("epsSlider")?.value) || 8;
    originalMode = $("criticalityMode")?.value || "normal";
    updateButton();

    try {
      caption("1/6 · Starting with an 8% quality-regression budget at 95% statistical confidence.");
      await setMode("normal");
      await setEpsilon(8);
      await wait(3200);

      caption("2/6 · Tightening ε to 1%: when evidence is insufficient, WARRANTY refuses and routes 100% to frontier.");
      await setEpsilon(1);
      await wait(3400);

      caption("3/6 · Sweeping ε from 3% to 25% to trace the certified cost-vs-accuracy Pareto frontier.");
      const paretoWrap = $("paretoChart")?.closest(".lab-panel");
      highlight(paretoWrap, 7500);
      for (const eps of [3, 5, 8, 12, 16, 20, 25]) {
        await setEpsilon(eps);
        await wait(750);
      }

      await setEpsilon(8);
      caption("4/6 · Replaying held-out test traffic while auditing rolling regression with a Wilson 95% CI.");
      if (window.Replay) {
        window.Replay.reset();
        window.Replay.start();
      }
      await wait(4500);

      caption("5/6 · Injecting distribution shift: traffic moves toward queries where the cheap model is over-confident.");
      if (window.Replay) window.Replay.injectDrift();

      const suspended = await waitForReplay(s => s.suspended === true, 12000);
      if (suspended) {
        caption("Drift detected — certificate suspended while WARRANTY tightens τ and recovers safely.");
        await waitForReplay(s => !s.suspended && !s.driftMode, 14000);
      }

      caption("6/6 · Ablation compares routing, verification, and caching on identical held-out test queries.");
      if (window.Replay) window.Replay.stop(false);
      highlight($("ablationBody")?.closest(".lab-panel"), 4000);
      await wait(4000);

      caption("Walkthrough complete. Click any ticker tile to inspect its full kNN decision trace.");
      await wait(3000);
    } catch (error) {
      if (error?.message === "JUDGE_ABORT") {
        caption("Walkthrough stopped.");
      } else {
        caption("Walkthrough stopped unexpectedly.");
      }
    } finally {
      if (window.Replay) window.Replay.stop(true);
      await setMode(originalMode).catch(() => {});
      await setEpsilon(originalEpsilon).catch(() => {});
      running = false;
      abortRequested = false;
      updateButton();
      setTimeout(() => {
        if (!running) hideCaption();
      }, 2200);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const button = $("judge-mode-btn");
    if (button) button.addEventListener("click", runJudgeMode);

    document.addEventListener("keydown", event => {
      if (running && event.key === "Escape") requestAbort();
    });
  });

  window.JudgeMode = {
    start: runJudgeMode,
    stop: requestAbort,
    isRunning: () => running
  };
})();
