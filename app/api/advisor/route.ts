import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { prisma } from "@/lib/db";
import {
  advisorReplySchema,
  advisorRequestSchema,
  catalogue,
  type AdvisorHistoryItem,
  type AdvisorRecommendation,
} from "@/lib/advisor";

export const dynamic = "force-dynamic";

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBuckets.size > 1000) {
    for (const [key, value] of rateBuckets.entries()) {
      if (now >= value.resetAt) rateBuckets.delete(key);
    }
  }

  const current = rateBuckets.get(ip);
  if (!current || now >= current.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (current.count >= RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const limit = checkRateLimit(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  let parsedReq: ReturnType<typeof advisorRequestSchema.parse>;
  try {
    parsedReq = advisorRequestSchema.parse(rawBody);
  } catch (e) {
    if (e instanceof ZodError) {
      return NextResponse.json(
        { error: e.issues[0]?.message || "Please enter a valid message." },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  const groqModel = process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile";
  if (!apiKey) {
    return NextResponse.json(
      { error: "AI Advisor is not configured yet. Please try again later." },
      { status: 503 }
    );
  }

  try {
    const items = await catalogue();
    if (items.length === 0) {
      return NextResponse.json({
        reply: "The OneAtlas model catalogue is currently empty, so I cannot recommend a model yet.",
        recommendations: [],
      });
    }

    const systemPrompt = [
      "You are the OneAtlas AI Advisor.",
      "Recommend AI models ONLY from the OneAtlas catalogue JSON provided below, using exact `slug` values.",
      "Use ONLY facts present in the catalogue (lab, category, modalities, capabilities, contextWindow, inputPrice, outputPrice, benchmarks, isSample). Never invent prices, context windows, capabilities, or benchmark scores.",
      "If any field (such as pricing, contextWindow, or benchmarks) is null or empty, explicitly state that data is missing.",
      "If any recommended model has `isSample: true`, mention that its figures are demonstration values and not verified.",
      "If the user's request is vague or missing key constraints (such as task type, modality, or budget), ask one short clarifying question.",
      "Keep your reply short and conversational (2 to 4 sentences) because it may be read aloud.",
      'Respond strictly as a JSON object with this exact shape: {"reply": string, "recommendations": [{"slug": string, "reason": string, "tradeoff"?: string}]}. Include at most 3 recommendations.',
      "",
      "CATALOGUE:",
      JSON.stringify(items),
    ].join("\n");

    const groqMessages = [
      { role: "system" as const, content: systemPrompt },
      ...parsedReq.history.slice(-10).map((h: AdvisorHistoryItem) => ({
        role: h.role,
        content: h.content,
      })),
      { role: "user" as const, content: parsedReq.message },
    ];

    const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: groqMessages,
      }),
    });

    if (!groqRes.ok) {
      console.error("Groq API error:", groqRes.status);
      return NextResponse.json(
        { error: "The AI Advisor service is temporarily unavailable. Please try again shortly." },
        { status: 502 }
      );
    }

    const groqJson = (await groqRes.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = groqJson.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json(
        { error: "The AI Advisor returned an empty response. Please try again." },
        { status: 502 }
      );
    }

    let parsedAiJson: unknown;
    try {
      parsedAiJson = JSON.parse(content);
    } catch {
      return NextResponse.json(
        { error: "The AI Advisor returned an unreadable response. Please try again." },
        { status: 502 }
      );
    }

    const aiReply = advisorReplySchema.safeParse(parsedAiJson);
    if (!aiReply.success) {
      return NextResponse.json(
        { error: "The AI Advisor response format was invalid. Please try again." },
        { status: 502 }
      );
    }

    const uniqueSlugs = Array.from(
      new Set(aiReply.data.recommendations.map((r: AdvisorRecommendation) => r.slug))
    );

    const dbModels = uniqueSlugs.length
      ? await prisma.aIModel.findMany({
          where: { slug: { in: uniqueSlugs } },
          include: {
            company: { select: { name: true } },
            capabilities: { select: { name: true } },
          },
        })
      : [];

    const modelBySlug = new Map(dbModels.map((m) => [m.slug, m]));
    const seen = new Set<string>();
    const verifiedRecommendations = aiReply.data.recommendations
      .filter((rec: AdvisorRecommendation) => {
        if (!modelBySlug.has(rec.slug) || seen.has(rec.slug)) return false;
        seen.add(rec.slug);
        return true;
      })
      .map((rec: AdvisorRecommendation) => {
        const m = modelBySlug.get(rec.slug)!;
        return {
          slug: rec.slug,
          reason: rec.reason,
          tradeoff: rec.tradeoff,
          model: {
            slug: m.slug,
            name: m.name,
            description: m.description,
            category: m.category,
            contextWindow: m.contextWindow,
            inputPrice: m.inputPrice,
            outputPrice: m.outputPrice,
            isSample: m.isSample,
            company: { name: m.company.name },
            capabilities: m.capabilities.map((c: { name: string }) => ({ name: c.name })),
          },
        };
      });

    return NextResponse.json({
      reply: aiReply.data.reply,
      recommendations: verifiedRecommendations,
    });
  } catch (e) {
    console.error("Advisor route error:", e);
    return NextResponse.json(
      { error: "Something went wrong while consulting the AI Advisor. Please try again." },
      { status: 500 }
    );
  }
}
