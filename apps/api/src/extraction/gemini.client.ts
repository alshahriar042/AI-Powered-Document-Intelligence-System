import { Injectable } from '@nestjs/common';
import { config } from '../config';

export interface LlmResult {
  json: unknown;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

class TransientError extends Error {}

/** Thin Gemini REST client. The only place that knows the provider; swap this class to change LLM. */
@Injectable()
export class GeminiClient {
  /**
   * Retries transient failures (429, 5xx, timeout) per call with backoff, so one busy moment does not
   * restart a whole 1000-page document. The last attempts switch to the fallback model.
   */
  private nextSlot = 0;

  /** Spaces calls to stay under the key's requests-per-minute limit (shared by all jobs in this worker). */
  private async throttle() {
    const gap = 60_000 / config.gemini.rpm;
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  async generateJson(system: string, user: string, schema: object): Promise<LlmResult> {
    if (!config.gemini.key) throw new Error('GEMINI_API_KEY is not set');
    const attempts = 6;
    let last: Error = new Error('no attempt');
    for (let i = 0; i < attempts; i++) {
      // alternate to the fallback model on later attempts, in case only one model is overloaded
      const model = i >= 2 && i % 2 === 0 && config.gemini.fallbackModel ? config.gemini.fallbackModel : config.gemini.model;
      await this.throttle();
      try {
        return await this.once(model, system, user, schema);
      } catch (e) {
        last = e as Error;
        if (!(e instanceof TransientError) || i === attempts - 1) throw e;
        await new Promise((r) => setTimeout(r, Math.min(2000 * 2 ** i, 30_000) + Math.random() * 1000));
      }
    }
    throw last;
  }

  private async once(model: string, system: string, user: string, schema: object): Promise<LlmResult> {
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.gemini.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: schema },
      }),
      signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      throw new TransientError(`Gemini request failed: ${(e as Error).message}`);
    }
    if (res.status === 429 || res.status >= 500) throw new TransientError(`Gemini ${res.status} (${model})`);
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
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
  }
}
