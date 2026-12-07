import OpenAI from "openai";
import { ReviewOutputSchema, SYSTEM_PROMPT, type ReviewOutput } from "./reviewPrompt.js";

export interface LlmProviderConfig {
  geminiApiKey?: string;
  geminiModel?: string;
  groqApiKey?: string;
  openrouterApiKey?: string;
}

interface ProviderTarget {
  name: string;
  apiKey: string;
  baseURL: string;
  model: string;
}

function buildProviderChain(config: LlmProviderConfig): ProviderTarget[] {
  const chain: ProviderTarget[] = [];

  if (config.geminiApiKey) {
    chain.push({
      name: "gemini",
      apiKey: config.geminiApiKey,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      model: config.geminiModel || "gemini-3.5-flash-lite",
    });
  }

  if (config.groqApiKey) {
    chain.push({
      name: "groq",
      apiKey: config.groqApiKey,
      baseURL: "https://api.groq.com/openai/v1",
      model: "llama-3.3-70b-versatile",
    });
  }

  if (config.openrouterApiKey) {
    chain.push({
      name: "openrouter",
      apiKey: config.openrouterApiKey,
      baseURL: "https://openrouter.ai/api/v1",
      model: "meta-llama/llama-3.3-70b-instruct:free",
    });
  }

  if (chain.length === 0) {
    throw new Error("No LLM API key configured. Set GEMINI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY).");
  }

  return chain;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  return trimmed;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateStructuredReview(
  userPrompt: string,
  config: LlmProviderConfig
): Promise<{ review: ReviewOutput; providerUsed: string; modelUsed: string }> {
  const chain = buildProviderChain(config);
  const errors: string[] = [];

  for (const target of chain) {
    const client = new OpenAI({
      apiKey: target.apiKey,
      baseURL: target.baseURL,
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const completion = await client.chat.completions.create({
          model: target.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        });

        const content = completion.choices[0]?.message?.content;
        if (!content) {
          throw new Error("Empty response from LLM");
        }

        const parsed = JSON.parse(extractJsonObject(content));
        const validated = ReviewOutputSchema.parse(parsed);
        return {
          review: validated,
          providerUsed: target.name,
          modelUsed: target.model,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${target.name} (attempt ${attempt + 1}): ${msg}`);
        if (attempt === 0 && msg.includes("429")) {
          await sleep(2500);
          continue;
        }
        break;
      }
    }
  }

  throw new Error(`All configured LLM providers failed:\n${errors.join("\n")}`);
}
