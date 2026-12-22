import { SearchPipelineError } from './types.js';
import { resolveMarketplaceUrl } from './link.js';
import type { JsonObject } from '../offers.js';

export interface CompareSourcesInventory {
  installed: string[];
  searchable: string[];
  notInstalled: string[];
  deselected: string[];
  categories: Record<string, string[]>;
  presets: Record<string, string[]>;
  sourceTimeoutS: number | null;
  serverVersion: string | null;
}

const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 100) : [];
const stringMap = (value: unknown): Record<string, string[]> => {
  const input = object(value);
  return Object.fromEntries(Object.entries(input ?? {}).slice(0, 100).map(([key, items]) => [key.slice(0, 80), strings(items)]));
};

/** Only conveys upstream installation/capability data; it is not a live-health check. */
export function normalizeCompareSources(value: unknown): CompareSourcesInventory {
  const input = object(value);
  if (!input || !Array.isArray(input.installed) || !Array.isArray(input.searchable)) {
    throw new SearchPipelineError(502, 'invalid_mcp_response', 'Сервис источников вернул ответ неподдерживаемого формата.');
  }
  const timeout = input.source_timeout_s;
  return {
    installed: strings(input.installed),
    searchable: strings(input.searchable),
    notInstalled: strings(input.not_installed),
    deselected: strings(input.deselected),
    categories: stringMap(input.categories),
    presets: stringMap(input.presets),
    sourceTimeoutS: typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0 ? timeout : null,
    serverVersion: typeof input.server_version === 'string' ? input.server_version.slice(0, 80) : null,
  };
}

const PRIVATE_OR_UNTRUSTED_KEYS = new Set([
  'untrustedtext', 'handoffid', 'session', 'sessionid', 'cookie', 'cookies', 'setcookie', 'authorization',
  'accesstoken', 'refreshtoken', 'token', 'auth', 'authtoken',
  'apikey', 'apisecret', 'password', 'secret', 'csrftoken',
]);

interface JsonBudget {
  nodes: number;
  textCodeUnits: number;
  truncated: boolean;
}

const MAX_RESPONSE_NODES = 2_000;
const MAX_RESPONSE_TEXT_CODE_UNITS = 32 * 1024;

function boundedJson(value: unknown, budget: JsonBudget, depth = 0): unknown {
  if (budget.nodes >= MAX_RESPONSE_NODES) {
    budget.truncated = true;
    return null;
  }
  budget.nodes += 1;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    const remaining = MAX_RESPONSE_TEXT_CODE_UNITS - budget.textCodeUnits;
    const text = value.slice(0, Math.min(4000, Math.max(0, remaining)));
    budget.textCodeUnits += text.length;
    if (text.length !== value.length) budget.truncated = true;
    return text;
  }
  if (Array.isArray(value)) {
    if (depth >= 8) {
      if (value.length) budget.truncated = true;
      return [];
    }
    const output: unknown[] = [];
    for (const item of value.slice(0, 100)) {
      if (budget.nodes >= MAX_RESPONSE_NODES || budget.textCodeUnits >= MAX_RESPONSE_TEXT_CODE_UNITS) {
        budget.truncated = true;
        break;
      }
      output.push(boundedJson(item, budget, depth + 1));
    }
    if (output.length < value.length) budget.truncated = true;
    return output;
  }
  const input = object(value);
  if (!input || depth >= 8) {
    if (depth >= 8) budget.truncated = true;
    return null;
  }
  const output: JsonObject = {};
  let entriesSeen = 0;
  for (const key in input) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    if (entriesSeen >= 100) {
      budget.truncated = true;
      break;
    }
    entriesSeen += 1;
    if (PRIVATE_OR_UNTRUSTED_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''))) continue;
    if (budget.nodes >= MAX_RESPONSE_NODES || budget.textCodeUnits >= MAX_RESPONSE_TEXT_CODE_UNITS) {
      budget.truncated = true;
      break;
    }
    const safeKey = key.slice(0, Math.min(100, MAX_RESPONSE_TEXT_CODE_UNITS - budget.textCodeUnits));
    budget.textCodeUnits += safeKey.length;
    if (safeKey.length !== key.length) budget.truncated = true;
    output[safeKey] = boundedJson(input[key], budget, depth + 1);
  }
  return output;
}

/** Keep a bounded verification result/card while removing session secrets and upstream free-form evidence. */
export function normalizeOfferVerification(value: unknown): JsonObject {
  const input = object(value);
  if (!input) throw new SearchPipelineError(502, 'invalid_mcp_response', 'Сервис проверки вернул ответ неподдерживаемого формата.');
  const budget: JsonBudget = { nodes: 0, textCodeUnits: 0, truncated: false };
  const result = boundedJson(input, budget) as JsonObject;
  if (budget.truncated) result.responseTruncated = true;
  return result;
}

export interface VerifyOfferInput {
  source: string;
  productIdOrUrl: string;
  expectedPriceRub?: number;
  expectedVariantId?: string;
  expectedIdentity?: {
    brand?: string;
    model?: string;
    mpn?: string;
    gtin?: string;
    variant_attributes?: Record<string, string>;
    native_product_id?: string;
    source?: string;
  };
}

const identityString = (value: unknown, maxLength: number): string | undefined =>
  typeof value === 'string' && value.trim() && value.length <= maxLength ? value.trim() : undefined;

export function parseVerifyOfferInput(value: unknown, installed: string[]): VerifyOfferInput {
  const body = object(value);
  if (!body) throw new SearchPipelineError(400, 'invalid_verify_request', 'Некорректный запрос проверки предложения.');
  const source = typeof body.source === 'string' ? body.source.trim() : '';
  if (!source || !installed.includes(source)) {
    throw new SearchPipelineError(422, 'source_not_installed', 'Этот источник не установлен в текущем профиле сравнения.');
  }
  const productIdOrUrl = typeof body.productIdOrUrl === 'string' ? body.productIdOrUrl.trim() : '';
  if (!productIdOrUrl || productIdOrUrl.length > 400 || /[\u0000-\u001f\u007f]/.test(productIdOrUrl)) {
    throw new SearchPipelineError(400, 'invalid_product_identifier', 'Укажите короткий ID товара или проверенную HTTPS-ссылку из предложения.');
  }
  if (/^https?:/i.test(productIdOrUrl)) {
    const resolved = resolveMarketplaceUrl(productIdOrUrl);
    if (!resolved || resolved.source !== source) {
      throw new SearchPipelineError(422, 'unsupported_marketplace_url', 'Ссылка не прошла проверку домена источника.');
    }
  } else if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(productIdOrUrl)) {
    throw new SearchPipelineError(400, 'invalid_product_identifier', 'ID товара содержит неподдерживаемые символы.');
  }

  const result: VerifyOfferInput = { source, productIdOrUrl };
  const expectedPrice = body.expectedPriceRub;
  if (expectedPrice !== undefined && expectedPrice !== null) {
    if (typeof expectedPrice !== 'number' || !Number.isFinite(expectedPrice) || expectedPrice <= 0) {
      throw new SearchPipelineError(400, 'invalid_expected_price', 'Ожидаемая цена должна быть положительной суммой в рублях.');
    }
    result.expectedPriceRub = expectedPrice;
  }
  const expectedVariant = identityString(body.expectedVariantId, 100);
  if (body.expectedVariantId !== undefined && body.expectedVariantId !== null && !expectedVariant) {
    throw new SearchPipelineError(400, 'invalid_expected_variant', 'ID варианта товара имеет неверный формат.');
  }
  if (expectedVariant) result.expectedVariantId = expectedVariant;

  const rawIdentity = object(body.expectedIdentity);
  if (rawIdentity) {
    const identity: NonNullable<VerifyOfferInput['expectedIdentity']> = {};
    for (const [field, maxLength] of [['brand', 120], ['model', 120], ['mpn', 100], ['gtin', 14], ['native_product_id', 160], ['source', 80]] as const) {
      const parsed = identityString(rawIdentity[field], maxLength);
      if (parsed) identity[field] = parsed;
    }
    const variants = object(rawIdentity.variant_attributes ?? rawIdentity.variantAttributes);
    if (variants) {
      const safeVariants = Object.fromEntries(Object.entries(variants).slice(0, 12).flatMap(([key, val]) => {
        const text = identityString(val, 100);
        return /^[a-z0-9_-]{1,40}$/i.test(key) && text ? [[key, text]] : [];
      }));
      if (Object.keys(safeVariants).length) identity.variant_attributes = safeVariants;
    }
    if (Object.keys(identity).length) result.expectedIdentity = identity;
  }
  return result;
}
