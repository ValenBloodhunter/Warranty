(function () {
  "use strict";

  const ACCESS_CODE_KEY = "warranty-demo-access-code";

  const TIERS = {
    low: {
      name: "Low",
      short: "20B",
      label: "GPT-OSS 20B",
      model: "openai/gpt-oss-20b",
      input: 0.018,
      output: 0.09
    },
    good: {
      name: "Good",
      short: "Luna",
      label: "GPT-6 Luna",
      model: "openai/gpt-6-luna",
      input: 0.10,
      output: 0.50
    },
    best: {
      name: "Best",
      short: "Astra",
      label: "GPT-6 Astra",
      model: "openai/gpt-6-astra",
      input: 10,
      output: 50
    }
  };

  // Fallback anchors used until data/routing-anchors.json loads
  const FALLBACK_ANCHORS = [
    { tier: "low", complexity: 14, category: "General question", text: "Explain how compound interest works in one concrete everyday example." },
    { tier: "low", complexity: 15, category: "Writing & language", text: "Rewrite this short email to sound warmer and more polite." },
    { tier: "good", complexity: 48, category: "Software & systems", text: "Find the bug in this async JavaScript function and propose a clean fix with error handling." },
    { tier: "good", complexity: 50, category: "Research & comparison", text: "Compare React Server Components and Astro for a content site with trade-offs." },
    { tier: "best", complexity: 94, category: "Frontier math & science", text: "Solve the Riemann hypothesis from first principles using analytic continuation of the zeta function." },
    { tier: "best", complexity: 90, category: "Frontier math & science", text: "Prove Godel's incompleteness theorem or P vs NP rigorously from axioms." },
    { tier: "best", complexity: 86, category: "High-impact decision", text: "Review legal liability clauses in this contract and flag medical or security safety risks." }
  ];

  const LEXICONS = {
    highRisk: [
      "medical", "medicine", "diagnose", "diagnosis", "diagnostic", "treatment", "dosage",
      "legal", "lawsuit", "contract", "liability", "indemnification", "fiduciary", "regulatory",
      "financial", "investment", "investing", "emergency", "suicide", "self-harm",
      "exploit", "vulnerability", "clinical"
    ],
    frontierScience: [
      "riemann", "hypothesis", "conjecture", "millennium", "navier", "stokes", "yang-mills",
      "poincare", "fermat", "goldbach", "collatz", "godel", "incompleteness", "zeta",
      "manifold", "cohomology", "topology", "galois", "hilbert", "banach", "sobolev",
      "stochastic", "hamiltonian", "lagrangian", "quantum", "relativity", "schrodinger",
      "dirac", "einstein", "black-scholes", "bellman", "fokker-planck", "byzantine",
      "paxos", "raft", "hindley-milner", "snark", "cryptographic", "conformal",
      "eigenvalue", "undecidable", "turing", "axioms", "axiomatic", "homology",
      "analytic", "continuation", "variational", "thermodynamics", "electrodynamics",
      "chromodynamics", "np-hard", "np-complete"
    ],
    math: [
      "math", "mathematics", "solve", "calculate", "equation", "equations", "proof", "prove",
      "derive", "derivation", "theorem", "lemma", "corollary", "probability", "statistics",
      "integral", "derivative", "matrix", "regression", "optimization", "optimize", "optimise",
      "variance", "determinant", "gradient", "asymptotic", "convergence", "prime", "primes",
      "calculus", "algebra", "differential", "fourier", "laplace", "polynomial", "distribution"
    ],
    coding: [
      "code", "coding", "program", "programming", "debug", "debugging", "bug", "function",
      "algorithm", "algorithms", "sql", "postgres", "postgresql", "api", "script", "compiler",
      "typescript", "javascript", "python", "rust", "java", "architecture", "refactor",
      "regex", "database", "docker", "kubernetes", "async", "concurrency", "lock-free",
      "distributed", "microservice", "redis", "nginx", "react", "graphql", "oauth", "cors",
      "memory", "kernel", "thread", "mutex", "deadlock", "pipeline"
    ],
    research: [
      "research", "sources", "cite", "citation", "evidence", "compare", "contrast",
      "tradeoffs", "trade-offs", "literature", "evaluate", "analyze", "analyse", "investigate",
      "benchmark", "synthesize", "assumptions", "methodology", "confounders", "empirical"
    ],
    reasoning: [
      "step-by-step", "reason", "reasoning", "plan", "strategy", "multi-step",
      "complicated", "complex", "architect", "migration", "design", "rubric",
      "rigorous", "rigorously", "principles", "fundamental", "counterexample", "formal"
    ],
    writing: [
      "write", "rewrite", "draft", "edit", "summarize", "summarise", "email", "story",
      "essay", "tone", "translate", "proofread", "paragraph", "grammar", "synonyms", "checklist"
    ]
  };

  const PHRASES = {
    highRisk: /\b(financial advice|tax advice|self[- ]harm|security exploit|drug dosage|blood thinner|safety risk|safety hazard|patient safety|safety[- ]critical|life[- ]threatening)\b/i,
    constraints: /\b(must|exactly|unless|while|at least|no more than|in order to|given that|subject to|constraints?|without downtime)\b/i,
    openProblem: /\b(p\s*(?:vs\.?|versus|=)\s*np|ri?h?e+m+a+n+|n+a+v+i+e+r|g+o+d+e+l|y+a+n+g[- ]m+i+l+l+s|black[- ]scholes|first\s+principles?)\b/i,
    multiPart: /\b(and then|also|plus|first|second|finally|step\s*\d)\b/gi,
    codeSyntax: /```|=>|\bfunction\b|\bdef\s+\w+|\bSELECT\b.+\bFROM\b|\bclass\s+\w+|\basync\b/i
  };

  const $ = id => document.getElementById(id);

  let selectedTier = "auto";
  let recommendedTier = "low";
  let apiReady = false;
  let sessionCost = 0;
  let sessionTokens = 0;
  const conversation = [];

  // Pre-indexed anchor vectors for typo-tolerant n-gram + word cosine kNN
  let indexedAnchors = [];

  function damerauLevenshtein(a, b, maxDist) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (a === b) return 0;

    const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
    for (let i = 0; i <= la; i++) dp[i][0] = i;
    for (let j = 0; j <= lb; j++) dp[0][j] = j;

    for (let i = 1; i <= la; i++) {
      let rowMin = maxDist + 1;
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let val = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          val = Math.min(val, dp[i - 2][j - 2] + 1);
        }
        dp[i][j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
    }
    return dp[la][lb];
  }

  function tokenize(text) {
    return (String(text || "").toLowerCase().match(/[\p{L}\p{N}_'-]+/gu) || []);
  }

  function matchLexicon(words, lexicon) {
    const matched = [];
    for (const term of lexicon) {
      let hit = false;
      for (const word of words) {
        if (word === term) {
          hit = true;
          break;
        }
        if (term.length >= 5 && word.length >= 4) {
          const allowed = term.length >= 9 && word[0] === term[0] ? 2 : 1;
          if (damerauLevenshtein(word, term, allowed) <= allowed) {
            hit = true;
            break;
          }
        }
      }
      if (hit) matched.push(term);
    }
    return matched;
  }

  function hasFuzzyPair(words, firstTerm, secondTerm) {
    const hasFirst = words.some(w => w === firstTerm || (w.length >= 4 && damerauLevenshtein(w, firstTerm, 1) <= 1));
    const hasSecond = words.some(w => w === secondTerm || (w.length >= 5 && damerauLevenshtein(w, secondTerm, 2) <= 2));
    return hasFirst && hasSecond;
  }

  function buildFeatureVector(text) {
    const map = new Map();
    const words = tokenize(text);

    for (const w of words) {
      if (w.length < 2) continue;
      const wKey = "w:" + w;
      map.set(wKey, (map.get(wKey) || 0) + 1.5);

      if (w.length >= 4) {
        const padded = "^" + w + "$";
        for (let i = 0; i <= padded.length - 3; i++) {
          const gram = "g:" + padded.slice(i, i + 3);
          map.set(gram, (map.get(gram) || 0) + 0.65);
        }
      }
    }

    let normSq = 0;
    for (const v of map.values()) normSq += v * v;
    const norm = Math.sqrt(normSq) || 1;
    return { map, norm };
  }

  function sparseCosine(a, b) {
    if (!a || !b || a.map.size === 0 || b.map.size === 0) return 0;
    const [small, large] = a.map.size <= b.map.size ? [a, b] : [b, a];
    let dot = 0;
    for (const [key, val] of small.map.entries()) {
      const other = large.map.get(key);
      if (other !== undefined) dot += val * other;
    }
    return dot / (a.norm * b.norm);
  }

  function indexAnchors(list) {
    if (!Array.isArray(list) || !list.length) return;
    indexedAnchors = list
      .filter(item => item && typeof item.text === "string" && item.text.trim())
      .map(item => ({
        tier: item.tier || "good",
        complexity: Number(item.complexity) || 50,
        category: item.category || "General question",
        text: item.text,
        vec: buildFeatureVector(item.text)
      }));
  }

  function scoreWithAnchors(prompt) {
    if (!indexedAnchors.length) return null;
    const qVec = buildFeatureVector(prompt);
    const ranked = indexedAnchors
      .map(anchor => ({ anchor, sim: sparseCosine(qVec, anchor.vec) }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 5);

    const top = ranked[0];
    if (!top || top.sim < 0.14) return null;

    let wComplexity = 0;
    let wTotal = 0;
    const tierWeights = { low: 0, good: 0, best: 0 };

    ranked.forEach(({ anchor, sim }) => {
      if (sim < 0.10) return;
      const w = sim * sim;
      wComplexity += w * anchor.complexity;
      wTotal += w;
      tierWeights[anchor.tier] = (tierWeights[anchor.tier] || 0) + w;
    });

    if (!wTotal) return null;

    const predictedComplexity = wComplexity / wTotal;
    const bestTier = Object.entries(tierWeights).sort((a, b) => b[1] - a[1])[0][0];

    return {
      predictedComplexity,
      topSimilarity: top.sim,
      topAnchor: top.anchor,
      suggestedTier: bestTier
    };
  }

  function analysePrompt(raw) {
    const prompt = String(raw || "").trim();
    if (!prompt) return null;

    const words = tokenize(prompt);
    const multiPartCount = (prompt.match(PHRASES.multiPart) || []).length;
    const hasCodeSyntax = PHRASES.codeSyntax.test(prompt);

    const hits = {
      highRisk: matchLexicon(words, LEXICONS.highRisk),
      frontierScience: matchLexicon(words, LEXICONS.frontierScience),
      math: matchLexicon(words, LEXICONS.math),
      coding: matchLexicon(words, LEXICONS.coding),
      research: matchLexicon(words, LEXICONS.research),
      reasoning: matchLexicon(words, LEXICONS.reasoning),
      writing: matchLexicon(words, LEXICONS.writing)
    };

    const isHighRisk = hits.highRisk.length > 0 || PHRASES.highRisk.test(prompt);
    const hasFirstPrinciples =
      hasFuzzyPair(words, "first", "principles") ||
      hasFuzzyPair(words, "first", "principle") ||
      hasFuzzyPair(words, "from", "scratch");
    const isOpenProblem = PHRASES.openProblem.test(prompt) || hits.frontierScience.length >= 2 ||
      (hits.frontierScience.length >= 1 && (hits.math.length >= 1 || hasFirstPrinciples || hits.reasoning.length >= 1));
    const isFrontier = isOpenProblem || hits.frontierScience.length >= 1;
    const isCoding = hits.coding.length > 0 || hasCodeSyntax;
    const isMath = hits.math.length > 0;
    const isResearch = hits.research.length > 0;
    const isReasoning = hits.reasoning.length > 0 || hasFirstPrinciples;
    const isWriting = hits.writing.length > 0;
    const hasConstraints = PHRASES.constraints.test(prompt);

    const signals = [];
    let heuristicScore = 14;

    if (isHighRisk) {
      heuristicScore += 38;
      signals.push("High-impact topic");
    }
    if (isOpenProblem) {
      heuristicScore += 56;
      signals.push("Open problem / frontier derivation");
    } else if (isFrontier) {
      heuristicScore += 38;
      signals.push("Advanced science or theory");
    }
    if (hasFirstPrinciples) {
      heuristicScore += 18;
      signals.push("First-principles reasoning");
    }
    if (isCoding) {
      heuristicScore += 24 + Math.min(14, (hits.coding.length - 1) * 5);
      signals.push("Code or systems");
    }
    if (isMath) {
      heuristicScore += 22 + Math.min(12, (hits.math.length - 1) * 4);
      signals.push("Mathematical reasoning");
    }
    if (isResearch) {
      heuristicScore += 17;
      signals.push("Evidence & comparison");
    }
    if (isReasoning && !hasFirstPrinciples) {
      heuristicScore += 15;
      signals.push("Multi-step reasoning");
    }
    if (hasConstraints) {
      heuristicScore += 10;
      signals.push("Explicit constraints");
    }
    if (words.length > 28) {
      heuristicScore += 8;
      signals.push("Longer context");
    }
    if (words.length > 70) {
      heuristicScore += 8;
      signals.push("Detailed prompt");
    }
    if (multiPartCount > 1) {
      heuristicScore += 8;
      signals.push("Multi-part request");
    }

    // Blend with character 3-gram + word k-NN anchor similarity
    const anchorMatch = scoreWithAnchors(prompt);
    let score = heuristicScore;

    if (anchorMatch) {
      const confidence = Math.min(0.62, Math.max(0.22, anchorMatch.topSimilarity * 1.15));
      const blended = heuristicScore * (1 - confidence) + anchorMatch.predictedComplexity * confidence;
      // Preserve strong frontier/high-risk signals if heuristic already detected deep complexity
      score = (isOpenProblem || isHighRisk)
        ? Math.max(heuristicScore, blended)
        : Math.round(blended);

      if (anchorMatch.topSimilarity >= 0.22) {
        const tierName = anchorMatch.suggestedTier === "best" ? "Best" : anchorMatch.suggestedTier === "good" ? "Good" : "Low";
        signals.push(`Nearest anchor: ${tierName} (${Math.round(anchorMatch.topSimilarity * 100)}%)`);
      }
    }

    let type = "General question";
    let explanation = "Direct request with few visible reasoning dependencies.";

    if (isHighRisk) {
      type = "High-impact decision";
      explanation = "Touches a high-stakes domain; routes to the strongest tier and recommends verifying with a qualified source.";
    } else if (isFrontier) {
      type = "Frontier math & science";
      explanation = "Involves deep theoretical proofs, open problems, or first-principles mathematical derivation.";
    } else if (isCoding) {
      type = "Software & systems";
      explanation = "Contains engineering, debugging, or systems-design cues.";
    } else if (isMath) {
      type = "Math & analysis";
      explanation = "Includes quantitative calculation, proof, or formal analysis cues.";
    } else if (isResearch) {
      type = "Research & comparison";
      explanation = "Asks to weigh evidence, trade-offs, or underlying assumptions.";
    } else if (isReasoning) {
      type = "Reasoning & planning";
      explanation = "Suggests multi-step deduction or structured planning.";
    } else if (isWriting) {
      type = "Writing & language";
      explanation = "Focused on drafting, rewriting, or summarization.";
    } else if (anchorMatch && anchorMatch.topSimilarity >= 0.30) {
      type = anchorMatch.topAnchor.category;
      explanation = `Matched ${anchorMatch.topAnchor.category.toLowerCase()} routing anchors via typo-tolerant similarity.`;
    }

    score = Math.max(8, Math.min(100, Math.round(score)));
    const estInputTokens = Math.max(12, Math.round(prompt.length / 3.8) + 48);

    return {
      prompt,
      words: words.length,
      score,
      level: score < 34 ? "Light" : score < 65 ? "Layered" : "Deep",
      signals: signals.length ? signals.slice(0, 5) : ["Direct request"],
      type,
      explanation,
      highRisk: isHighRisk,
      frontier: isOpenProblem,
      anchorMatch,
      estInputTokens
    };
  }

  function chooseTier(analysis, accuracy) {
    if (!analysis) return "low";
    if (analysis.highRisk || analysis.frontier) return "best";
    if (accuracy >= 99) return "best";

    const pressure = Math.max(-10, Math.min(20, (accuracy - 85) * 0.75));
    const adjusted = analysis.score + pressure;

    if (adjusted >= 65) return "best";
    if (adjusted >= 34 || accuracy >= 93) return "good";
    return "low";
  }

  function estimateRequestCost(tierKey, inputTokens, outputTokens) {
    const tier = TIERS[tierKey] || TIERS.low;
    return (inputTokens * tier.input + outputTokens * tier.output) / 1_000_000;
  }

  function money(value) {
    if (!Number.isFinite(value) || value <= 0) return "$0.0000";
    if (value < 0.00001) return "<$0.00001";
    return "$" + value.toFixed(value < 0.01 ? 5 : 4);
  }

  function formatRate(value) {
    if (value >= 1) return "$" + Number(value).toFixed(0);
    if (value >= 0.1) return "$" + Number(value).toFixed(2);
    return "$" + Number(value).toFixed(3);
  }

  function setStatus(label, state) {
    const status = $("connection-label");
    const dot = document.querySelector(".status-dot");
    if (status) status.textContent = label;
    if (dot) dot.dataset.state = state || "ready";
  }

  function syncTierCardsFromConfig() {
    (["low", "good", "best"]).forEach(key => {
      const cfg = TIERS[key];
      const modelEl = document.querySelector(`[data-tier-model="${key}"]`);
      const rateEl = document.querySelector(`[data-tier-rate="${key}"]`);
      if (modelEl) modelEl.textContent = cfg.model;
      if (rateEl) rateEl.textContent = `${formatRate(cfg.input)} in / ${formatRate(cfg.output)} out per 1M tokens`;
    });
  }

  function updateRouteDiagram(activeTier, analysis) {
    document.querySelectorAll("[data-visual-tier]").forEach(node => {
      const isMatch = node.dataset.visualTier === activeTier;
      node.classList.toggle("is-active", isMatch);
      node.setAttribute("aria-pressed", String(isMatch && selectedTier === activeTier));
    });

    const estOut = activeTier === "best" ? 450 : activeTier === "good" ? 320 : 220;
    const estIn = analysis ? analysis.estInputTokens : 80;
    const chosenCost = estimateRequestCost(activeTier, estIn, estOut);
    const bestCost = estimateRequestCost("best", estIn, estOut);
    const savingsPct = bestCost > 0 ? Math.max(0, Math.round((1 - chosenCost / bestCost) * 100)) : 0;

    const deltaEl = $("route-cost-delta");
    if (deltaEl) {
      if (!analysis) {
        deltaEl.textContent = "Est. savings vs. Best appear as you type";
      } else if (activeTier === "best") {
        deltaEl.textContent = `Est. ~${money(chosenCost)} · maximum reasoning tier`;
      } else {
        deltaEl.textContent = `Est. ~${money(chosenCost)} · ~${savingsPct}% less than Best`;
      }
    }
  }

  function updateTierSelection() {
    const slider = $("accuracy-slider");
    const promptEl = $("try-prompt");
    if (!slider || !promptEl) return;

    const accuracy = Number(slider.value);
    const analysis = analysePrompt(promptEl.value);
    recommendedTier = chooseTier(analysis, accuracy);
    const activeTier = selectedTier === "auto" ? recommendedTier : selectedTier;

    document.querySelectorAll(".tier-option").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.tier === selectedTier));
    });

    document.querySelectorAll("[data-tier-card]").forEach(card => {
      card.classList.toggle("is-recommended", Boolean(analysis) && card.dataset.tierCard === recommendedTier);
      card.classList.toggle("is-selected", selectedTier === card.dataset.tierCard);
    });

    const recommendation = $("recommended-tier");
    if (recommendation) {
      recommendation.textContent = analysis
        ? `${TIERS[recommendedTier].name} — ${TIERS[recommendedTier].label}`
        : "Type a question to score";
    }

    const why = $("recommendation-reason");
    if (why) {
      if (!analysis) {
        why.textContent = "Signals and tier recommendation update locally in real time.";
      } else if (selectedTier === "auto") {
        why.textContent = `Recommended from ${analysis.type.toLowerCase()} cues and ${accuracy}/100 preference.`;
      } else {
        why.textContent = `Manual override: ${TIERS[selectedTier].name}. Automatic pick: ${TIERS[recommendedTier].name}.`;
      }
    }

    const mark = $("recommendation-mark");
    if (mark) mark.textContent = selectedTier === "auto" ? "Auto" : "Override";

    const submitLabel = $("submit-label");
    if (submitLabel) {
      if (!analysis) {
        submitLabel.textContent = apiReady ? "Route question" : "Preview route";
      } else if (apiReady) {
        submitLabel.textContent = `Route to ${TIERS[activeTier].name}`;
      } else {
        submitLabel.textContent = `Simulate ${TIERS[activeTier].name} route`;
      }
    }

    updateRouteDiagram(activeTier, analysis);
  }

  function updateReadout() {
    const promptEl = $("try-prompt");
    if (!promptEl) return;

    const prompt = promptEl.value;
    const analysis = analysePrompt(prompt);

    const count = $("char-count");
    if (count) count.textContent = String(prompt.length);

    const intentType = $("intent-type");
    const intentReason = $("intent-reason");
    const fill = $("difficulty-fill");
    const level = $("difficulty-label");
    const signals = $("signal-list");

    if (!analysis) {
      if (intentType) intentType.textContent = "Waiting for a prompt";
      if (intentReason) intentReason.textContent = "Inspects task type, complexity cues, and high-impact domains locally.";
      if (fill) fill.style.width = "0%";
      if (level) level.textContent = "—";
      if (signals) {
        signals.replaceChildren();
        const placeholder = document.createElement("span");
        placeholder.className = "signal-placeholder";
        placeholder.textContent = "Detected signals appear here";
        signals.appendChild(placeholder);
      }
    } else {
      if (intentType) intentType.textContent = analysis.type;
      if (intentReason) intentReason.textContent = analysis.explanation;
      if (fill) fill.style.width = analysis.score + "%";
      if (level) level.textContent = `${analysis.level} (${analysis.score})`;

      if (signals) {
        signals.replaceChildren();
        analysis.signals.forEach(signal => {
          const chip = document.createElement("span");
          const isAlert = signal === "High-impact topic" || signal === "Open problem / frontier derivation";
          chip.className = isAlert ? "signal-chip is-alert" : "signal-chip";
          chip.textContent = signal;
          signals.appendChild(chip);
        });
      }
    }

    updateTierSelection();
  }

  function appendFormattedInline(parent, text) {
    const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith("`")) {
        const code = document.createElement("code");
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (token.startsWith("**")) {
        const strong = document.createElement("strong");
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function renderRichText(container, text) {
    container.replaceChildren();
    const parts = String(text || "").split(/(```[\s\S]*?```)/g);

    parts.forEach(part => {
      if (!part) return;
      if (part.startsWith("```") && part.endsWith("```")) {
        const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, "");
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = inner.trimEnd();
        pre.appendChild(code);
        container.appendChild(pre);
      } else {
        const lines = part.split("\n");
        const block = document.createElement("div");
        block.className = "message-prose";
        lines.forEach((line, idx) => {
          appendFormattedInline(block, line);
          if (idx < lines.length - 1) {
            block.appendChild(document.createElement("br"));
          }
        });
        container.appendChild(block);
      }
    });
  }

  function addMessage(role, text, options = {}) {
    const wrapper = document.createElement("div");
    wrapper.className = "message message-" + role + (options.extraClass ? " " + options.extraClass : "");

    const body = document.createElement("div");
    body.className = "message-body";
    if (role === "assistant" && options.rich !== false) {
      renderRichText(body, text);
    } else {
      body.textContent = text;
    }
    wrapper.appendChild(body);

    if (role === "assistant" && options.copyable) {
      const actions = document.createElement("div");
      actions.className = "message-actions";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "copy-btn";
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(body.textContent || text);
          copyBtn.textContent = "Copied";
          setTimeout(() => { copyBtn.textContent = "Copy"; }, 1600);
        } catch (_) {
          copyBtn.textContent = "Unavailable";
        }
      });
      actions.appendChild(copyBtn);
      wrapper.appendChild(actions);
    }

    const thread = $("try-thread");
    if (thread) {
      thread.appendChild(wrapper);
      wrapper.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    return { wrapper, body };
  }

  function buildPayloadMessages(nextPrompt) {
    const combined = [...conversation, { role: "user", content: nextPrompt }];
    let sliced = combined.slice(-12);
    while (sliced.length > 1 && sliced[0].role !== "user") {
      sliced = sliced.slice(1);
    }
    return sliced;
  }

  function readStoredCode() {
    try {
      const input = $("try-access-code");
      if (input) input.value = sessionStorage.getItem(ACCESS_CODE_KEY) || "";
    } catch (_) { /* sessionStorage is optional */ }
  }

  async function loadPrices() {
    try {
      const response = await fetch("data/prices.json", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      (["low", "good", "best"]).forEach(key => {
        if (!data[key]) return;
        if (data[key].id) TIERS[key].model = data[key].id;
        if (data[key].label) TIERS[key].label = data[key].label;
        if (Number.isFinite(Number(data[key].in_per_1m))) TIERS[key].input = Number(data[key].in_per_1m);
        if (Number.isFinite(Number(data[key].out_per_1m))) TIERS[key].output = Number(data[key].out_per_1m);
      });
      syncTierCardsFromConfig();
      updateTierSelection();
    } catch (_) { /* keep defaults */ }
  }

  async function loadAnchors() {
    indexAnchors(FALLBACK_ANCHORS);
    try {
      const response = await fetch("data/routing-anchors.json", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data) && data.length) {
        indexAnchors(data);
        updateReadout();
      }
    } catch (_) { /* keep fallback anchors */ }
  }

  async function checkApi() {
    try {
      const response = await fetch("/api/chat", { cache: "no-store" });
      if (!response.ok) throw new Error("API unavailable");
      const health = await response.json();

      if (health.models) {
        (["low", "good", "best"]).forEach(key => {
          if (typeof health.models[key] === "string" && health.models[key]) {
            TIERS[key].model = health.models[key];
          }
        });
        syncTierCardsFromConfig();
      }

      apiReady = Boolean(health.ready);
      if (apiReady) {
        setStatus("Live models connected", "ready");
        const note = $("access-note");
        if (note) note.textContent = "Server API connected. Your demo access code stays in this browser tab only.";
      } else {
        setStatus("Preview mode", "warning");
        const note = $("access-note");
        if (note) note.textContent = "Server credentials are not set. Submitting runs a local routing preview without calling OpenRouter.";
      }
    } catch (_) {
      apiReady = false;
      setStatus("Preview mode", "warning");
      const note = $("access-note");
      if (note) note.textContent = "Local preview active — deploy on Vercel with OpenRouter keys for live completions.";
    } finally {
      updateTierSelection();
    }
  }

  function runPreviewRoute(text, analysis, tierKey, accuracy) {
    const cfg = TIERS[tierKey];
    const estIn = analysis.estInputTokens;
    const estOut = tierKey === "best" ? 450 : tierKey === "good" ? 320 : 220;
    const estCost = estimateRequestCost(tierKey, estIn, estOut);
    const bestCost = estimateRequestCost("best", estIn, estOut);
    const savingsPct = bestCost > 0 ? Math.max(0, (1 - estCost / bestCost) * 100) : 0;

    $("answer-title").textContent = "Routing preview (offline)";
    $("answer-status").textContent = "Preview";
    $("answer-status").dataset.tone = "warning";
    $("answer-meta").textContent = `${cfg.name} tier · ${cfg.model} · ${analysis.type} · preference ${accuracy}/100`;
    $("answer-zone").hidden = false;

    addMessage("user", text);
    const lines = [
      `**Selected route:** ${cfg.name} (${cfg.model})`,
      `**Detected task:** ${analysis.type} — ${analysis.explanation}`,
      `**Complexity score:** ${analysis.score}/100 (${analysis.level}) · Signals: ${analysis.signals.join(", ")}`
    ];

    if (analysis.anchorMatch && analysis.anchorMatch.topSimilarity >= 0.18) {
      const a = analysis.anchorMatch.topAnchor;
      lines.push(`**Closest calibration anchor:** "${a.text}" (${a.tier.toUpperCase()} tier, ${Math.round(analysis.anchorMatch.topSimilarity * 100)}% match)`);
    }

    lines.push(
      `**Estimated request cost:** ~${money(estCost)} (${estIn} est. input / ${estOut} est. output tokens)${tierKey !== "best" ? ` — saves ~${savingsPct.toFixed(0)}% vs. Best` : ""}.`,
      "",
      "Live model completion is disabled in offline preview. Configure `OPENROUTER_API_KEY` and `WARRANTY_DEMO_TOKEN` on Vercel to receive live answers."
    );

    addMessage("assistant", lines.join("\n"), { copyable: true });
    $("try-usage").textContent = "Offline preview — no external API call was made.";
  }

  function initThemeToggle() {
    const toggle = $("theme-toggle");
    const label = $("theme-toggle-label");
    if (!toggle) return;

    function applyTheme(theme, persist) {
      const next = theme === "dark" ? "dark" : "light";
      document.documentElement.dataset.theme = next;
      const isDark = next === "dark";
      toggle.setAttribute("aria-pressed", String(isDark));
      toggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
      if (label) label.textContent = isDark ? "Light" : "Dark";

      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", isDark ? "#0C1017" : "#F7F8FA");

      if (persist) {
        try { localStorage.setItem("warranty-theme", next); } catch (_) {}
      }
      window.dispatchEvent(new CustomEvent("warranty:theme", { detail: next }));
    }

    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(current, false);

    toggle.addEventListener("click", () => {
      const isDark = document.documentElement.dataset.theme === "dark";
      applyTheme(isDark ? "light" : "dark", true);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initThemeToggle();
    const prompt = $("try-prompt");
    const slider = $("accuracy-slider");
    const access = $("try-access-code");
    const form = $("try-form");
    const submit = $("try-submit");
    const answerZone = $("answer-zone");
    if (!prompt || !slider || !form || !submit) return;

    readStoredCode();
    syncTierCardsFromConfig();
    loadAnchors();
    loadPrices();
    checkApi();
    updateReadout();

    prompt.addEventListener("input", updateReadout);
    prompt.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        form.requestSubmit();
      }
    });

    slider.addEventListener("input", () => {
      const val = $("accuracy-value");
      if (val) val.textContent = slider.value;
      updateTierSelection();
    });

    document.querySelectorAll("[data-example]").forEach(button => {
      button.addEventListener("click", () => {
        prompt.value = button.dataset.example;
        prompt.focus();
        prompt.setSelectionRange(prompt.value.length, prompt.value.length);
        updateReadout();
      });
    });

    document.querySelectorAll(".tier-option").forEach(button => {
      button.addEventListener("click", () => {
        selectedTier = button.dataset.tier;
        updateTierSelection();
      });
    });

    document.querySelectorAll("[data-visual-tier], [data-tier-card]").forEach(el => {
      el.addEventListener("click", () => {
        const tier = el.dataset.visualTier || el.dataset.tierCard;
        if (!tier || !TIERS[tier]) return;
        selectedTier = selectedTier === tier ? "auto" : tier;
        updateTierSelection();
      });
    });

    const clearBtn = $("try-clear");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        conversation.length = 0;
        sessionCost = 0;
        sessionTokens = 0;
        const thread = $("try-thread");
        if (thread) thread.replaceChildren();
        if (answerZone) answerZone.hidden = true;
        if ($("answer-meta")) $("answer-meta").textContent = "";
        if ($("try-usage")) $("try-usage").textContent = "";
      });
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const text = prompt.value.trim();
      if (!text) {
        prompt.focus();
        return;
      }

      const analysis = analysePrompt(text);
      const accuracy = Number(slider.value);
      const tier = selectedTier === "auto" ? chooseTier(analysis, accuracy) : selectedTier;

      if (!apiReady) {
        runPreviewRoute(text, analysis, tier, accuracy);
        return;
      }

      const accessCode = access ? access.value.trim() : "";
      if (!accessCode) {
        $("answer-title").textContent = "Access code required";
        $("answer-status").textContent = "Needs code";
        $("answer-status").dataset.tone = "warning";
        $("answer-meta").textContent = "Enter the shared demo access code to send a live request to OpenRouter.";
        answerZone.hidden = false;
        if (access) access.focus();
        return;
      }

      try {
        sessionStorage.setItem(ACCESS_CODE_KEY, accessCode);
      } catch (_) { /* optional */ }

      const cfg = TIERS[tier];
      $("answer-title").textContent = "Routing request";
      $("answer-status").textContent = "Working";
      $("answer-status").dataset.tone = "working";
      $("answer-meta").textContent = `${cfg.name} tier · ${cfg.model} · ${analysis.type} · preference ${accuracy}/100`;
      answerZone.hidden = false;

      const userMsg = addMessage("user", text);
      const pending = addMessage("assistant", `Connecting to ${cfg.label}…`, { rich: false });

      submit.disabled = true;
      $("submit-label").textContent = "Routing…";
      setStatus("Model working", "working");

      try {
        const messages = buildPayloadMessages(text);
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + accessCode
          },
          body: JSON.stringify({
            prompt: text,
            tier,
            accuracyPreference: accuracy,
            taskType: analysis.type,
            messages
          })
        });

        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          const message = response.status === 503
            ? "Live answers are not configured. Set OPENROUTER_API_KEY and WARRANTY_DEMO_TOKEN on Vercel and redeploy."
            : result.error || "The model request failed.";
          throw new Error(message);
        }

        const answerText = typeof result.answer === "string" ? result.answer : "The model returned no text.";
        renderRichText(pending.body, answerText);

        const actions = document.createElement("div");
        actions.className = "message-actions";
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "copy-btn";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(answerText);
            copyBtn.textContent = "Copied";
            setTimeout(() => { copyBtn.textContent = "Copy"; }, 1600);
          } catch (_) {
            copyBtn.textContent = "Unavailable";
          }
        });
        actions.appendChild(copyBtn);
        pending.wrapper.appendChild(actions);

        conversation.push({ role: "user", content: text }, { role: "assistant", content: answerText });
        if (conversation.length > 12) conversation.splice(0, conversation.length - 12);

        const usage = result.usage || {};
        const inputTokens = Number(usage.prompt_tokens) || 0;
        const outputTokens = Number(usage.completion_tokens) || 0;
        const cost = estimateRequestCost(tier, inputTokens, outputTokens);
        sessionCost += cost;
        sessionTokens += inputTokens + outputTokens;

        $("answer-title").textContent = "Routed response";
        $("answer-status").textContent = "Complete";
        $("answer-status").dataset.tone = "ready";
        $("answer-meta").textContent = `${result.model || cfg.model} · ${cfg.name} tier`;
        $("try-usage").textContent = usage.prompt_tokens == null
          ? "Provider did not return token usage."
          : `${inputTokens} in / ${outputTokens} out tokens · ${money(cost)} est. (${money(sessionCost)} session total)`;

        prompt.value = "";
        updateReadout();
        setStatus("Live models connected", "ready");
      } catch (error) {
        pending.wrapper.classList.add("message-error");
        pending.body.textContent = error.message || "The model request failed.";
        userMsg.wrapper.classList.add("is-muted");
        $("answer-status").textContent = "Failed";
        $("answer-status").dataset.tone = "error";
        setStatus("Request failed", "warning");
      } finally {
        submit.disabled = false;
        updateTierSelection();
      }
    });
  });

  window.LiveRouter = {
    analysePrompt,
    chooseTier,
    indexAnchors
  };
})();
