import { z } from "zod";
import { prisma } from "./db";

export const historyItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(2000),
});

export const advisorRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(2, "Please enter at least 2 characters.")
    .max(1000, "Message must be 1000 characters or fewer."),
  history: z.array(historyItemSchema).max(10).default([]),
});

export const advisorRecommendationSchema = z.object({
  slug: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  tradeoff: z.string().trim().optional(),
});

export const advisorReplySchema = z.object({
  reply: z.string().trim().min(1),
  recommendations: z.array(advisorRecommendationSchema).max(3).default([]),
});

export type AdvisorHistoryItem = z.infer<typeof historyItemSchema>;
export type AdvisorRequest = z.infer<typeof advisorRequestSchema>;
export type AdvisorRecommendation = z.infer<typeof advisorRecommendationSchema>;
export type AdvisorReply = z.infer<typeof advisorReplySchema>;

export type CatalogueBenchmark = {
  name: string;
  score: number;
  unit: string;
  source: string;
};

export type CatalogueItem = {
  slug: string;
  name: string;
  lab: string;
  category: string;
  modalities: string[];
  capabilities: string[];
  contextWindow: number | null;
  inputPrice: number | null;
  outputPrice: number | null;
  benchmarks: CatalogueBenchmark[];
  isSample: boolean;
};

export async function catalogue(): Promise<CatalogueItem[]> {
  const models = await prisma.aIModel.findMany({
    take: 80,
    orderBy: [{ featured: "desc" }, { releaseDate: "desc" }, { name: "asc" }],
    include: {
      company: { select: { name: true } },
      capabilities: { select: { name: true } },
      results: {
        include: {
          benchmark: { select: { name: true, unit: true } },
        },
      },
    },
  });

  return models.map((m) => ({
    slug: m.slug,
    name: m.name,
    lab: m.company.name,
    category: m.category,
    modalities: m.modalities,
    capabilities: m.capabilities.map((c: { name: string }) => c.name),
    contextWindow: m.contextWindow,
    inputPrice: m.inputPrice,
    outputPrice: m.outputPrice,
    benchmarks: m.results.map(
      (r: { score: number; source: string; benchmark: { name: string; unit: string } }) => ({
        name: r.benchmark.name,
        score: r.score,
        unit: r.benchmark.unit,
        source: r.source,
      })
    ),
    isSample: m.isSample,
  }));
}
