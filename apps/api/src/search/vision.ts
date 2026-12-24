import type { RecognizedProduct } from './types.js';

/**
 * Photo identification via an external vision model.
 *
 * Design constraints (Stage 3):
 * - The provider is an OpenAI-compatible chat-completions endpoint configured
 *   purely by environment (`VISION_API_KEY`, `VISION_API_BASE_URL`,
 *   `VISION_MODEL`). Any compatible gateway works; nothing is hardcoded.
 * - No key configured => no provider => photo search fails fast with
 *   `vision_not_configured`. We never fabricate a product guess locally.
 * - The image is processed in memory only: never written to disk, never
 *   logged, never retained after the request. Client must downscale before
 *   upload; server still enforces a hard byte cap + magic-byte sniffing.
 * - The model must answer with strict JSON. Anything else is treated as a
 *   provider failure, not parsed leniently into a guess.
 */
export class VisionNotConfiguredError extends Error {
  constructor() {
    super('Vision provider is not configured');
    this.name = 'VisionNotConfiguredError';
  }
}

export class VisionUnavailableError extends Error {
  constructor(message = 'Vision provider unavailable') {
    super(message);
    this.name = 'VisionUnavailableError';
  }
}

export class VisionValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'VisionValidationError';
    this.code = code;
  }
}

export interface VisionImage {
  base64: string;
  mimeType: string;
}

export interface VisionProvider {
  describe(image: VisionImage, signal?: AbortSignal): Promise<RecognizedProduct>;
}

export const MAX_IMAGE_BYTES = 1_500_000;
export const SUPPORTED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

function sniffMime(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Validate a client-supplied image payload. The declared MIME is never
 * trusted: the real type comes from magic bytes, and they must agree.
 */
export function validateVisionImage(imageBase64: unknown, imageMimeType: unknown): VisionImage {
  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    throw new VisionValidationError('invalid_image', 'Загрузите фото товара (JPEG, PNG или WebP).');
  }
  const declared = typeof imageMimeType === 'string' ? imageMimeType.toLowerCase().trim() : '';
  if (!(SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(declared)) {
    throw new VisionValidationError('invalid_image', 'Поддерживаются только изображения JPEG, PNG или WebP.');
  }
  const cleaned = imageBase64.replace(/\s/g, '');
  if (!BASE64_RE.test(cleaned)) {
    throw new VisionValidationError('invalid_image', 'Некорректные данные изображения.');
  }
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES + 3) {
    throw new VisionValidationError('image_too_large', 'Фото слишком большое. Сделайте снимок ближе или уменьшите размер и попробуйте ещё раз.');
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(cleaned, 'base64');
  } catch {
    throw new VisionValidationError('invalid_image', 'Некорректные данные изображения.');
  }
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    throw new VisionValidationError('image_too_large', 'Фото слишком большое. Сделайте снимок ближе или уменьшите размер и попробуйте ещё раз.');
  }
  const sniffed = sniffMime(bytes);
  if (sniffed !== declared) {
    throw new VisionValidationError('invalid_image', 'Не удалось прочитать изображение. Загрузите JPEG, PNG или WebP.');
  }
  return { base64: cleaned, mimeType: declared };
}

const VISION_PROMPT = [
  'You are a product identification assistant for a price-comparison service.',
  'Look at the photo and identify the MAIN product shown.',
  'Answer with a single JSON object and nothing else, with exactly these keys:',
  '{"title": string, "brand": string|null, "model": string|null, "category": string|null, "visibleText": string|null, "confidence": "high"|"medium"|"low"}',
  '- title: short product name as a shopper would search for it (Russian is welcome when the product is sold in Russia).',
  '- brand/model: only when clearly visible or unmistakable; otherwise null. Never guess.',
  '- category: broad category in Russian (for example "смартфон", "кроссовки").',
  '- visibleText: any readable text, labels or numbers on the product/packaging, or null.',
  '- confidence: "high" only when the exact product is clearly identifiable; "low" when it is a generic guess.',
].join('\n');

interface VisionConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

type FetchFn = typeof fetch;

const asNullableString = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
};

export function parseVisionResponse(payload: unknown): RecognizedProduct {
  const record = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  const choices = Array.isArray(record?.choices) ? (record.choices as Array<Record<string, unknown>>) : [];
  const content = choices[0]?.message && typeof choices[0].message === 'object'
    ? (choices[0].message as Record<string, unknown>).content
    : null;
  if (typeof content !== 'string' || !content.trim()) {
    throw new VisionUnavailableError('Vision provider returned no content');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new VisionUnavailableError('Vision provider returned non-JSON output');
  }
  const obj = parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const title = asNullableString(obj?.title, 200);
  if (!title) throw new VisionUnavailableError('Vision provider returned no product title');
  const confidenceRaw = obj?.confidence;
  const confidence = confidenceRaw === 'high' || confidenceRaw === 'medium' ? confidenceRaw : 'low';
  return {
    title,
    brand: asNullableString(obj?.brand, 80),
    model: asNullableString(obj?.model, 120),
    category: asNullableString(obj?.category, 80),
    visibleText: asNullableString(obj?.visibleText, 300),
    confidence,
  };
}

export class OpenAiCompatibleVisionProvider implements VisionProvider {
  constructor(
    private readonly config: VisionConfig,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  async describe(image: VisionImage, signal?: AbortSignal): Promise<RecognizedProduct> {
    const timeoutSignal = AbortSignal.timeout(this.config.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response: Response;
    try {
      response = await this.fetchFn(`${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        signal: combined,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          model: this.config.model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: VISION_PROMPT },
                {
                  type: 'image_url',
                  image_url: { url: `data:${image.mimeType};base64,${image.base64}`, detail: 'low' },
                },
              ],
            },
          ],
          response_format: { type: 'json_object' },
          max_tokens: 300,
          temperature: 0,
        }),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new VisionUnavailableError('Vision provider request failed');
    }
    if (!response.ok) {
      // Never forward provider bodies upstream errors may contain account data.
      throw new VisionUnavailableError(`Vision provider responded with HTTP ${response.status}`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new VisionUnavailableError('Vision provider returned invalid JSON');
    }
    return parseVisionResponse(payload);
  }
}

/**
 * Build the provider from environment. Returns null when no key is set —
 * callers must fail fast with `vision_not_configured` instead of guessing.
 */
export function createVisionProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch,
): VisionProvider | null {
  const apiKey = env.VISION_API_KEY?.trim();
  if (!apiKey) return null;
  const timeoutMs = Number(env.VISION_TIMEOUT_MS ?? 30_000);
  return new OpenAiCompatibleVisionProvider(
    {
      apiKey,
      baseUrl: env.VISION_API_BASE_URL?.trim() || 'https://api.openai.com/v1',
      model: env.VISION_MODEL?.trim() || 'gpt-4o-mini',
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30_000,
    },
    fetchFn,
  );
}
