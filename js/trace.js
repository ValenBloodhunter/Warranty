(function () {
  "use strict";

  const $ = id => document.getElementById(id);
  const VERIFY_TAU = 0.5;

  function formatMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return "$0.00000";
    if (n < 0.00001) return "<$0.00001";
    return "$" + n.toFixed(5);
  }

  function routeMeta(route) {
    switch (route) {
      case "cheap":
        return { label: "Cheap accepted", tone: "certified" };
      case "escalated":
        return { label: "Escalated to frontier", tone: "warning" };
      case "cache":
        return { label: "Exact cache hit", tone: "neutral" };
      default:
        return { label: "Direct frontier", tone: "primary" };
    }
  }

  function sliceLabel(slice) {
    if (slice === "math") return "Math (exact match)";
    if (slice === "mcq") return "Multiple choice (exact match)";
    if (slice === "support") return "Customer support (LLM-judged)";
    return slice || "Benchmark";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeMetricRow(label, valueText, tone) {
    const row = el("div", "trace-kv");
    row.appendChild(el("span", "trace-k", label));
    const val = el("strong", "trace-v" + (tone ? " is-" + tone : ""), valueText);
    row.appendChild(val);
    return row;
  }

  function renderTrace(detail) {
    const panel = $("trace-panel");
    const backdrop = $("trace-backdrop");
    const container = $("trace-content");
    if (!panel || !container || !detail || !detail.row) return;

    const row = detail.row;
    const uiState = window.UI && typeof window.UI.getState === "function" ? window.UI.getState() : null;
    const prices = uiState ? uiState.prices : null;
    const trainRows = uiState && Array.isArray(uiState.train) ? uiState.train : [];

    const cheapCost = window.Router ? window.Router.costOf(row, "cheap", prices) : 0;
    const frontierCost = window.Router ? window.Router.costOf(row, "frontier", prices) : 0;

    let routedCost = frontierCost;
    if (detail.cacheHit) routedCost = 0;
    else if (detail.route === "cheap") routedCost = cheapCost * (detail.verificationScore !== null ? 3 : 1);
    else if (detail.route === "escalated") routedCost = cheapCost * 3 + frontierCost;

    const routeInfo = routeMeta(detail.route);
    container.replaceChildren();

    // Header badges
    const badges = el("div", "trace-badges");
    badges.appendChild(el("span", `pill pill-${routeInfo.tone}`, routeInfo.label));
    badges.appendChild(el("span", "pill pill-neutral", sliceLabel(row.slice)));
    if (detail.regression) {
      badges.appendChild(el("span", "pill pill-danger", "Routing regression"));
    } else if (detail.finalCorrect) {
      badges.appendChild(el("span", "pill pill-certified", "Correct"));
    } else {
      badges.appendChild(el("span", "pill pill-neutral", "Both models missed"));
    }
    container.appendChild(badges);

    // Query block
    const querySection = el("section", "trace-block");
    querySection.appendChild(el("h4", "trace-section-title", `Query ${row.id ? "(" + row.id + ")" : ""}`));
    querySection.appendChild(el("p", "trace-query", row.query || "—"));
    container.appendChild(querySection);

    // Routing math block
    const mathSection = el("section", "trace-block");
    mathSection.appendChild(el("h4", "trace-section-title", "Routing decision"));
    const grid = el("div", "trace-kv-grid");
    const phat = Number(detail.phat || 0);
    const tau = Number(detail.tau || 1.01);
    grid.appendChild(makeMetricRow("Estimated p-hat", phat.toFixed(3)));
    grid.appendChild(makeMetricRow("Active threshold τ", tau.toFixed(3)));
    grid.appendChild(makeMetricRow("Threshold gate", phat >= tau ? "p-hat ≥ τ (try cheap)" : "p-hat < τ (frontier)", phat >= tau ? "certified" : "primary"));

    if (detail.verificationScore !== null && Number.isFinite(detail.verificationScore)) {
      const passed = detail.verificationScore >= VERIFY_TAU;
      const sc = Number(row.self_consistency || 0).toFixed(2);
      const sr = Number(row.self_rating || 0);
      grid.appendChild(
        makeMetricRow(
          "Verification score q",
          `${detail.verificationScore.toFixed(2)} (${sc} × ${sr}%)`,
          passed ? "certified" : "warning"
        )
      );
    }

    grid.appendChild(makeMetricRow("Routed cost", formatMoney(routedCost)));
    grid.appendChild(makeMetricRow("Always-frontier cost", formatMoney(frontierCost)));
    mathSection.appendChild(grid);
    container.appendChild(mathSection);

    // Model outputs comparison
    const compareSection = el("section", "trace-block");
    compareSection.appendChild(el("h4", "trace-section-title", "Model outputs"));
    if (row.gold) {
      const goldBox = el("div", "trace-gold");
      goldBox.appendChild(el("span", "trace-k", "Reference answer"));
      goldBox.appendChild(el("strong", "", String(row.gold)));
      compareSection.appendChild(goldBox);
    }

    const modelsWrap = el("div", "trace-models");
    [["Cheap model", row.cheap], ["Frontier model", row.frontier]].forEach(([label, data]) => {
      if (!data) return;
      const card = el("div", "trace-model-card");
      const head = el("div", "trace-model-head");
      head.appendChild(el("strong", "", label));
      head.appendChild(
        el(
          "span",
          `pill ${data.correct ? "pill-certified" : "pill-danger"}`,
          data.correct ? "Correct" : "Wrong"
        )
      );
      card.appendChild(head);
      card.appendChild(el("p", "trace-model-answer", String(data.answer ?? "—")));
      const meta = `${Number(data.in_tok || 0)} in / ${Number(data.out_tok || 0)} out tok` +
        (data.ms ? ` · ${Math.round(Number(data.ms))} ms` : "");
      card.appendChild(el("div", "trace-model-meta", meta));
      modelsWrap.appendChild(card);
    });
    compareSection.appendChild(modelsWrap);
    container.appendChild(compareSection);

    // Nearest training neighbours
    if (window.Router && typeof window.Router.findNeighbours === "function" && trainRows.length) {
      const neighbours = window.Router.findNeighbours(row, trainRows, 5);
      if (neighbours.length) {
        const nbrSection = el("section", "trace-block");
        nbrSection.appendChild(el("h4", "trace-section-title", "Top 5 training neighbours (kNN)"));
        const list = el("ul", "trace-neighbours");
        neighbours.forEach(item => {
          const li = el("li", "trace-neighbour");
          const top = el("div", "trace-neighbour-head");
          top.appendChild(el("span", "trace-sim", `cos ${item.similarity.toFixed(2)}`));
          const cheapOk = Boolean(item.row.cheap && item.row.cheap.correct);
          top.appendChild(
            el(
              "span",
              `pill ${cheapOk ? "pill-certified" : "pill-danger"}`,
              cheapOk ? "Cheap ok" : "Cheap wrong"
            )
          );
          li.appendChild(top);
          const snippet = String(item.row.query || "").slice(0, 120);
          li.appendChild(el("p", "", snippet + (String(item.row.query || "").length > 120 ? "…" : "")));
          list.appendChild(li);
        });
        nbrSection.appendChild(list);
        container.appendChild(nbrSection);
      }
    }

    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    if (backdrop) backdrop.hidden = false;
  }

  function closeTrace() {
    const panel = $("trace-panel");
    const backdrop = $("trace-backdrop");
    if (panel) {
      panel.classList.remove("open");
      panel.setAttribute("aria-hidden", "true");
    }
    if (backdrop) backdrop.hidden = true;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const closeBtn = $("trace-close-btn");
    const backdrop = $("trace-backdrop");
    if (closeBtn) closeBtn.addEventListener("click", closeTrace);
    if (backdrop) backdrop.addEventListener("click", closeTrace);

    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        const panel = $("trace-panel");
        if (panel && panel.classList.contains("open")) {
          closeTrace();
        }
      }
    });

    window.addEventListener("warranty:trace", event => {
      if (event.detail) renderTrace(event.detail);
    });
  });

  window.Trace = {
    open: renderTrace,
    close: closeTrace
  };
})();
