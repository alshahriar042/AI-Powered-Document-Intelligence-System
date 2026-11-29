import { Injectable } from '@nestjs/common';
import { config } from '../config';

export interface LlmResult {
  json: unknown;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export type EmbedTask = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export const EMBED_DIMENSIONS = 768;
const EMBED_BATCH = 100; // API limit per batchEmbedContents call
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

class TransientError extends Error {}

/** Thin Gemini REST client. The only place that knows the provider; swap this class to change LLM. */
@Injectable()
export class GeminiClient {
  private nextSlot = 0;

  async generateJson(system: string, user: string, schema: object): Promise<LlmResult> {
    return this.withRetry(true, async (model) => {
      const data = await this.post(`${model}:generateContent`, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: schema },
      }, model);
      const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error('Gemini returned invalid JSON');
      }
      return {
        json,
        model,
        inputTokens: data?.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
      };
    });
  }

  /** Embeddings in batches of 100; vectors are unit length (cosine-ready). */
  async embed(texts: string[], task: EmbedTask): Promise<number[][]> {
    const model = config.gemini.embedModel;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const data = await this.withRetry(false, () =>
        this.post(`${model}:batchEmbedContents`, {
          requests: batch.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
            taskType: task,
            outputDimensionality: EMBED_DIMENSIONS,
          })),
        }, model),
      );
      for (const e of data.embeddings as { values: number[] }[]) out.push(unit(e.values));
    }
    return out;
  }

  /**
   * Retries transient failures (429, 5xx, timeout) per call with backoff, so one busy moment does not
   * restart a whole 1000-page document. Chat calls alternate to the fallback model on later attempts.
   */
  private async withRetry<T>(useFallback: boolean, fn: (model: string) => Promise<T>): Promise<T> {
    if (!config.gemini.key) throw new Error('GEMINI_API_KEY is not set');
    const attempts = 6;
    for (let i = 0; ; i++) {
      const fallback = useFallback && i >= 2 && i % 2 === 0 && config.gemini.fallbackModel;
      await this.throttle();
      try {
        return await fn(fallback ? config.gemini.fallbackModel : config.gemini.model);
      } catch (e) {
        if (!(e instanceof TransientError) || i === attempts - 1) throw e;
        await new Promise((r) => setTimeout(r, Math.min(2000 * 2 ** i, 30_000) + Math.random() * 1000));
      }
    }
  }

  /** Spaces calls to stay under the key's requests-per-minute limit (shared by all jobs in this process). */
  private async throttle() {
    const gap = 60_000 / config.gemini.rpm;
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async post(path: string, body: object, model: string): Promise<any> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': config.gemini.key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      throw new TransientError(`Gemini request failed: ${(e as Error).message}`);
    }
    if (res.status === 429 || res.status >= 500) throw new TransientError(`Gemini ${res.status} (${model})`);
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  }
}

function unit(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
