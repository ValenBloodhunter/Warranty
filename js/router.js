(function () {
  "use strict";

  function cosine(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return 0;
    if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;

    let dot = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < a.length; i++) {
      const x = Number(a[i]) || 0;
      const y = Number(b[i]) || 0;
      dot += x * y;
      normA += x * x;
      normB += y * y;
    }

    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  function findNeighbours(row, trainRows, k) {
    const limit = Number.isFinite(k) ? Math.max(1, Math.floor(k)) : 20;
    if (!row || !Array.isArray(row.vec) || !Array.isArray(trainRows) || trainRows.length === 0) {
      return [];
    }

    return trainRows
      .filter(function (candidate) {
        return candidate && candidate !== row && Array.isArray(candidate.vec);
      })
      .map(function (candidate) {
        return {
          row: candidate,
          similarity: cosine(row.vec, candidate.vec)
        };
      })
      .sort(function (a, b) {
        return b.similarity - a.similarity;
      })
      .slice(0, limit);
  }

  function predictPHat(row, trainRows, k) {
    const neighbours = findNeighbours(row, trainRows, k);
    if (neighbours.length === 0) return 0;

    let weightedSuccess = 0;
    let totalWeight = 0;

    neighbours.forEach(function (item) {
      const weight = Math.max(0, item.similarity);
      const success = item.row.cheap && item.row.cheap.correct === true ? 1 : 0;
      weightedSuccess += weight * success;
      totalWeight += weight;
    });

    if (totalWeight === 0) {
      let successes = 0;
      neighbours.forEach(function (item) {
        if (item.row.cheap && item.row.cheap.correct === true) successes++;
      });
      return successes / neighbours.length;
    }

    return weightedSuccess / totalWeight;
  }

  function lossIfCheap(row) {
    if (!row) return 0;
    const cheapWrong = !(row.cheap && row.cheap.correct === true);
    const frontierRight = Boolean(row.frontier && row.frontier.correct === true);
    return cheapWrong && frontierRight ? 1 : 0;
  }

  function resolvePrice(prices, which) {
    if (!prices || typeof prices !== "object") return null;
    if (prices[which] && typeof prices[which] === "object") {
      return prices[which];
    }
    if (prices.benchmark && prices.benchmark[which] && typeof prices.benchmark[which] === "object") {
      return prices.benchmark[which];
    }
    return null;
  }

  function costOf(row, which, prices) {
    if (!row || !prices) return 0;
    const model = row[which];
    if (!model) return 0;

    const price = resolvePrice(prices, which);
    if (!price) return 0;

    const inputTokens = Number(model.in_tok ?? model.input_tokens) || 0;
    const outputTokens = Number(model.out_tok ?? model.output_tokens) || 0;
    const inputPrice = Number(price.in_per_1m ?? price.input) || 0;
    const outputPrice = Number(price.out_per_1m ?? price.output) || 0;

    return (
      (inputTokens * inputPrice) / 1000000 +
      (outputTokens * outputPrice) / 1000000
    );
  }

  function simulate(rows, tau, prices, options) {
    options = options || {};
    prices = prices || {};

    const data = Array.isArray(rows) ? rows : [];
    const threshold = Number.isFinite(Number(tau)) ? Number(tau) : 1.01;
    const useCache = options.cache === true;
    const useVerify = options.verify === true;
    const tau2 = Number.isFinite(Number(options.tau2)) ? Number(options.tau2) : 0.5;

    let totalCost = 0;
    let costAlwaysFrontier = 0;
    let correct = 0;
    let regressionCount = 0;
    let cheapCount = 0;
    let escalatedCount = 0;
    let cacheCount = 0;
    let frontierDirectCount = 0;
    let overheadCost = 0;
    let cheapWinsCount = 0;

    const cache = new Map();

    data.forEach(function (row) {
      if (!row) return;

      const frontierCost = costOf(row, "frontier", prices);
      const cheapCost = costOf(row, "cheap", prices);
      const cheapOk = Boolean(row.cheap && row.cheap.correct === true);
      const frontierOk = Boolean(row.frontier && row.frontier.correct === true);

      costAlwaysFrontier += frontierCost;

      const query = String(row.query || "").trim();
      let finalCorrect = false;

      if (useCache && query && cache.has(query)) {
        cacheCount++;
        finalCorrect = cache.get(query).finalCorrect;
      } else {
        const phat = Number.isFinite(Number(row.phat)) ? Number(row.phat) : 0;

        if (phat >= threshold) {
          cheapCount++;
          totalCost += cheapCost;

          let shouldEscalate = false;

          if (useVerify) {
            // Self-consistency verification runs on every cheap-routed query
            // before deciding whether to accept or escalate (2 extra cheap calls).
            const verificationCost = cheapCost * 2;
            overheadCost += verificationCost;
            totalCost += verificationCost;

            const consistency = Number(row.self_consistency) || 0;
            const rating = Number(row.self_rating) || 0;
            const verificationScore = (consistency * rating) / 100;

            if (verificationScore < tau2) {
              shouldEscalate = true;
            }
          }

          if (shouldEscalate) {
            escalatedCount++;
            totalCost += frontierCost;
            finalCorrect = frontierOk;
          } else {
            finalCorrect = cheapOk;
          }
        } else {
          frontierDirectCount++;
          totalCost += frontierCost;
          finalCorrect = frontierOk;
        }

        if (query) {
          cache.set(query, { finalCorrect: finalCorrect });
        }
      }

      if (finalCorrect) correct++;
      if (!finalCorrect && frontierOk) regressionCount++;
      if (cheapOk && !frontierOk) cheapWinsCount++;
    });

    const n = data.length;
    const cheapAcceptedCount = Math.max(0, cheapCount - escalatedCount);

    return {
      n: n,
      cost: totalCost,
      avgCost: n ? totalCost / n : 0,
      costPer1k: n ? (totalCost / n) * 1000 : 0,
      costAlwaysFrontier: costAlwaysFrontier,
      accuracy: n ? correct / n : 0,
      regressionCount: regressionCount,
      regressionRate: n ? regressionCount / n : 0,
      pctCheap: n ? cheapCount / n : 0,
      pctCheapAccepted: n ? cheapAcceptedCount / n : 0,
      pctEscalated: n ? escalatedCount / n : 0,
      pctCache: n ? cacheCount / n : 0,
      pctFrontier: n ? frontierDirectCount / n : 0,
      overheadCost: overheadCost,
      cheapWinsCount: cheapWinsCount,
      regretCount: regressionCount
    };
  }

  const api = {
    cosine: cosine,
    findNeighbours: findNeighbours,
    predictPHat: predictPHat,
    lossIfCheap: lossIfCheap,
    costOf: costOf,
    simulate: simulate
  };

  if (typeof window !== "undefined") {
    window.Router = api;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
