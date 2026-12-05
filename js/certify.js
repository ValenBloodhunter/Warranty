(function () {
  "use strict";

  function logGamma(x) {
    const coefficients = [
      0.99999999999980993,
      676.5203681218851,
      -1259.1392167224028,
      771.32342877765313,
      -176.61502916214059,
      12.507343278686905,
      -0.13857109526572012,
      9.9843695780195716e-6,
      1.5056327351493116e-7
    ];

    const g = 7;

    if (x < 0.5) {
      return (
        Math.log(Math.PI) -
        Math.log(Math.sin(Math.PI * x)) -
        logGamma(1 - x)
      );
    }

    x -= 1;
    let a = coefficients[0];
    for (let i = 1; i < coefficients.length; i++) {
      a += coefficients[i] / (x + i);
    }

    const t = x + g + 0.5;
    return (
      0.5 * Math.log(2 * Math.PI) +
      (x + 0.5) * Math.log(t) -
      t +
      Math.log(a)
    );
  }

  function logChoose(n, k) {
    if (k < 0 || k > n) return -Infinity;
    return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  }

  function binomCDF(k, n, p) {
    if (n <= 0) return 1;
    if (k < 0) return 0;
    if (k >= n) return 1;
    if (p <= 0) return 1;
    if (p >= 1) return k >= n ? 1 : 0;

    let sum = 0;
    for (let i = 0; i <= k; i++) {
      const logP =
        logChoose(n, i) +
        i * Math.log(p) +
        (n - i) * Math.log1p(-p);
      sum += Math.exp(logP);
      if (sum >= 1) return 1;
    }

    return Math.min(1, Math.max(0, sum));
  }

  function riskUpperBound(failures, n, delta) {
    if (n <= 0) return 1;

    failures = Math.max(0, Math.min(n, Math.floor(failures)));
    delta = Math.max(1e-12, Math.min(1 - 1e-12, delta));

    if (failures >= n) return 1;
    if (failures === 0) {
      return 1 - Math.pow(delta, 1 / n);
    }

    let lo = 0;
    let hi = 1;

    // Exact one-sided Clopper-Pearson upper confidence bound:
    // find p such that P(X <= failures | p) = delta.
    for (let i = 0; i < 64; i++) {
      const mid = (lo + hi) / 2;
      const cdf = binomCDF(failures, n, mid);
      if (cdf > delta) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return hi;
  }

  function wilson(successes, n, z) {
    z = Number.isFinite(Number(z)) ? Number(z) : 1.959963984540054;
    if (n <= 0) {
      return { lower: 0, upper: 1 };
    }

    const clamped = Math.max(0, Math.min(n, Number(successes) || 0));
    const phat = clamped / n;
    const z2 = z * z;
    const denom = 1 + z2 / n;
    const center = phat + z2 / (2 * n);
    const margin = z * Math.sqrt((phat * (1 - phat)) / n + z2 / (4 * n * n));

    return {
      lower: Math.max(0, (center - margin) / denom),
      upper: Math.min(1, (center + margin) / denom)
    };
  }

  function certify(scores, losses, eps, delta) {
    delta = Number.isFinite(Number(delta)) ? Number(delta) : 0.05;
    eps = Number(eps);

    if (
      !Array.isArray(scores) ||
      !Array.isArray(losses) ||
      scores.length === 0 ||
      scores.length !== losses.length ||
      !Number.isFinite(eps)
    ) {
      return null;
    }

    eps = Math.max(0, Math.min(1, eps));
    if (eps === 0) return null;

    const paired = [];
    for (let i = 0; i < scores.length; i++) {
      const score = Number(scores[i]);
      if (!Number.isFinite(score)) continue;
      paired.push({
        score: Math.max(0, Math.min(1, score)),
        loss: Number(losses[i]) === 1 ? 1 : 0
      });
    }

    if (!paired.length) return null;

    // n is ALL calibration queries because frontier-routed queries contribute
    // zero routing-induced loss: regression = routing failures / ALL queries.
    const n = paired.length;

    // Evaluate unique score thresholds in fixed sequence from most conservative
    // (highest tau) toward more aggressive (lower tau), stopping on first failure.
    const thresholds = [...new Set(paired.map(row => row.score))].sort((a, b) => b - a);

    let best = null;

    for (const tau of thresholds) {
      let routedCount = 0;
      let failures = 0;

      for (let i = 0; i < n; i++) {
        if (paired[i].score >= tau) {
          routedCount++;
          failures += paired[i].loss;
        }
      }

      const empiricalRisk = failures / n;
      const upperBound = riskUpperBound(failures, n, delta);
      const pValue = binomCDF(failures, n, eps);

      if (upperBound <= eps) {
        best = {
          tau,
          n,
          routed: routedCount,
          failures,
          empiricalRisk,
          risk: upperBound,
          pValue,
          delta
        };
      } else {
        break;
      }
    }

    return best;
  }

  if (typeof window !== "undefined") {
    window.certify = certify;
    window.logGamma = logGamma;
    window.logChoose = logChoose;
    window.binomCDF = binomCDF;
    window.wilson = wilson;
    window.riskUpperBound = riskUpperBound;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      certify,
      logGamma,
      logChoose,
      binomCDF,
      wilson,
      riskUpperBound
    };
  }
})();
