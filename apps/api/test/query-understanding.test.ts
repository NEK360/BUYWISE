import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseIntent } from '../src/intent.js';
import { understandQuery } from '../src/search/query-understanding.js';

interface CorpusEntry {
  query: string;
  expectedProductTypes: string[];
  allowedProductTypeSets?: string[][];
  expectedBrands?: string[];
  modelContains?: string[];
  expectedBudgetRub?: number | null;
  allowedBudgetRub?: number[];
  expectedAttributes?: Array<[string, number | string]>;
  allowedAttributeValues?: Record<string, Array<number | string>>;
  allowedModelContains?: string[];
  expectedIntent?: string;
  expectedMultiProduct?: boolean;
  expectedUnknownIncludes?: string[];
}

const corpus = JSON.parse(await readFile(new URL('./fixtures/query-understanding-v1.json', import.meta.url), 'utf8')) as { queries: CorpusEntry[] };

test('Stage 12.2 offline query-understanding corpus: field quality and safety invariants', () => {
  assert.ok(corpus.queries.length >= 120, `expected >=120 queries, got ${corpus.queries.length}`);
  const metrics: Record<string, { correct: number; total: number; falsePositives: number; falseNegatives: number }> = {};
  const byCategory = new Map<string, { total: number; errors: number }>();
  let intentClassErrors = 0;
  const outcomes = corpus.queries.map((entry) => {
    const intent = parseIntent(entry.query);
    const result = understandQuery(intent.query, intent.query, intent.searchQuery, null);
    const record = (field: string, matches: boolean, falsePositive = false, falseNegative = false) => {
      const current = metrics[field] ??= { correct: 0, total: 0, falsePositives: 0, falseNegatives: 0 };
      current.total += 1;
      if (matches) current.correct += 1;
      if (falsePositive) current.falsePositives += 1;
      if (falseNegative) current.falseNegatives += 1;
    };
    const expectedTypes = [...entry.expectedProductTypes].sort();
    const actualTypes = [...new Set(result.productTypes.map((item) => item.value))].sort();
    const acceptedTypeSets = [expectedTypes, ...(entry.allowedProductTypeSets ?? []).map((types) => [...types].sort())];
    const typeMatches = acceptedTypeSets.some((accepted) => JSON.stringify(accepted) === JSON.stringify(actualTypes));
    record('productTypes', typeMatches, actualTypes.some((type) => !expectedTypes.includes(type)), expectedTypes.some((type) => !actualTypes.includes(type)));
    for (const category of new Set([...expectedTypes, ...actualTypes])) {
      const current = byCategory.get(category) ?? { total: 0, errors: 0 };
      current.total += 1;
      if (!typeMatches) current.errors += 1;
      byCategory.set(category, current);
    }

    const expectedBrands = [...(entry.expectedBrands ?? [])].sort();
    const actualBrands = [...new Set(result.brands.map((item) => item.value))].sort();
    record('brands', JSON.stringify(expectedBrands) === JSON.stringify(actualBrands), actualBrands.some((brand) => !expectedBrands.includes(brand)), expectedBrands.some((brand) => !actualBrands.includes(brand)));

    const expectedModels = entry.modelContains ?? [];
    const allowedModels = [...expectedModels, ...(entry.allowedModelContains ?? [])];
    const modelSuccess = expectedModels.every((model) => result.models.some((item) => item.sourceText.toLocaleLowerCase('ru-RU').includes(model.toLocaleLowerCase('ru-RU')))
      || (entry.allowedModelContains ?? []).some((allowed) => result.models.some((item) => item.sourceText.toLocaleLowerCase('ru-RU').includes(allowed.toLocaleLowerCase('ru-RU')))));
    const modelFalsePositive = result.models.some((item) => !allowedModels.some((model) => item.sourceText.toLocaleLowerCase('ru-RU').includes(model.toLocaleLowerCase('ru-RU')) || model.toLocaleLowerCase('ru-RU').includes(item.sourceText.toLocaleLowerCase('ru-RU'))));
    record('models', modelSuccess && !modelFalsePositive, modelFalsePositive, !modelSuccess);

    const budgetExpected = entry.expectedBudgetRub ?? null;
    const budgetActual = intent.maxPriceRub;
    const allowedBudgets = entry.allowedBudgetRub ?? [budgetExpected];
    const budgetMatch = allowedBudgets.includes(budgetActual);
    record('budget', budgetMatch, budgetExpected === null && budgetActual !== null, budgetExpected !== null && !budgetMatch);

    const expectedAttributes = entry.expectedAttributes ?? [];
    const actualAttributes = result.attributes.map((item) => [item.name, item.value] as [string, number | string]);
    const attrAllowed = (name: string, value: number | string) => expectedAttributes.some(([expectedName, expectedValue]) => expectedName === name && expectedValue === value)
      || (entry.allowedAttributeValues?.[name] ?? []).includes(value);
    const attributesMatch = expectedAttributes.every(([name, value]) => actualAttributes.some(([actualName, actualValue]) => actualName === name && [value, ...(entry.allowedAttributeValues?.[name] ?? [])].includes(actualValue)));
    const attributeFalsePositive = actualAttributes.some(([name, value]) => !attrAllowed(name, value));
    const attributeFalseNegative = expectedAttributes.some(([name, value]) => !actualAttributes.some(([actualName, actualValue]) => actualName === name && [value, ...(entry.allowedAttributeValues?.[name] ?? [])].includes(actualValue)));
    record('attributes', attributesMatch && !attributeFalsePositive, attributeFalsePositive, attributeFalseNegative);

    if (entry.expectedIntent) {
      const intentMatches = result.intent.value === entry.expectedIntent;
      record('intent', intentMatches);
      if (!intentMatches) intentClassErrors += 1;
    }
    const expectedMulti = entry.expectedMultiProduct ?? false;
    record('multiProduct', result.multiProduct.detected === expectedMulti, result.multiProduct.detected && !expectedMulti, !result.multiProduct.detected && expectedMulti);
    const unknownHits = (entry.expectedUnknownIncludes ?? []).every((fragment) => result.unrecognizedFragments.some((unknown) => unknown.toLocaleLowerCase('ru-RU').includes(fragment.toLocaleLowerCase('ru-RU'))));
    if ((entry.expectedUnknownIncludes ?? []).length > 0) record('unknownFragmentCoverage', unknownHits, false, !unknownHits);

    assert.equal(result.multiProduct.supportedByComparePrices, false, 'multi-item intent must not imply upstream basket support');
    assert.equal(result.normalizedQuery.length > 0, true);
    assert.equal(result.retrievalQuery.length > 0, true);
    for (const correction of result.corrections) {
      if (!correction.appliedToSearch) assert.ok(result.retrievalQuery.includes(correction.from), 'uncertain typo must remain in retrieval text');
      if (correction.appliedToSearch) assert.equal(correction.confidence, 'high', 'only high-confidence corrections may affect retrieval');
    }
    if (entry.query === 'Найди что-нибудь хорошее до 10 тысяч') {
      assert.equal(result.category, null, 'insufficient evidence must not acquire a category');
      assert.equal(result.intent.value, 'unknown');
    }
    if (entry.query.includes('гелекси')) {
      assert.equal(result.retrievalQuery.includes('Galaxy'), true, 'known typo can be corrected only with explicit Samsung context');
    }
    return { query: intent.searchQuery, result, expectedTypes, typeMatches };
  });

  const summary = Object.fromEntries(Object.entries(metrics).map(([field, values]) => [field, {
    [field === 'unknownFragmentCoverage' ? 'coverage' : 'accuracy']: Number((values.correct / values.total).toFixed(4)), ...values,
  }]));
  console.log(`Stage 12.2 offline corpus (${corpus.queries.length} queries) metrics: ${JSON.stringify(summary)}`);
  console.log(`Stage 12.2 category errors: ${JSON.stringify(Object.fromEntries([...byCategory].map(([category, values]) => [category, { ...values, errorRate: Number((values.errors / values.total).toFixed(4)) }])))}`);
  console.log(`Stage 12.2 multiclass intent errors: ${intentClassErrors}`);
  const destructive = outcomes.filter(({ query, result }) => query !== result.retrievalQuery && !result.corrections.some((correction) => correction.appliedToSearch)).length;
  console.log(`Stage 12.2 destructive retrieval rewrites without a declared high-confidence correction: ${destructive}`);

  assert.ok(metrics.productTypes!.correct / metrics.productTypes!.total >= 0.72, 'product-type exact-set accuracy below floor');
  assert.ok(metrics.brands!.correct / metrics.brands!.total >= 0.78, 'brand exact-set accuracy below floor');
  assert.ok(metrics.budget!.correct / metrics.budget!.total >= 0.80, 'budget exact accuracy below floor');
  assert.equal(destructive, 0, 'query transformations must be explained by explicit high-confidence correction records');
});
