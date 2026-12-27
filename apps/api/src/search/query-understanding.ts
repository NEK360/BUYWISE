export type IntentConfidence = 'high' | 'medium' | 'low';

export interface IntentValue<T> {
  value: T;
  confidence: IntentConfidence;
  sourceText: string;
}

export type SearchIntentKind =
  | 'exact_product'
  | 'category'
  | 'use_case'
  | 'alternative'
  | 'lowest_price'
  | 'multi_product'
  | 'unknown';

export type IntentAttributeName =
  | 'storage_gb'
  | 'memory_gb'
  | 'capacity_gb'
  | 'storage_mb'
  | 'frequency_mhz'
  | 'screen_inches'
  | 'weight_kg'
  | 'weight_g'
  | 'volume_ml'
  | 'volume_l'
  | 'power_kw'
  | 'power_w'
  | 'clothing_size'
  | 'dimensions'
  | 'tire_size'
  | 'quantity';

export interface IntentAttribute extends IntentValue<number | string> {
  name: IntentAttributeName;
  unit: string | null;
}

export interface QueryCorrection {
  from: string;
  to: string;
  confidence: IntentConfidence;
  appliedToSearch: boolean;
  reason: string;
}

export interface ProductMention {
  productType: string;
  sourceText: string;
  confidence: IntentConfidence;
}

export interface QueryUnderstanding {
  /** Canonical taxonomy label; null when no category is confidently recognized. */
  category: IntentValue<string> | null;
  /** Product-type labels, one per detected product mention. */
  productTypes: IntentValue<string>[];
  /** Exact dictionary brand matches plus conservative typo candidates. */
  brands: IntentValue<string>[];
  /** Product model phrases and model-like identifiers found verbatim. */
  models: IntentValue<string>[];
  /** Explicit dimensions/units only; absent values are not inferred. */
  attributes: IntentAttribute[];
  /** Codes are retained separately and are not auto-corrected. */
  identifiers: IntentValue<string>[];
  intent: IntentValue<SearchIntentKind>;
  /** The query contains multiple independently recognizable product types. */
  multiProduct: { detected: boolean; productTypes: string[]; supportedByComparePrices: false };
  /** Safe display/debug normalization; original user text is stored elsewhere. */
  normalizedQuery: string;
  corrections: QueryCorrection[];
  /** Meaningful input fragments that no rule claimed. Kept verbatim-ish. */
  unrecognizedFragments: string[];
  /** Only corrections marked high-confidence may change the MCP search text. */
  retrievalQuery: string;
}

interface PhraseRule {
  value: string;
  aliases: string[];
}

const BRAND_RULES: PhraseRule[] = [
  { value: 'Apple', aliases: ['apple', 'эпл', 'эппл'] },
  { value: 'Apple', aliases: ['iphone', 'айфон', 'ipad', 'айпад'] },
  { value: 'Samsung', aliases: ['samsung', 'самсунг', 'самсун'] },
  { value: 'Xiaomi', aliases: ['xiaomi', 'сяоми', 'ксиоми', 'ксяоми', 'шаоми', 'redmi', 'poco'] },
  { value: 'OnePlus', aliases: ['oneplus', 'ванплас'] },
  { value: 'Kingston', aliases: ['kingston', 'кингстон'] },
  { value: 'DeLonghi', aliases: ['delonghi', 'де лонги'] },
  { value: 'Philips', aliases: ['philips', 'филипс'] },
  { value: 'Garmin', aliases: ['garmin', 'гармин'] },
  { value: 'Ray-Ban', aliases: ['ray-ban', 'ray ban', 'рей бан'] },
  { value: 'Huawei', aliases: ['huawei', 'хуавей', 'хуавэй'] },
  { value: 'Honor', aliases: ['honor', 'хонор'] },
  { value: 'Google', aliases: ['google', 'гугл', 'pixel', 'пиксель'] },
  { value: 'Sony', aliases: ['sony', 'сони'] },
  { value: 'Lenovo', aliases: ['lenovo', 'леново'] },
  { value: 'ASUS', aliases: ['asus', 'асус'] },
  { value: 'Acer', aliases: ['acer', 'эйсер', 'асер'] },
  { value: 'Dell', aliases: ['dell', 'делл'] },
  { value: 'HP', aliases: ['hewlett packard', 'hp'] },
  { value: 'Bosch', aliases: ['bosch', 'бош'] },
  { value: 'LG', aliases: ['lg', 'элджи'] },
  { value: 'Dyson', aliases: ['dyson', 'дайсон'] },
  { value: 'Apple', aliases: ['airpods', 'эйрподс', 'аирподс'] },
  { value: 'NVIDIA', aliases: ['nvidia', 'нвидиа', 'нвидия'] },
  { value: 'AMD', aliases: ['amd', 'амд'] },
  { value: 'Intel', aliases: ['intel', 'интел'] },
  { value: 'Nike', aliases: ['nike', 'найк'] },
  { value: 'Adidas', aliases: ['adidas', 'адидас'] },
  { value: 'Michelin', aliases: ['michelin', 'мишлен'] },
  { value: 'Makita', aliases: ['makita', 'макита'] },
  { value: 'Canon', aliases: ['canon', 'кэнон', 'кенон'] },
  { value: 'JBL', aliases: ['jbl'] },
  { value: 'TP-Link', aliases: ['tp-link', 'tplink', 'тплинк'] },
  { value: 'WD', aliases: ['western digital', 'wd'] },
  { value: 'Corsair', aliases: ['corsair', 'корсар'] },
  { value: 'MSI', aliases: ['msi', 'мси'] },
  { value: 'LEGO', aliases: ['lego', 'лего'] },
  { value: 'Lavazza', aliases: ['lavazza', 'лавацца'] },
  { value: 'Solgar', aliases: ['solgar', 'солгар'] },
];

const PRODUCT_RULES: PhraseRule[] = [
  { value: 'smartphone', aliases: ['смартфон', 'смартфоны', 'мобильный телефон', 'мобильник', 'телефон', 'iphone', 'айфон', 'самсунг s', 'galaxy s', 'samsung galaxy s', 'redmi note', 'oneplus'] },
  { value: 'robot_vacuum', aliases: ['робот-пылесос', 'робот пылесос', 'пылесос робот', 'robot vacuum', 'робот пылесосы'] },
  { value: 'vacuum_cleaner', aliases: ['пылесос', 'вертикальный пылесос', 'беспроводной пылесос', 'vacuum cleaner'] },
  { value: 'headphones', aliases: ['наушники', 'гарнитура', 'headphones', 'earbuds', 'airpods', 'wh-1000xm', 'quietcomfort'] },
  { value: 'laptop', aliases: ['ноутбук', 'ноутбуки', 'ноут', 'лэптоп', 'laptop', 'notebook', 'macbook', 'макбук', 'matebook', 'thinkpad', 'ideapad'] },
  { value: 'graphics_card', aliases: ['видеокарта', 'видеокарты', 'graphics card'] },
  { value: 'ssd', aliases: ['ssd', 'ссд', 'твердотельный накопитель', 'nvme накопитель', 'nvme ssd', 'накопитель'] },
  { value: 'computer_memory', aliases: ['оперативная память', 'оперативку', 'память для ноутбука', 'память для компьютера'] },
  { value: 'washing_machine', aliases: ['стиральная машина', 'стиралка', 'washing machine'] },
  { value: 'television', aliases: ['телевизор', 'тв', 'tv', 'телик', 'television'] },
  { value: 'jacket', aliases: ['куртка', 'куртку', 'пуховик', 'jacket'] },
  { value: 'tshirt', aliases: ['футболка', 'футболки', 'футболку', 'футболок', 't-shirt', 'tshirt', 'tee'] },
  { value: 'sneakers', aliases: ['кроссовки', 'кроссовок', 'sneakers', 'trainers'] },
  { value: 'shoes', aliases: ['обувь', 'обуви', 'ботинки', 'сапоги', 'shoes', 'boots'] },
  { value: 'sportswear', aliases: ['спортивный костюм', 'спортивный комплект', 'tracksuit'] },
  { value: 'pillow', aliases: ['подушка', 'подушку', 'pillow'] },
  { value: 'office_chair', aliases: ['компьютерное кресло', 'офисное кресло', 'игровое кресло', 'office chair'] },
  { value: 'coffee_machine', aliases: ['кофемашина', 'кофейная машина', 'coffee machine', 'espresso machine'] },
  { value: 'tire', aliases: ['шины', 'шину', 'покрышки', 'автошины', 'зимняя резина', 'летняя резина', 'резина', 'tire', 'tyre'] },
  { value: 'gift', aliases: ['подарок', 'подарка', 'gift'] },
  { value: 'mouse', aliases: ['мышь', 'мышку', 'мышка', 'компьютерная мышь', 'computer mouse', 'mouse'] },
  { value: 'keyboard', aliases: ['клавиатура', 'клавиатуру', 'keyboard'] },
  { value: 'monitor', aliases: ['монитор', 'monitor'] },
  { value: 'tablet', aliases: ['планшет', 'планшетный компьютер', 'tablet', 'ipad', 'galaxy tab'] },
  { value: 'camera', aliases: ['камера', 'фотоаппарат', 'camera'] },
  { value: 'router', aliases: ['роутер', 'маршрутизатор', 'router'] },
  { value: 'power_supply', aliases: ['блок питания', 'power supply'] },
  { value: 'motherboard', aliases: ['материнская плата', 'motherboard'] },
  { value: 'smart_watch', aliases: ['умные часы', 'смарт-часы', 'smartwatch', 'smart watch'] },
  { value: 'fridge', aliases: ['холодильник', 'refrigerator', 'fridge'] },
  { value: 'dishwasher', aliases: ['посудомоечная машина', 'посудомойка', 'dishwasher'] },
  { value: 'microwave', aliases: ['микроволновка', 'микроволновая печь', 'microwave'] },
  { value: 'hair_dryer', aliases: ['фен', 'hair dryer'] },
  { value: 'blender', aliases: ['блендер', 'blender'] },
  { value: 'vacuum_bag', aliases: ['мешок для пылесоса', 'мешки для пылесоса', 'vacuum bag'] },
  { value: 'car_accessory', aliases: ['автомобильный держатель', 'держатель для телефона в машину', 'car charger'] },
  { value: 'cosmetics', aliases: ['косметика', 'крем для лица', 'тушь для ресниц', 'сыворотка для лица', 'cosmetics', 'face cream'] },
  { value: 'perfume', aliases: ['духи', 'парфюм', 'парфюмерная вода', 'perfume', 'eau de parfum'] },
  { value: 'backpack', aliases: ['рюкзак', 'backpack'] },
  { value: 'sunglasses', aliases: ['солнцезащитные очки', 'очки от солнца', 'sunglasses'] },
  { value: 'watch', aliases: ['наручные часы', 'часы', 'wristwatch'] },
  { value: 'drill', aliases: ['дрель', 'шуруповерт', 'шуруповёрт', 'drill'] },
  { value: 'mattress', aliases: ['матрас', 'матрац', 'mattress'] },
  { value: 'lamp', aliases: ['лампа', 'светильник', 'lamp'] },
  { value: 'coffee', aliases: ['кофе', 'coffee'] },
  { value: 'tea', aliases: ['чай', 'tea'] },
  { value: 'vitamins', aliases: ['витамин', 'витамины', 'vitamins'] },
];

const KNOWN_MODEL_FAMILY = [
  'iphone', 'айфон', 'ipad', 'pixel', 'пиксель', 'galaxy', 'redmi(?:\s+note)?', 'poco', 'thinkpad', 'ideapad', 'legion', 'xps',
  'macbook(?:\s+(?:air|pro))?', 'rtx', 'gtx', '(?:radeon\s+)?rx', 'ecam', 'wan', 'f2v', 'sms', 'nn-gd',
  'wh', 'wf', 'hw-q', 'rm', 'b650', 'sn', 'hr', 'gsr', 'rf', 'oled', 'qe', 'a7', 'airpods(?:\s+pro)?',
  'air\s+max', 'ultraboost', '6-inch', 'archer', 'rb', 'pura', 'magic', 'oneplus', 'xperia', 's24', 'v15',
].join('|');

const MODEL_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${KNOWN_MODEL_FAMILY})\\s*[- ]?\\s*(?:[a-zа-я]{0,4}\\d{1,5}[a-zа-я0-9]*(?:[-/][a-zа-я0-9]+)*|\\d{1,5}(?:[-/.]\\d{1,5})?(?:[a-zа-я]{0,3})?)(?:\\s+(?:pro|max|ultra|plus|mini|lite|fe|se|neo|fold|flip|ti|super|xt|detect|absolute|slim|air|5g|4g|gen|series|iv|iii|ii|vi|v|x)){0,3}(?![\\p{L}\\p{N}])`,
  'giu',
);
const MODEL_CODE_RE = /(?<![\p{L}\p{N}])[\p{L}]{1,8}\d{1,5}[\p{L}\p{N}]*(?:[-/][\p{L}\p{N}]+)*(?:\s+(?:pro|max|ultra|plus|mini|lite|fe|se|neo|fold|flip|ti|super|xt|iv|iii|ii|vi|v|x)){0,2}(?![\p{L}\p{N}])/giu;
const IDENTIFIER_RE = /(?<![\p{L}\p{N}])(?:\d{8,14}|[\p{L}]{1,8}[-/][\p{L}\p{N}]{2,18})(?![\p{L}\p{N}])/giu;
const STORAGE_RE = /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(гб|гигабайт(?:а|ов)?|гиг(?:а|ов)?|gb|тб|терабайт(?:а|ов)?|tb|мб|мегабайт(?:а|ов)?|mb)(?![\p{L}\p{N}])/giu;
const TIRE_SIZE_RE = /(?<!\d)(\d{3})\s*(?:\/|\s)\s*(\d{2})\s*[rRрР]\s*(\d{2})(?!\d)/gu;
const DIMENSION_RE = /(?<!\d)(\d{2,4})\s*[x×х]\s*(\d{2,4})(?:\s*(см|мм|cm|mm))?(?!\d)/giu;
const SIZE_RE = /(?<![\p{L}\p{N}])(?:(?:размер|size|eu|us)\s*[-:]?\s*(\d{1,3}(?:[.,]\d)?)|(\d{1,3}(?:[.,]\d)?)[\s-]*(?:размер|size))(?![\p{L}\p{N}])/giu;
const UNIT_PATTERNS: Array<{ re: RegExp; name: IntentAttributeName; unit: string }> = [
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)[ -]?(?:дюйм(?:а|ов)?|inches?|inch|")/giu, name: 'screen_inches', unit: 'in' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:кг|kg)(?![\p{L}\p{N}])/giu, name: 'weight_kg', unit: 'kg' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:г|g)(?![б\p{L}\p{N}])/giu, name: 'weight_g', unit: 'g' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:мл|ml)(?![\p{L}\p{N}])/giu, name: 'volume_ml', unit: 'ml' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:л|литр(?:а|ов)?|l|lit(?:er|re)s?)(?![\p{L}\p{N}])/giu, name: 'volume_l', unit: 'l' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:квт|kw)(?![\p{L}\p{N}])/giu, name: 'power_kw', unit: 'kW' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:ггц|ghz)(?![\p{L}\p{N}])/giu, name: 'frequency_mhz', unit: 'MHz' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:мгц|mhz)(?![\p{L}\p{N}])/giu, name: 'frequency_mhz', unit: 'MHz' },
  { re: /(?<![\p{L}\p{N}])(\d+(?:[.,]\d+)?)\s*(?:вт|w)(?![\p{L}\p{N}])/giu, name: 'power_w', unit: 'W' },
  { re: /(?<![\p{L}\p{N}])(\d+)\s*(?:шт\.?|pcs?)(?![\p{L}\p{N}])/giu, name: 'quantity', unit: 'pcs' },
];

const TYPO_RULES: Array<{ typo: string; canonical: string; whenBrand?: string; confidence: IntentConfidence; reason: string }> = [
  { typo: 'гелекси', canonical: 'Galaxy', whenBrand: 'Samsung', confidence: 'high', reason: 'известная опечатка Galaxy при явно указанном Samsung' },
  { typo: 'гелакси', canonical: 'Galaxy', whenBrand: 'Samsung', confidence: 'high', reason: 'известная опечатка Galaxy при явно указанном Samsung' },
  { typo: 'сонь', canonical: 'Sony', confidence: 'medium', reason: 'неполная транслитерация бренда; сохраняется как гипотеза' },
];

const INTENT_TERMS = new Set([
  'найди', 'найти', 'покажи', 'подбери', 'купить', 'куплю', 'купить', 'нужен', 'нужна', 'нужно', 'ищу', 'цена', 'цены',
  'для', 'и', 'или', 'в', 'на', 'с', 'со', 'до', 'не', 'дороже', 'бюджет', 'бюджетом', 'руб', 'рублей', 'рубля', '₽',
  'самый', 'самая', 'самое', 'самые', 'дешевый', 'дешёвый', 'дешево', 'дешёвый', 'недорогой', 'недорогая', 'недорого',
  'аналог', 'аналоги', 'альтернатива', 'альтернативу', 'похожий', 'похожая', 'точно', 'такой', 'же', 'как', 'оригинальный',
  'новый', 'новая', 'новое', 'новые', 'мужской', 'мужская', 'мужское', 'женский', 'женская', 'женское', 'для',
  'работы', 'работа', 'учебы', 'учёбы', 'учеба', 'игр', 'игровой', 'игровая', 'бега', 'беговые', 'квартиры', 'дома',
  'wireless', 'with', 'for', 'and', 'or', 'new', 'used', 'best', 'cheap', 'cheapest', 'under', 'below', 'price', 'same',
  'под', 'только', 'без', 'восстановленный', 'б', 'у', 'по', 'карте', 'характеристиками', 'гб', 'gb', 'tb', 'тб', 'мб', 'mb',
]);

const normalizeWhitespace = (text: string): string => text.replace(/[\s\u00a0\u2000-\u200a\u202f\u205f\u3000]+/gu, ' ').trim();
const fold = (text: string): string => normalizeWhitespace(text).toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function phrasePattern(phrase: string): RegExp {
  const parts = phrase.split(/([ -])/u).filter(Boolean).map((part) => part === ' ' ? '\\s+' : part === '-' ? '[-–—\\s]+' : escapeRegExp(part));
  return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('')}(?![\\p{L}\\p{N}])`, 'giu');
}

function collectRuleMatches(query: string, rules: PhraseRule[]): Array<IntentValue<string> & { start: number; end: number }> {
  const matches: Array<IntentValue<string> & { start: number; end: number }> = [];
  for (const rule of rules) {
    for (const alias of rule.aliases) {
      const pattern = phrasePattern(alias);
      for (const match of query.matchAll(pattern)) {
        if (match.index === undefined) continue;
        matches.push({ value: rule.value, confidence: 'high', sourceText: match[0], start: match.index, end: match.index + match[0].length });
      }
    }
  }
  matches.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const selected: typeof matches = [];
  for (const candidate of matches) {
    if (selected.some((entry) => entry.value === candidate.value && entry.start < candidate.end && candidate.start < entry.end)) continue;
    if (selected.some((entry) => entry.start < candidate.end && candidate.start < entry.end && entry.end - entry.start >= candidate.end - candidate.start)) continue;
    selected.push(candidate);
  }
  return selected.sort((a, b) => a.start - b.start);
}

function safeCorrections(query: string, knownBrands: string[]): { normalized: string; retrieval: string; corrections: QueryCorrection[] } {
  let normalized = query;
  const corrections: QueryCorrection[] = [];
  for (const rule of TYPO_RULES) {
    if (rule.whenBrand && !knownBrands.includes(rule.whenBrand)) continue;
    const pattern = phrasePattern(rule.typo);
    const match = pattern.exec(normalized);
    pattern.lastIndex = 0;
    if (!match || match.index === undefined) continue;
    const applied = rule.confidence === 'high';
    corrections.push({ from: match[0], to: rule.canonical, confidence: rule.confidence, appliedToSearch: applied, reason: rule.reason });
    if (applied) {
      normalized = normalized.slice(0, match.index) + rule.canonical + normalized.slice(match.index + match[0].length);
    }
  }
  return { normalized, retrieval: normalized, corrections };
}

export function parseNaturalLanguageBudget(query: string): { value: number | null; match: string | null } {
  const prefixed = /(?:до|не\s+дороже|дешевле|максимум|лимит(?:ом)?|бюджет(?:ом)?\s*(?:до|:)?|<=?)\s*(\d+(?:[\s\u00a0\u202f]\d{3})*(?:[.,]\d+)?)\s*(тыс(?:яч)?\.?|к(?![\p{L}\p{N}])|₽|руб(?:лей|ля|ль)?\.?)?(?!\s*(?:гб|гигабайт|gb|тб|терабайт|tb|мб|mb|гц|ггц|mhz|ghz|кг|kg|л|литр|мл|см|мм|дюйм|шт|вт|w)\b)/iu;
  const match = prefixed.exec(query);
  if (match?.index !== undefined && match[1]) {
    const numeric = Number(match[1].replace(/[\s\u00a0\u202f]/gu, '').replace(',', '.'));
    const multiplier = /(?:тыс|к)/iu.test(match[2] ?? '') ? 1000 : 1;
    const value = Number.isFinite(numeric) && numeric > 0 && numeric * multiplier <= 1_000_000_000 ? numeric * multiplier : null;
    if (value !== null) return { value, match: match[0] };
  }
  const standalone = /(?<![\p{L}\p{N}])(\d{1,3}(?:[\s\u00a0\u202f]\d{3})+|\d{2,3})\s*(тыс(?:яч)?\.?|к(?![\p{L}\p{N}])|₽|руб(?:лей|ля|ль)?\.?)(?![\p{L}\p{N}])/iu.exec(query);
  if (standalone) {
    const prefix = query.slice(Math.max(0, (standalone.index ?? 0) - 24), standalone.index ?? 0);
    if (/(?:цена|стоимость|price)\s*$/iu.test(prefix)) return { value: null, match: null };
    const number = Number((standalone[1] ?? '').replace(/[\s\u00a0\u202f]/gu, ''));
    const value = number * (/(?:тыс|к)/iu.test(standalone[2] ?? '') ? 1000 : 1);
    if (Number.isFinite(value) && value > 0 && value <= 1_000_000_000) return { value, match: standalone[0] };
  }
  return { value: null, match: null };
}

function canonicalizeUnits(query: string): string {
  return query
    .replace(/(?<=\d)\s*(гб|гигабайт(?:а|ов)?|gb)\b/giu, ' GB')
    .replace(/(?<=\d)\s*(тб|терабайт(?:а|ов)?|tb)\b/giu, ' TB')
    .replace(/(?<=\d)\s*(мб|мегабайт(?:а|ов)?|mb)\b/giu, ' MB')
    .replace(/(?<=\d)\s*(ггц|ghz)\b/giu, ' GHz')
    .replace(/(?<=\d)\s*(мгц|mhz)\b/giu, ' MHz')
    .replace(/(?<=\d)\s*(мач|mah)\b/giu, ' mAh')
    .replace(/(?<=\d)\s*(кг|kg)\b/giu, ' kg')
    .replace(/(?<=\d)\s*(см|cm)\b/giu, ' cm')
    .replace(/(?<=\d)\s*(мм|mm)\b/giu, ' mm')
    .replace(/(?<=\d)\s*(вт|w)\b/giu, ' W')
    .replace(/(?<=\d)\s*(л|литр(?:а|ов)?|l)\b/giu, ' L');
}

function extractAttributes(query: string, productType: string | null): IntentAttribute[] {
  const attributes: IntentAttribute[] = [];
  const occupied: Array<[number, number]> = [];
  const add = (name: IntentAttributeName, value: number | string, unit: string | null, sourceText: string, start: number, confidence: IntentConfidence = 'high') => {
    if (occupied.some(([a, b]) => a < start + sourceText.length && start < b)) return;
    occupied.push([start, start + sourceText.length]);
    attributes.push({ name, value, unit, sourceText, confidence });
  };
  for (const match of query.matchAll(TIRE_SIZE_RE)) {
    if (match.index === undefined) continue;
    add('tire_size', `${match[1]}/${match[2]} R${match[3]}`, null, match[0], match.index);
  }
  for (const match of query.matchAll(STORAGE_RE)) {
    if (match.index === undefined) continue;
    const amount = Number((match[1] ?? '').replace(',', '.'));
    const unit = (match[2] ?? '').toLocaleLowerCase('ru-RU');
    if (!Number.isFinite(amount)) continue;
    const nearbyContext = query.slice(Math.max(0, match.index - 48), match.index);
    const nearbyAfter = query.slice(match.index + match[0].length, match.index + match[0].length + 18);
    const memoryContext = /(?:озу|ram|оперативн\p{L}*|оперативк\p{L}*|ddr\d?)/iu.test(nearbyContext) || /^(?:\s*)(?:озу|ram|оперативн\p{L}*|оперативк\p{L}*|ddr\d?)/iu.test(nearbyAfter);
    const storageContext = /(?:ssd|nvme|накопител\p{L}*|памят\p{L}*|storage|диск)/iu.test(nearbyContext);
    const isTb = /^(?:тб|терабайт|tb)/iu.test(unit);
    const isMb = /^(?:мб|мегабайт|mb)/iu.test(unit);
    const value = isTb ? amount * 1000 : amount;
    const attributeName: IntentAttributeName = isMb ? 'storage_mb'
      : memoryContext || productType === 'computer_memory' || productType === 'graphics_card' ? 'memory_gb'
        : storageContext || productType === 'smartphone' || productType === 'tablet' || productType === 'ssd' ? 'storage_gb'
          : productType === 'laptop' ? 'memory_gb'
            : 'capacity_gb';
    const attributeUnit = isMb ? 'MB' : 'GB';
    add(attributeName, value, attributeUnit, match[0], match.index, attributeName === 'capacity_gb' ? 'medium' : 'high');
  }
  for (const rule of UNIT_PATTERNS) {
    rule.re.lastIndex = 0;
    for (const match of query.matchAll(rule.re)) {
      if (match.index === undefined) continue;
      const amount = Number((match[1] ?? '').replace(',', '.'));
      if (!Number.isFinite(amount)) continue;
      const value = rule.name === 'frequency_mhz' && /(?:ггц|ghz)$/iu.test(match[0].trim()) ? amount * 1000 : amount;
      add(rule.name, value, rule.unit, match[0], match.index);
    }
  }
  for (const match of query.matchAll(SIZE_RE)) {
    if (match.index === undefined) continue;
    const size = Number((match[1] ?? match[2] ?? '').replace(',', '.'));
    add('clothing_size', size, /\b(?:us)\b/iu.test(match[0]) ? 'US' : 'EU', match[0], match.index);
  }
  for (const match of query.matchAll(DIMENSION_RE)) {
    if (match.index === undefined) continue;
    const value = `${match[1]}x${match[2]}`;
    add('dimensions', value, match[3]?.toLowerCase() ?? null, match[0], match.index);
  }
  return attributes.sort((a, b) => query.indexOf(a.sourceText) - query.indexOf(b.sourceText));
}

function extractModels(query: string): IntentValue<string>[] {
  const results: IntentValue<string>[] = [];
  MODEL_RE.lastIndex = 0;
  for (const match of query.matchAll(MODEL_RE)) {
    if (match.index === undefined) continue;
    const value = normalizeWhitespace(match[0].replace(/\s+/gu, ' ')).trim();
    if (!value || /^\d{2,4}\s*[x×х]\s*\d{2,4}$/iu.test(value)) continue;
    results.push({ value, confidence: 'high', sourceText: match[0] });
  }
  MODEL_CODE_RE.lastIndex = 0;
  for (const match of query.matchAll(MODEL_CODE_RE)) {
    if (match.index === undefined) continue;
    if (results.some((item) => item.sourceText.toLocaleLowerCase('ru-RU').includes(match[0].toLocaleLowerCase('ru-RU')))) continue;
    results.push({ value: match[0], confidence: 'medium', sourceText: match[0] });
  }
  return results.filter((item, index, all) => !all.some((other, otherIndex) => otherIndex !== index && other.sourceText.length > item.sourceText.length && other.sourceText.toLocaleLowerCase('ru-RU').includes(item.sourceText.toLocaleLowerCase('ru-RU'))))
    .sort((a, b) => query.indexOf(a.sourceText) - query.indexOf(b.sourceText));
}

function extractIdentifiers(query: string, models: IntentValue<string>[]): IntentValue<string>[] {
  const values: IntentValue<string>[] = [];
  IDENTIFIER_RE.lastIndex = 0;
  for (const match of query.matchAll(IDENTIFIER_RE)) {
    if (match.index === undefined) continue;
    if (models.some((model) => model.sourceText.toLocaleLowerCase('ru-RU').includes(match[0].toLocaleLowerCase('ru-RU')))) continue;
    values.push({ value: match[0], confidence: 'medium', sourceText: match[0] });
  }
  return values;
}

function findUseCase(query: string): IntentValue<string> | null {
  const cases: Array<[string, string[]]> = [
    ['work', ['для работы', 'рабочий', 'рабочая', 'для офиса', 'office', 'for work']],
    ['study', ['для учёбы', 'для учебы', 'для студента', 'для школы', 'для учебы', 'for study', 'student']],
    ['gaming', ['для игр', 'игровой', 'игровая', 'gaming', 'для гейминга']],
    ['running', ['для бега', 'беговые', 'для пробежек', 'running']],
    ['home', ['для дома', 'для квартиры', 'домашний', 'домашняя', 'home use']],
    ['winter', ['зимний', 'зимняя', 'зимние', 'зимнюю', 'winter']],
    ['noise_cancelling', ['с шумоподавлением', 'активным шумоподавлением', 'anc', 'noise cancelling', 'noise-cancelling']],
  ];
  for (const [value, aliases] of cases) {
    for (const alias of aliases) {
      const match = phrasePattern(alias).exec(query);
      if (match) return { value, confidence: 'high', sourceText: match[0] };
    }
  }
  return null;
}

function inferKnownProductFamilies(query: string, existing: Array<IntentValue<string> & { start: number; end: number }>): Array<IntentValue<string> & { start: number; end: number }> {
  const inferred: Array<IntentValue<string> & { start: number; end: number }> = [];
  const patterns: Array<{ type: string; re: RegExp }> = [
    { type: 'smartphone', re: /(?<![\p{L}\p{N}])(?:galaxy\s+s\d{1,2}|гелекси\s+s\d{1,2}|гелакси\s+s\d{1,2}|redmi(?:\s+note)?\s+[\p{L}\d-]+|poco\s+[\p{L}\d-]+|pixel\s+\d{1,2}|пиксель\s+\d{1,2}|xiaomi\s+\d{1,2}t?(?:\s+pro)?|(?:honor|хонор)\s+magic\s+\d{1,2}|samsung\s+s\d{1,2})(?![\p{L}\p{N}])/giu },
    { type: 'graphics_card', re: /(?<![\p{L}\p{N}])(?:rtx|gtx)\s*\d{3,4}(?:\s*(?:ti|super))?(?![\p{L}\p{N}])/giu },
    { type: 'headphones', re: /(?<![\p{L}\p{N}])(?:wh-\d{3,}[\p{L}\d-]*|wf-\d{3,}[\p{L}\d-]*|quietcomfort(?:\s+ultra)?)(?![\p{L}\p{N}])/giu },
    { type: 'smart_watch', re: /(?<![\p{L}\p{N}])(?:garmin\s+)?forerunner\s+\d{2,3}(?![\p{L}\p{N}])/giu },
  ];
  for (const { type, re } of patterns) {
    for (const match of query.matchAll(re)) {
      if (match.index === undefined || existing.some((item) => item.value === type && item.start <= match.index && item.end >= match.index + match[0].length)) continue;
      inferred.push({ value: type, confidence: 'medium', sourceText: match[0], start: match.index, end: match.index + match[0].length });
    }
  }
  const hasDeviceContext = existing.some((item) => ['smartphone', 'laptop'].includes(item.value));
  if (existing.some((item) => item.value === 'laptop')) {
    for (let i = inferred.length - 1; i >= 0; i -= 1) if (inferred[i]?.value === 'graphics_card') inferred.splice(i, 1);
  }
  const memoryMention = /(?<![\p{L}\p{N}])(?:озу|ram|ddr[45])(?![\p{L}\p{N}])/giu;
  if (!hasDeviceContext && !existing.some((item) => item.value === 'computer_memory')) {
    for (const match of query.matchAll(memoryMention)) {
      if (match.index !== undefined) inferred.push({ value: 'computer_memory', confidence: 'medium', sourceText: match[0], start: match.index, end: match.index + match[0].length });
    }
  }
  const tireMention = new RegExp(TIRE_SIZE_RE.source, 'u').exec(query);
  if (tireMention?.index !== undefined && !existing.some((item) => item.value === 'tire')) {
    inferred.push({ value: 'tire', confidence: 'medium', sourceText: tireMention[0], start: tireMention.index, end: tireMention.index + tireMention[0].length });
  }
  return [...existing, ...inferred].sort((a, b) => a.start - b.start);
}

function identifyIntent(query: string, productTypes: IntentValue<string>[], models: IntentValue<string>[], multi: boolean): IntentValue<SearchIntentKind> {
  const alternatives = /(?<![\p{L}\p{N}])(?:аналог\p{L}*|альтернатив\p{L}*|похож\p{L}*|similar|alternative)(?![\p{L}\p{N}])/iu.exec(query);
  if (alternatives) return { value: 'alternative', confidence: 'high', sourceText: alternatives[0] };
  if (multi) return { value: 'multi_product', confidence: 'high', sourceText: query };
  const exactPhrase = /(?<![\p{L}\p{N}])(?:точно такой же|тот же|та же|exact same)(?![\p{L}\p{N}])/iu.exec(query);
  if (exactPhrase || models.length > 0) return { value: 'exact_product', confidence: exactPhrase ? 'high' : 'medium', sourceText: exactPhrase?.[0] ?? models[0]!.sourceText };
  const cheapest = /(?<![\p{L}\p{N}])(?:сам\p{L}* дешев\p{L}*|дешев\p{L}*|недорог\p{L}*|бюджетн\p{L}*|cheapest|cheap)(?![\p{L}\p{N}])/iu.exec(query);
  if (cheapest) return { value: 'lowest_price', confidence: 'medium', sourceText: cheapest[0] };
  const useCase = findUseCase(query);
  if (useCase && productTypes.length > 0) return { value: 'use_case', confidence: 'high', sourceText: useCase.sourceText };
  if (productTypes.length > 0) return { value: 'category', confidence: productTypes[0]!.confidence, sourceText: productTypes[0]!.sourceText };
  return { value: 'unknown', confidence: 'low', sourceText: '' };
}

function extractUnknownFragments(
  original: string,
  queryForAnalysis: string,
  brands: IntentValue<string>[],
  productTypes: IntentValue<string>[],
  models: IntentValue<string>[],
  attributes: IntentAttribute[],
  identifiers: IntentValue<string>[],
  budgetText: string | null,
  corrections: QueryCorrection[],
): string[] {
  const recognized = new Set<string>();
  for (const item of [...brands, ...productTypes, ...models, ...identifiers]) {
    for (const token of item.sourceText.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? []) recognized.add(token);
  }
  for (const attr of attributes) {
    for (const token of attr.sourceText.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? []) recognized.add(token);
  }
  if (budgetText) for (const token of budgetText.toLocaleLowerCase('ru-RU').match(/[\p{L}\p{N}]+/gu) ?? []) recognized.add(token);
  for (const correction of corrections.filter((item) => item.appliedToSearch)) {
    recognized.add(correction.from.toLocaleLowerCase('ru-RU'));
    recognized.add(correction.to.toLocaleLowerCase('ru-RU'));
  }
  const tokens = original.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) ?? [];
  const unknown = new Set<string>();
  for (const token of tokens) {
    const lowered = token.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
    if (INTENT_TERMS.has(lowered) || recognized.has(lowered)) continue;
    if (lowered.length === 1 && !/\d/u.test(lowered)) continue;
    unknown.add(token);
  }
  return [...unknown];
}

export function understandQuery(
  originalQuery: string,
  normalizedQuery: string,
  searchQuery: string,
  budgetMatch: string | null,
): QueryUnderstanding {
  const initialBrandMatches = collectRuleMatches(normalizedQuery, BRAND_RULES);
  const knownBrands = [...new Set(initialBrandMatches.map((item) => item.value))];
  const corrected = safeCorrections(searchQuery, knownBrands);
  const finalBrandMatches = collectRuleMatches(normalizedQuery, BRAND_RULES);
  const typoBrand = /(?<![\p{L}\p{N}])сонь(?![\p{L}\p{N}])/iu.exec(corrected.normalized);
  const brands = finalBrandMatches.filter((item) => !/(?<![\p{L}\p{N}])(?:не|без|not)\s*$/iu.test(normalizedQuery.slice(Math.max(0, item.start - 12), item.start)))
    .map(({ value, confidence, sourceText }) => ({ value, confidence, sourceText }));
  if (typoBrand && !brands.some((item) => item.value === 'Sony')) brands.push({ value: 'Sony', confidence: 'medium', sourceText: typoBrand[0] });
  let productMatches = inferKnownProductFamilies(normalizedQuery, collectRuleMatches(normalizedQuery, PRODUCT_RULES));
  if (productMatches.some((item) => item.value === 'laptop') && productMatches.some((item) => item.value === 'ssd')) {
    const laptopPosition = productMatches.find((item) => item.value === 'laptop')!;
    const ssdPosition = productMatches.find((item) => item.value === 'ssd')!;
    const between = normalizedQuery.slice(Math.min(laptopPosition.end, ssdPosition.end), Math.max(laptopPosition.start, ssdPosition.start));
    if (!/(?:и|and|plus|плюс|[,;+])/iu.test(between)) productMatches = productMatches.filter((item) => item.value !== 'ssd');
  }
  if (productMatches.some((item) => item.value === 'robot_vacuum') && productMatches.some((item) => item.value === 'vacuum_cleaner')
    && !/(?<![\p{L}\p{N}])(?:и|and|плюс)(?![\p{L}\p{N}])|[,;]/iu.test(normalizedQuery)) {
    productMatches = productMatches.filter((item) => item.value !== 'vacuum_cleaner');
  }
  const productTypes = productMatches.map(({ value, confidence, sourceText }) => ({ value, confidence, sourceText }));
  const distinctTypes = [...new Set(productTypes.map((item) => item.value))];
  const multiProduct = distinctTypes.length > 1;
  const category = !multiProduct && productTypes[0]
    ? { value: productTypes[0].value, confidence: productTypes[0].confidence, sourceText: productTypes[0].sourceText }
    : null;
  const attributeContextType = category?.value ?? (productTypes.some((item) => item.value === 'smartphone') ? 'smartphone' : multiProduct ? null : productTypes[0]?.value ?? null);
  const attributes = extractAttributes(normalizedQuery, attributeContextType);
  const models = extractModels(normalizedQuery);
  const identifiers = extractIdentifiers(normalizedQuery, models);
  const intent = identifyIntent(normalizedQuery, productTypes, models, multiProduct);
  const detectedBudget = budgetMatch ?? parseNaturalLanguageBudget(originalQuery).match;
  const unrecognizedFragments = extractUnknownFragments(originalQuery, normalizedQuery, brands, productTypes, models, attributes, identifiers, detectedBudget, corrected.corrections);
  const safeNormalizedQuery = canonicalizeUnits(normalizedQuery)
    .replace(/(?<!\d)(\d{3})\s+(\d{2})\s+[rRрР]\s*(\d{2})(?!\d)/gu, '$1/$2 R$3')
    .replace(/(?<![\p{L}\p{N}])пылесос\s+робот(?![\p{L}\p{N}])/giu, 'робот-пылесос');
  const multiTypeWords = multiProduct ? productTypes.map((item) => item.value) : [];
  return {
    category,
    productTypes,
    brands,
    models,
    attributes,
    identifiers,
    intent,
    multiProduct: { detected: multiProduct, productTypes: multiTypeWords, supportedByComparePrices: false },
    normalizedQuery: safeNormalizedQuery,
    corrections: corrected.corrections,
    unrecognizedFragments,
    retrievalQuery: corrected.retrieval,
  };
}
