import { readFile, writeFile } from 'node:fs/promises';
import { parseIntent } from '../src/intent.js';
import { understandQuery } from '../src/search/query-understanding.js';

type Corpus = { queries: Array<Record<string, unknown> & { query: string }> };
type Prediction = ReturnType<typeof understandQuery>;
const root = new URL('./fixtures/', import.meta.url);
const normalize = (value: string) => value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const readCorpus = async (file: string): Promise<Corpus> => JSON.parse(await readFile(new URL(file, root), 'utf8')) as Corpus;

function scoreSet(rows: Array<{ expected: string[]; actual: string[] }>) {
  let tp = 0; let fp = 0; let fn = 0; let exact = 0;
  for (const { expected, actual } of rows) {
    const e = new Set(expected); const a = new Set(actual);
    tp += [...e].filter((value) => a.has(value)).length;
    fp += [...a].filter((value) => !e.has(value)).length;
    fn += [...e].filter((value) => !a.has(value)).length;
    if (equal([...e].sort(), [...a].sort())) exact += 1;
  }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  return { TP: tp, FP: fp, FN: fn, precision, recall, F1: precision + recall ? 2 * precision * recall / (precision + recall) : 0, exactSet: `${exact}/${rows.length}` };
}

function scoreMentions(rows: Array<{ query: string; expected: string[]; allowed?: string[]; actual: string[] }>) {
  let tp = 0; let fp = 0; let fn = 0;
  const missed: Array<{ query: string; expected: string }> = [];
  const unexpected: Array<{ query: string; actual: string }> = [];
  for (const row of rows) {
    const expectedMatched = new Set<number>();
    const actualMatched = new Set<number>();
    const accepted = row.expected.map((value) => [value, ...(row.allowed ?? [])]);
    for (let i = 0; i < row.expected.length; i += 1) {
      const matchIndex = row.actual.findIndex((actual, j) => !actualMatched.has(j)
        && accepted[i]!.some((value) => normalize(actual).includes(normalize(value)) || normalize(value).includes(normalize(actual))));
      if (matchIndex >= 0) {
        tp += 1; expectedMatched.add(i); actualMatched.add(matchIndex);
      }
    }
    for (let i = 0; i < row.expected.length; i += 1) {
      if (!expectedMatched.has(i)) { fn += 1; missed.push({ query: row['query'] ?? '', expected: row.expected[i]! }); }
    }
    for (let j = 0; j < row.actual.length; j += 1) {
      if (actualMatched.has(j)) continue;
      fp += 1;
      unexpected.push({ query: row.query, actual: row.actual[j]! });
    }
  }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  return { metrics: { TP: tp, FP: fp, FN: fn, precision, recall, F1: precision + recall ? 2 * precision * recall / (precision + recall) : 0 }, missed, unexpected };
}

async function evaluate(version: 'v1' | 'v2') {
  const filename = version === 'v1' ? 'query-understanding-v1.json' : 'query-understanding-v2-holdout.json';
  const corpus = await readCorpus(filename);
  const outcomes = corpus.queries.map((entry) => {
    const intent = parseIntent(entry.query);
    const result = understandQuery(intent.query, intent.query, intent.searchQuery, null);
    return { entry, intent, result };
  });
  const typeRows = outcomes.map(({ entry, result }) => ({ expected: (entry.expectedProductTypes as string[] | undefined) ?? [], actual: [...new Set(result.productTypes.map((x) => x.value))] }));
  const brandRows = outcomes.filter(({ entry }) => Array.isArray(entry.expectedBrands)).map(({ entry, result }) => ({ expected: entry.expectedBrands as string[], actual: [...new Set(result.brands.map((x) => x.value))] }));
  const modelRows = outcomes.map(({ entry, result }) => ({
    query: entry.query,
    expected: (entry.modelContains as string[] | undefined) ?? (entry.expectedModels as string[] | undefined) ?? [],
    allowed: entry.allowedModelContains as string[] | undefined,
    actual: result.models.map((x) => x.sourceText),
  }));
  const intentRows = outcomes.filter(({ entry }) => typeof entry.expectedIntent === 'string');
  const intentErrors = intentRows.filter(({ entry, result }) => entry.expectedIntent !== result.intent.value).map(({ entry, result }) => ({ query: entry.query, expected: entry.expectedIntent, actual: result.intent.value }));
  const confusion: Record<string, number> = {};
  for (const { entry, result } of intentRows) {
    const key = `${String(entry.expectedIntent)} → ${result.intent.value}`;
    confusion[key] = (confusion[key] ?? 0) + 1;
  }
  const summary: Record<string, unknown> = {
    version, queries: outcomes.length,
    productTypes: scoreSet(typeRows),
    brands: scoreSet(brandRows),
    models: scoreMentions(modelRows),
    intent: { correct: intentRows.length - intentErrors.length, total: intentRows.length, accuracy: intentRows.length ? (intentRows.length - intentErrors.length) / intentRows.length : null, confusion, errors: intentErrors },
  };
  if (version === 'v1') {
    const multiTP = outcomes.filter(({ entry, result }) => Boolean(entry.expectedMultiProduct) && result.multiProduct.detected).length;
    const multiFP = outcomes.filter(({ entry, result }) => !entry.expectedMultiProduct && result.multiProduct.detected).length;
    const multiFN = outcomes.filter(({ entry, result }) => Boolean(entry.expectedMultiProduct) && !result.multiProduct.detected).length;
    const unknownRows = outcomes.filter(({ entry }) => Array.isArray(entry.expectedUnknownIncludes));
    const unknownExpected = unknownRows.flatMap(({ entry }) => entry.expectedUnknownIncludes as string[]);
    const unknownCovered = unknownRows.flatMap(({ entry, result }) => (entry.expectedUnknownIncludes as string[]).filter((fragment) => result.unrecognizedFragments.some((part) => normalize(part).includes(normalize(fragment)))).map((fragment) => fragment));
    summary.multiProduct = { TP: multiTP, FP: multiFP, FN: multiFN };
    summary.unknownFragmentCoverage = { covered: unknownCovered.length, expected: unknownExpected.length, annotatedQueries: unknownRows.length };
    const budgetRows = outcomes.filter(({ entry }) => Object.hasOwn(entry, 'expectedBudgetRub'));
    const budgetCorrect = budgetRows.filter(({ entry, intent }) => (entry.expectedBudgetRub ?? null) === intent.maxPriceRub).length;
    const attributeRows = outcomes.filter(({ entry }) => Array.isArray(entry.expectedAttributes));
    let attrTP = 0; let attrFP = 0; let attrFN = 0;
    for (const { entry, result } of attributeRows) {
      const expected = entry.expectedAttributes as Array<[string, number | string]>;
      const allowed = (entry.allowedAttributeValues ?? {}) as Record<string, Array<number | string>>;
      const matches = (a: [string, number | string], b: [string, number | string]) => a[0] === b[0] && [a[1], ...(allowed[a[0]] ?? [])].includes(b[1]);
      const actual = result.attributes.map((x) => [x.name, x.value] as [string, number | string]);
      const unmatched = [...actual];
      for (const exp of expected) {
        const idx = unmatched.findIndex((act) => matches(exp, act));
        if (idx >= 0) { attrTP += 1; unmatched.splice(idx, 1); } else attrFN += 1;
      }
      attrFP += unmatched.length;
    }
    summary.budget = { correct: budgetCorrect, total: budgetRows.length, accuracy: budgetRows.length ? budgetCorrect / budgetRows.length : null };
    const p = attrTP + attrFP ? attrTP / (attrTP + attrFP) : 1;
    const r = attrTP + attrFN ? attrTP / (attrTP + attrFN) : 1;
    summary.attributes = { TP: attrTP, FP: attrFP, FN: attrFN, precision: p, recall: r, F1: p + r ? 2 * p * r / (p + r) : 0, annotatedQueries: attributeRows.length };
  }
  return { summary, outcomes };
}

const v1 = await evaluate('v1');
const v2 = await evaluate('v2');
const payload = { v1: v1.summary, v2: v2.summary };
const outputPath = process.argv[2];
const text = `${JSON.stringify(payload, null, 2)}\n`;
if (outputPath) await writeFile(outputPath, text);
console.log(text);
