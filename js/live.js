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

  const $ = id => document.getElementById(id);

  let selectedTier = "auto";
  let recommendedTier = "low";
  let apiReady = false;
  let sessionCost = 0;
  let sessionTokens = 0;
  const conversation = [];

  const patterns = {
    highRisk: /\b(medical|medicine|diagnos(?:e|is|tic)|treatment|dosage|legal|lawsuit|contract|financial advice|invest(?:ment|ing)|tax advice|safety|emergency|suicid|self[- ]harm|security exploit|vulnerability)\b/i,
    coding: /\b(code|coding|program|programming|debug|bug|function|algorithm|sql|api|script|compiler|typescript|javascript|python|rust|java|architecture|refactor|stack trace|regex|database|docker|kubernetes)\b/i,
    math: /\b(math|calculate|equation|proof|probability|statistics|integral|derivative|matrix|regression|optimization|optimi[sz]e|theorem|eigenvalue)\b/i,
    research: /\b(research|sources|cite|citation|evidence|compare|contrast|trade[- ]?offs|literature|evaluate|analy[sz]e|investigate|benchmark)\b/i,
    reasoning: /\b(step[- ]by[- ]step|reason|reasoning|derive|prove|plan|strategy|multi[- ]step|why|root cause|complicated|complex|architect)\b/i,
    writing: /\b(write|rewrite|draft|edit|summari[sz]e|email|story|essay|tone|translate|proofread|copy)\b/i,
    constraints: /\b(must|exactly|unless|while|at least|no more than|in order to|given that|subject to|constraints?|without)\b/i
  };

  function analysePrompt(raw) {
    const prompt = raw.trim();
    if (!prompt) return null;

    const words = prompt.match(/[\p{L}\p{N}_'-]+/gu) || [];
    const multiPartCount = (prompt.match(/\b(and then|also|plus|first|second|finally|step\s*\d)\b/gi) || []).length;
    const hasCodeFence = /```|=>|\bfunction\b|\bdef\s+\w+|\bSELECT\b.+\bFROM\b/i.test(prompt);
    const signals = [];
    let score = 14;

    const hit = {
      highRisk: patterns.highRisk.test(prompt),
      coding: patterns.coding.test(prompt) || hasCodeFence,
      math: patterns.math.test(prompt),
      research: patterns.research.test(prompt),
      reasoning: patterns.reasoning.test(prompt),
      writing: patterns.writing.test(prompt),
      constraints: patterns.constraints.test(prompt)
    };

    if (hit.highRisk) {
      score += 36;
      signals.push("High-impact topic");
    }
    if (hit.coding) {
      score += 24;
      signals.push("Code or systems");
    }
    if (hit.math) {
      score += 22;
      signals.push("Quantitative analysis");
    }
    if (hit.research) {
      score += 17;
      signals.push("Evidence & comparison");
    }
    if (hit.reasoning) {
      score += 15;
      signals.push("Multi-step reasoning");
    }
    if (hit.constraints) {
      score += 10;
      signals.push("Explicit constraints");
    }
    if (words.length > 28) {
      score += 8;
      signals.push("Longer context");
    }
    if (words.length > 70) {
      score += 8;
      signals.push("Detailed prompt");
    }
    if (multiPartCount > 1) {
      score += 8;
      signals.push("Multi-part request");
    }

    let type = "General question";
    let explanation = "Direct request with few visible reasoning dependencies.";

    if (hit.highRisk) {
      type = "High-impact decision";
      explanation = "Touches a high-stakes domain; routes to the strongest tier and recommends verifying with a qualified source.";
    } else if (hit.coding) {
      type = "Software & systems";
      explanation = "Contains engineering, debugging, or code-structure cues.";
    } else if (hit.math) {
      type = "Math & analysis";
      explanation = "Includes quantitative calculation or formal reasoning cues.";
    } else if (hit.research) {
      type = "Research & comparison";
      explanation = "Asks to weigh evidence, trade-offs, or assumptions.";
    } else if (hit.reasoning) {
      type = "Reasoning & planning";
      explanation = "Suggests multi-step deduction or structured planning.";
    } else if (hit.writing) {
      type = "Writing & language";
      explanation = "Focused on drafting, rewriting, or summarization.";
    }

    score = Math.max(8, Math.min(100, score));
    const estInputTokens = Math.max(12, Math.round(prompt.length / 3.8) + 48);

    return {
      prompt,
      words: words.length,
      score,
      level: score < 34 ? "Light" : score < 65 ? "Layered" : "Deep",
      signals: signals.length ? signals.slice(0, 5) : ["Direct request"],
      type,
      explanation,
      highRisk: hit.highRisk,
      estInputTokens
    };
  }

  function chooseTier(analysis, accuracy) {
    if (!analysis) return "low";
    if (analysis.highRisk) return "best";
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
          chip.className = signal === "High-impact topic" ? "signal-chip is-alert" : "signal-chip";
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
    // Keep at most 11 prior messages + 1 new user prompt = 12 total,
    // and ensure the sequence always begins with a user message.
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
    const previewBody = [
      `**Selected route:** ${cfg.name} (${cfg.model})`,
      `**Detected task:** ${analysis.type} — ${analysis.explanation}`,
      `**Complexity score:** ${analysis.score}/100 (${analysis.level}) · Signals: ${analysis.signals.join(", ")}`,
      `**Estimated request cost:** ~${money(estCost)} (${estIn} est. input / ${estOut} est. output tokens)${tierKey !== "best" ? ` — saves ~${savingsPct.toFixed(0)}% vs. Best` : ""}.`,
      "",
      "Live model completion is disabled in offline preview. Configure `OPENROUTER_API_KEY` and `WARRANTY_DEMO_TOKEN` on Vercel to receive live answers."
    ].join("\n");

    addMessage("assistant", previewBody, { copyable: true });
    $("try-usage").textContent = "Offline preview — no external API call was made.";
  }

  document.addEventListener("DOMContentLoaded", () => {
    const prompt = $("try-prompt");
    const slider = $("accuracy-slider");
    const access = $("try-access-code");
    const form = $("try-form");
    const submit = $("try-submit");
    const answerZone = $("answer-zone");
    if (!prompt || !slider || !form || !submit) return;

    readStoredCode();
    syncTierCardsFromConfig();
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
})();
