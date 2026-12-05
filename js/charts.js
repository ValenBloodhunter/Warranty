(function () {
  "use strict";

  function getPalette() {
    const isDark = document.documentElement.dataset.theme === "dark";
    if (isDark) {
      return {
        grid: "#243044",
        axis: "#33425B",
        label: "#94A3B8",
        ink: "#F1F5F9",
        primary: "#60A5FA",
        primarySoft: "rgba(96, 165, 250, 0.2)",
        certified: "#34D399",
        certifiedSoft: "rgba(52, 211, 153, 0.2)",
        warning: "#FBBF24",
        danger: "#F87171",
        baseline: "#94A3B8",
        surface: "#131924"
      };
    }
    return {
      grid: "#E2E6EE",
      axis: "#CBD5E1",
      label: "#64748B",
      ink: "#0F172A",
      primary: "#1D4ED8",
      primarySoft: "rgba(29, 78, 216, 0.14)",
      certified: "#059669",
      certifiedSoft: "rgba(5, 150, 105, 0.16)",
      warning: "#D97706",
      danger: "#DC2626",
      baseline: "#64748B",
      surface: "#FFFFFF"
    };
  }

  let lastGaugeArgs = null;

  let paretoState = {
    curve: [],
    baselines: [],
    current: null,
    plottedPoints: [],
    hovered: null
  };

  let resizeBound = false;

  function setupCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(240, Math.round(rect.width || canvas.width || 560));
    const cssHeight = Math.max(120, Math.round(rect.height || canvas.height || 280));

    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function formatCost1k(val) {
    return "$" + Number(val || 0).toFixed(3);
  }

  function updateTooltip(point, canvas) {
    const tip = document.getElementById("pareto-tooltip");
    if (!tip) return;
    if (!point) {
      tip.hidden = true;
      return;
    }

    const label = point.label || "Operating point";
    const acc = (Number(point.accuracy || 0) * 100).toFixed(1) + "%";
    const cost1k = formatCost1k(point.costPer1k);
    const extra = point.eps !== undefined ? ` · ε = ${point.eps}%` : "";
    const reg = point.regression !== undefined ? ` · reg ${(point.regression * 100).toFixed(1)}%` : "";

    tip.textContent = `${label}: ${acc} accuracy · ${cost1k}/1K${extra}${reg}`;
    tip.hidden = false;

    const rect = canvas.getBoundingClientRect();
    const x = Math.min(Math.max(12, point.px + 12), Math.max(12, rect.width - 250));
    const y = Math.max(10, point.py - 36);
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  }

  function renderPareto() {
    const canvas = document.getElementById("paretoChart");
    if (!canvas) return;

    const PALETTE = getPalette();
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const pad = { top: 24, right: 24, bottom: 44, left: 54 };
    const plotW = Math.max(80, width - pad.left - pad.right);
    const plotH = Math.max(80, height - pad.top - pad.bottom);

    const allPoints = [
      ...paretoState.curve,
      ...paretoState.baselines,
      ...(paretoState.current ? [paretoState.current] : [])
    ].filter(p => p && Number.isFinite(Number(p.costPer1k ?? p.x)) && Number.isFinite(Number(p.accuracy ?? p.y)));

    if (!allPoints.length) {
      ctx.fillStyle = PALETTE.label;
      ctx.font = '500 13px "IBM Plex Sans", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("Loading benchmark frontier…", width / 2, height / 2);
      return;
    }

    const xs = allPoints.map(p => Number(p.costPer1k ?? p.x));
    const ys = allPoints.map(p => Number(p.accuracy ?? p.y));

    const maxX = Math.max(...xs, 0.01) * 1.1;
    const minX = 0;
    const rawMinY = Math.min(...ys);
    const minY = Math.max(0, Math.floor((rawMinY - 0.04) * 20) / 20);
    const maxY = Math.min(1, Math.ceil((Math.max(...ys) + 0.025) * 20) / 20);
    const spanY = Math.max(0.05, maxY - minY);

    const sx = x => pad.left + ((x - minX) / (maxX - minX)) * plotW;
    const sy = y => pad.top + plotH - ((y - minY) / spanY) * plotH;

    // Gridlines
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 1;
    ctx.font = '400 11px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = PALETTE.label;

    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const val = minY + (spanY * i) / yTicks;
      const py = sy(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(pad.left + plotW, py);
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(Math.round(val * 100) + "%", pad.left - 8, py);
    }

    const xTicks = 4;
    for (let i = 0; i <= xTicks; i++) {
      const val = (maxX * i) / xTicks;
      const px = sx(val);
      ctx.beginPath();
      ctx.moveTo(px, pad.top);
      ctx.lineTo(px, pad.top + plotH);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("$" + val.toFixed(2), px, pad.top + plotH + 8);
    }

    // Axis titles
    ctx.fillStyle = PALETTE.label;
    ctx.font = '500 11px "IBM Plex Sans", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("Cost per 1,000 queries (USD)", pad.left + plotW / 2, height - 10);

    ctx.save();
    ctx.translate(15, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText("Accuracy", 0, 0);
    ctx.restore();

    const plotted = [];

    // WARRANTY curve
    const sortedCurve = paretoState.curve
      .slice()
      .sort((a, b) => Number(a.costPer1k ?? a.x) - Number(b.costPer1k ?? b.x));

    if (sortedCurve.length > 1) {
      ctx.beginPath();
      sortedCurve.forEach((p, idx) => {
        const px = sx(Number(p.costPer1k ?? p.x));
        const py = sy(Number(p.accuracy ?? p.y));
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = PALETTE.primary;
      ctx.lineWidth = 2.25;
      ctx.stroke();
    }

    sortedCurve.forEach(p => {
      const costPer1k = Number(p.costPer1k ?? p.x);
      const accuracy = Number(p.accuracy ?? p.y);
      const px = sx(costPer1k);
      const py = sy(accuracy);
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.surface;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.primary;
      ctx.stroke();

      plotted.push({
        label: `WARRANTY (ε = ${p.eps}%)`,
        costPer1k,
        accuracy,
        eps: p.eps,
        regression: p.regression,
        px,
        py
      });
    });

    // Baselines with clean non-overlapping label offsets
    const labelOffsets = {
      "Always Frontier": { dx: -8, dy: -8, align: "right", base: "bottom" },
      "Always Cheap": { dx: 9, dy: 4, align: "left", base: "middle" },
      "Fixed p-hat = 0.7": { dx: -9, dy: -6, align: "right", base: "bottom" },
      "Length Heuristic": { dx: 9, dy: 1, align: "left", base: "middle" },
      "Random 50/50": { dx: 9, dy: 13, align: "left", base: "top" }
    };

    ctx.font = '500 11px "IBM Plex Sans", system-ui, sans-serif';
    paretoState.baselines.forEach(b => {
      const costPer1k = Number(b.costPer1k ?? b.x);
      const accuracy = Number(b.accuracy ?? b.y);
      const px = sx(costPer1k);
      const py = sy(accuracy);

      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.baseline;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = PALETTE.surface;
      ctx.stroke();

      const shortName = String(b.name || "")
        .replace("Length Heuristic", "Length")
        .replace("Fixed p-hat = 0.7", "Fixed 0.7")
        .replace("Always ", "");

      const pos = labelOffsets[b.name] || {
        dx: px > pad.left + plotW * 0.72 ? -8 : 8,
        dy: -6,
        align: px > pad.left + plotW * 0.72 ? "right" : "left",
        base: "bottom"
      };

      ctx.fillStyle = PALETTE.label;
      ctx.textAlign = pos.align;
      ctx.textBaseline = pos.base;
      ctx.fillText(shortName, px + pos.dx, py + pos.dy);

      plotted.push({
        label: b.name || "Baseline",
        costPer1k,
        accuracy,
        regression: b.regression,
        px,
        py
      });
    });

    // Active current operating point
    if (paretoState.current) {
      const cur = paretoState.current;
      const costPer1k = Number(cur.costPer1k ?? cur.x);
      const accuracy = Number(cur.accuracy ?? cur.y);
      const px = sx(costPer1k);
      const py = sy(accuracy);
      const accent = cur.certified === false ? PALETTE.danger : PALETTE.certified;

      // Crosshair guides
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, pad.top + plotH);
      ctx.lineTo(px, py);
      ctx.lineTo(pad.left, py);
      ctx.stroke();
      ctx.restore();

      // Halo + dot
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.fillStyle = cur.certified === false ? "rgba(220,38,38,0.16)" : PALETTE.certifiedSoft;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE.surface;
      ctx.stroke();

      plotted.push({
        label: `Active policy (ε = ${cur.eps}%)`,
        costPer1k,
        accuracy,
        eps: cur.eps,
        regression: cur.regression,
        px,
        py
      });
    }

    paretoState.plottedPoints = plotted;
  }

  function bindParetoInteractions(canvas) {
    if (canvas._warrantyBound) return;
    canvas._warrantyBound = true;

    canvas.addEventListener("pointermove", event => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;

      let closest = null;
      let bestDist = 18;

      paretoState.plottedPoints.forEach(p => {
        const d = Math.hypot(p.px - x, p.py - y);
        if (d < bestDist) {
          bestDist = d;
          closest = p;
        }
      });

      paretoState.hovered = closest;
      canvas.style.cursor = closest ? "pointer" : "default";
      updateTooltip(closest, canvas);
    });

    canvas.addEventListener("pointerleave", () => {
      paretoState.hovered = null;
      updateTooltip(null, canvas);
    });

    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener("resize", () => {
        renderPareto();
      });
    }
  }

  function initPareto() {
    const canvas = document.getElementById("paretoChart");
    if (!canvas) return null;
    bindParetoInteractions(canvas);
    renderPareto();
    return canvas;
  }

  function updatePareto(warrantyCurve, baselinePoints, currentPoint) {
    paretoState.curve = Array.isArray(warrantyCurve) ? warrantyCurve : [];
    paretoState.baselines = Array.isArray(baselinePoints) ? baselinePoints : [];
    paretoState.current = currentPoint || null;
    const canvas = document.getElementById("paretoChart");
    if (canvas) {
      bindParetoInteractions(canvas);
      renderPareto();
    }
  }

  function drawGauge(canvasOrId, value, maxValue, options) {
    lastGaugeArgs = [canvasOrId, value, maxValue, options];
    const canvas = typeof canvasOrId === "string" ? document.getElementById(canvasOrId) : canvasOrId;
    if (!canvas) return;

    const PALETTE = getPalette();
    options = options || {};
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const max = Number(maxValue) > 0 ? Number(maxValue) : 0.15;
    const current = Math.max(0, Math.min(Number(value) || 0, max));
    const eps = Number.isFinite(Number(options.epsilon)) ? Math.max(0, Math.min(Number(options.epsilon), max)) : null;
    const ciUpper = Number.isFinite(Number(options.wilsonUpper)) ? Math.max(0, Math.min(Number(options.wilsonUpper), max)) : null;

    const cx = width / 2;
    const cy = height - 18;
    const radius = Math.min(width * 0.41, height - 28);
    const startAngle = Math.PI;
    const lineWidth = Math.max(10, Math.round(radius * 0.18));

    // Track
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, Math.PI * 2);
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.strokeStyle = PALETTE.grid;
    ctx.stroke();

    // Wilson CI upper arc (soft band)
    if (ciUpper !== null && ciUpper > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI * (ciUpper / max));
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.strokeStyle = eps !== null && ciUpper > eps ? "rgba(217, 119, 6, 0.24)" : "rgba(5, 150, 105, 0.18)";
      ctx.stroke();
    }

    // Active value arc
    const ratio = current / max;
    const exceeded = eps !== null && current > eps;
    const color = exceeded ? PALETTE.danger : ratio > 0.7 ? PALETTE.warning : PALETTE.certified;

    if (ratio > 0.001) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI * ratio);
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    // Budget threshold tick (epsilon)
    if (eps !== null && eps > 0) {
      const tickAngle = startAngle + Math.PI * (eps / max);
      const inner = radius - lineWidth * 0.72;
      const outer = radius + lineWidth * 0.72;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(tickAngle) * inner, cy + Math.sin(tickAngle) * inner);
      ctx.lineTo(cx + Math.cos(tickAngle) * outer, cy + Math.sin(tickAngle) * outer);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = PALETTE.ink;
      ctx.stroke();
    }

    // Readout text
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '600 20px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((current * 100).toFixed(1) + "%", cx, cy - radius * 0.34);

    ctx.fillStyle = PALETTE.label;
    ctx.font = '500 11px "IBM Plex Sans", system-ui, sans-serif';
    ctx.fillText(eps !== null ? `budget ε = ${(eps * 100).toFixed(0)}%` : "rolling regression", cx, cy - 4);
  }

  function redraw() {
    renderPareto();
    if (lastGaugeArgs) {
      drawGauge.apply(null, lastGaugeArgs);
    }
  }

  window.addEventListener("warranty:theme", redraw);

  window.Charts = {
    initPareto,
    updatePareto,
    drawGauge,
    redraw
  };
})();
