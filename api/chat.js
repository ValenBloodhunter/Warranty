"use strict";

const crypto = require("node:crypto");

const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const UPSTREAM_TIMEOUT_MS = 45000;

const DEFAULT_MODELS = Object.freeze({
  low: "openai/gpt-oss-20b",
  good: "openai/gpt-6-luna",
  best: "openai/gpt-6-astra"
});

const ALLOWED_TASK_TYPES = new Set([
  "General question",
  "Frontier math & science",
  "Software & systems",
  "Math & analysis",
  "Research & comparison",
  "Reasoning & planning",
  "Writing & language",
  "High-impact decision"
]);

function reply(res, status, payload) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(status).json(payload);
}

function activeModels() {
  return {
    low: process.env.WARRANTY_LOW_MODEL || DEFAULT_MODELS.low,
    good: process.env.WARRANTY_GOOD_MODEL || DEFAULT_MODELS.good,
    best: process.env.WARRANTY_BEST_MODEL || DEFAULT_MODELS.best
  };
}

function tokenMatches(candidate, expected) {
  if (typeof candidate !== "string" || !expected) return false;

  const candidateBytes = Buffer.from(candidate);
  const expectedBytes = Buffer.from(expected);

  return (
    candidateBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(candidateBytes, expectedBytes)
  );
}

function parseBody(rawBody) {
  if (rawBody && typeof rawBody === "object") return rawBody;
  if (typeof rawBody === "string") {
    try {
      return JSON.parse(rawBody);
    } catch (_) {
      return null;
    }
  }
  return {};
}

function extractAnswerText(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}

module.exports = async function chat(req, res) {
  if (req.method === "GET") {
    const models = activeModels();
    return reply(res, 200, {
      ready: Boolean(process.env.WARRANTY_DEMO_TOKEN && process.env.OPENROUTER_API_KEY),
      tiers: Object.keys(DEFAULT_MODELS),
      models
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return reply(res, 405, { error: "Method not allowed. Use GET or POST." });
  }

  const demoToken = process.env.WARRANTY_DEMO_TOKEN;
  if (!demoToken) {
    return reply(res, 503, {
      error: "Live routing is not configured. Set the server environment variables."
    });
  }

  const authorization = req.headers.authorization || "";
  const suppliedToken = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";

  if (!tokenMatches(suppliedToken, demoToken)) {
    return reply(res, 401, { error: "The access code is missing or incorrect." });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return reply(res, 503, {
      error: "The model provider is not configured on the server."
    });
  }

  const body = parseBody(req.body);
  if (!body) {
    return reply(res, 400, { error: "Request body must be valid JSON." });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const tier = body.tier;
  const accuracyPreference = Number(body.accuracyPreference);
  const requestedTaskType = body.taskType;
  const taskType = ALLOWED_TASK_TYPES.has(requestedTaskType)
    ? requestedTaskType
    : "General question";

  if (!prompt || prompt.length > 6000) {
    return reply(res, 400, {
      error: "Enter a prompt between 1 and 6,000 characters."
    });
  }

  if (!Object.hasOwn(DEFAULT_MODELS, tier)) {
    return reply(res, 400, { error: "Tier must be low, good, or best." });
  }

  if (!Number.isInteger(accuracyPreference) || accuracyPreference < 50 || accuracyPreference > 100) {
    return reply(res, 400, { error: "Accuracy preference must be an integer between 50 and 100." });
  }

  const rawMessages = Array.isArray(body.messages)
    ? body.messages
    : [{ role: "user", content: prompt }];

  const messages = rawMessages.map(message => ({
    role: message?.role,
    content: typeof message?.content === "string" ? message.content.trim() : ""
  }));

  const validMessages =
    messages.length >= 1 &&
    messages.length <= 13 &&
    messages[0].role === "user" &&
    messages[messages.length - 1].role === "user" &&
    messages[messages.length - 1].content === prompt &&
    messages.every(
      message =>
        (message.role === "user" || message.role === "assistant") &&
        message.content.length > 0 &&
        message.content.length <= 6000
    ) &&
    messages.reduce((total, message) => total + message.content.length, 0) <= 24000;

  if (!validMessages) {
    return reply(res, 400, { error: "Conversation is too long or contains an invalid message." });
  }

  const models = activeModels();
  const model = models[tier];
  const routedMessages = [
    {
      role: "system",
      content: `You are WARRANTY, a careful assistant. The user's task was classified as "${taskType}" and their accuracy preference is ${accuracyPreference}/100. Give a clear, direct answer appropriate to that request. Do not claim certainty you do not have. For medical, legal, financial, or safety topics, state limits and encourage checking a qualified source.`
    },
    ...messages
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "https://warranty-liart.vercel.app",
        "X-Title": "WARRANTY"
      },
      body: JSON.stringify({
        model,
        messages: routedMessages,
        max_completion_tokens: tier === "best" ? 1400 : 1000
      })
    });

    if (!upstream.ok) {
      console.error("WARRANTY upstream error:", { status: upstream.status, tier, model });
      if (upstream.status === 401 || upstream.status === 403) {
        return reply(res, 502, { error: "The model provider rejected its server credentials." });
      }
      if (upstream.status === 429) {
        return reply(res, 429, { error: "The model provider rate limit was reached. Try again shortly." });
      }
      return reply(res, 502, { error: "The model provider could not complete this request." });
    }

    const result = await upstream.json().catch(() => null);
    const answer = extractAnswerText(result?.choices?.[0]?.message?.content);

    if (!answer) {
      return reply(res, 502, { error: "The model provider returned no text answer." });
    }

    return reply(res, 200, {
      answer,
      model: result.model || model,
      tier,
      usage: result.usage || null
    });
  } catch (error) {
    if (error && error.name === "AbortError") {
      console.error("WARRANTY upstream timeout:", { tier, model });
      return reply(res, 504, { error: "The model provider timed out. Try again or pick a faster tier." });
    }
    console.error("WARRANTY upstream fetch failure:", error?.message || "unknown error");
    return reply(res, 502, { error: "Could not reach the model provider." });
  } finally {
    clearTimeout(timeout);
  }
};
