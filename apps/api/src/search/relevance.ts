import type { NormalizedOffer } from '../offers.js';


type CategoryRule = { positive: RegExp; negative: RegExp };

// These catalogues are useful for digital goods or books, but do not sell
// the physical product categories that BUYWISE explicitly understands.
// Do not use this guard for untyped/free-form searches.
const DIGITAL_ONLY_SOURCE_KEYS = new Set([
  'playerok', 'ggsel', 'wmcentre', 'funpay', 'plati',
]);
const BOOK_CATALOG_SOURCE_KEYS = new Set([
  'chitaigorod', 'читайгород',
]);

function sourceIsIncompatibleWithCategory(offer: NormalizedOffer, productType: string): boolean {
  if (!CATEGORY_RULES[productType]) return false;
  const sourceKey = offer.source.toLocaleLowerCase('ru-RU').replace(/[^\\p{L}\\p{N}]+/gu, '');
  return DIGITAL_ONLY_SOURCE_KEYS.has(sourceKey) || BOOK_CATALOG_SOURCE_KEYS.has(sourceKey);
}

const NON_PRODUCT_MENTION = /(?:обзор\p{L}*|reviews?|инструкц\p{L}*|руководств\p{L}*|manuals?|guides?|презентац\p{L}*|макет\p{L}*|фото\p{L}*|photos?|изображен\p{L}*|постер\p{L}*|плакат\p{L}*|wallpapers?|digital\s+(?:file|download|item|goods|key)|pdf|\b(?:book|books|isbn|ebook|kindle|steam|dlc|activation|inventor|founder|author|biograph(?:y|ies)|memoirs?)\b|history\s+of|книг\p{L}*|изобретател\p{L}*|истори\p{L}*|основател\p{L}*|биограф\p{L}*|мемуар\p{L}*|автор\p{L}*|издател\p{L}*|isbn|страниц\p{L}*|код\s+(?:активац\p{L}*|доступ\p{L}*)|активационн\p{L}*\s+код|activation\s+code|(?:игров\p{L}*|game|gaming|virtual)\s+(?:item|goods|предмет\p{L}*|товар\p{L}*|ключ\p{L}*|код\p{L}*|аккаунт\p{L}*|валют\p{L}*)|цифров\p{L}*\s+(?:товар\p{L}*|предмет\p{L}*|ключ\p{L}*|код\p{L}*|file|item|goods)|виртуальн\p{L}*\s+(?:товар\p{L}*|предмет\p{L}*|ключ\p{L}*|код\p{L}*))/iu;

const SNEAKER_NON_PRODUCT = /(?:(?:средств\p{L}*\s+(?:для\s+)?(?:чистк\p{L}*|очистк\p{L}*)|(?:чистк\p{L}*|очистк\p{L}*))\s+(?:обув\p{L}*|кроссов\p{L}*)|уход\p{L}*\s+за\s+(?:обув\p{L}*|кроссов\p{L}*)|гель\s+(?:для\s+)?стирк|порошок\s+(?:для\s+)?стирк|дезодорант|освежител|очистител|пропитк|спре[йяи]\p{L}*|sprays?|аэрозол\p{L}*|водоотталкивающ\p{L}*|water[- ]repellent|shoe\s+care|shoe\s+clean(?:er|ing)|shoe\s+polish|shoe\s+protector|color\s+(?:enhancer|freshener|reviver)|colour\s+(?:enhancer|freshener|reviver)|усилител\p{L}*\s+(?:яркост\p{L}*\s+)?цвет\p{L}*|крем\s+для\s+обув|щетк\s+для\s+обув|адаптер|адаптерная\s+панел|патч\s+панел|запчаст|аксессуар|сумк|\bbag\b|\binsoles?\b|\blaces?\b|\bsocks?\b|шнурк|стельк|шип(?:ы|ов)?|накладк|нос(?:ок|ки|ков)|steam\s*(?:ключ|аккаунт|предмет|item|key)|цифров(?:ой|ая|ое|ые)|игров(?:ой|ая|ое|ые)\s+(?:ключ|предмет|аккаунт|товар|код)|(?:game|gaming)\s+(?:item|skin|cosmetic|key|account|code|currency)|\bfighter\b|grow\s+(?:a|the)\s+[\p{L}]+\s+fighter|\bwild\s+cat\b(?=[^\n]*(?:\+\s*(?:подарок|gift)|steam|game|игров\p{L}*)))/iu;

// Deliberately small, explicit rules for categories where query understanding
// has a stable product type. A known category requires product evidence, not a
// stray mention in an accessory title. Unknown categories remain unfiltered.
const CATEGORY_RULES: Record<string, CategoryRule> = {
  sneakers: {
    positive: /(?:^|[^\p{L}\p{N}])(?:кроссов\p{L}*|сникерс\p{L}*|sneakers?|trainers?|обув(?:ь|и|ью)|туфл\p{L}*|ботинк\p{L}*|кед\p{L}*|running\s+shoes?|new\s+balance\s+[a-z0-9-]*\d[a-z0-9-]*|asics\s+(?:gel[- ]?)?(?:nimbus|kayano|cumulus)(?:\s+[a-z0-9-]+)?|puma\s+rs[- ]?x(?:\s+[a-z0-9-]+)?|nike\s+(?:air\s+max|air\s+force|dunk|pegasus|vomero|invincible|structure)\s+[a-z0-9-]+|adidas\s+(?:ultraboost|superstar|gazelle|samba|campus|forum)\s*[a-z0-9-]*)(?=$|[^\p{L}\p{N}])/iu,
    negative: SNEAKER_NON_PRODUCT,
  },
  tshirt: {
    positive: /(?:^|[^\p{L}\p{N}])(?:футболк\p{L}*|t[ -]?shirts?|tees?)(?=$|[^\p{L}\p{N}])/iu,
    negative: /(?:вешалк|средств\p{L}*\s+для\s+стирк|гель\s+(?:для\s+)?стирк|порошок\s+(?:для\s+)?стирк|капсул\p{L}*\s+для\s+стирк|запчаст|ткан\p{L}*\s+для\s+пошив|принт\s+(?:на|для)\s+футболк|наклейк\p{L}*\s+(?:на|для)\s+футболк)/iu,
  },
  smartphone: {
    positive: /(?:^|[^\p{L}\p{N}])(?:смартфон\p{L}*|мобильн\p{L}+\s+телефон\p{L}*|телефон\p{L}*|iphone|айфон|(?:samsung\s+)?galaxy\s+[a-z]?\d+|redmi\s+(?:note\s*)?\d+|poco\s+[a-z]?\d+|oneplus\s+\d+|pixel\s+\d+|xperia\s+\d+|huawei\s+(?:p|mate|nova|pura)\s*\d+|honor\s+(?:magic|x|v)\s*\d+|xiaomi\s+\d{1,2}(?:\s+t)?)(?=$|[^\p{L}\p{N}])/iu,
    negative: /(?:чехол|case\b|защитн\p{L}*\s+(?:стекл|пленк)|стекло\s+(?:для|на)\s+(?:смартфон|телефон|iphone|айфон)|пленк\p{L}*\s+(?:для|на)\s+(?:смартфон|телефон|iphone|айфон)|зарядн\p{L}*|зарядк\p{L}*|адаптер\s+питан|держател\p{L}*|аккумулятор\p{L}*|батаре\p{L}*|кабел\p{L}*|запчаст\p{L}*|ремонт\p{L}*|цифров\p{L}*|обои\s+(?:для|на)\s+(?:смартфон|телефон|iphone|айфон)|steam\s*(?:ключ|аккаунт|предмет|item|key)|сенс\p{L}*|гироскоп\p{L}*|app\s*store|ipad\b|аренд\p{L}*|прокат\p{L}*)/iu,
  },
  laptop: {
    positive: /(?:^|[^\p{L}\p{N}])(?:ноутбук\p{L}*|лэптоп\p{L}*|laptops?|notebooks?|macbooks?|макбук\p{L}*|thinkpad\p{L}*|ideapad\p{L}*|matebook\p{L}*|zenbook\p{L}*|vivobook\p{L}*|xps|aspire|pavilion|latitude|elitebook|legion|surface\s+laptop|chromebook|msi\s+(?:katana|stealth|modern|prestige|cyborg|raider)\b|asus\s+rog\s+(?:zephyrus|strix|flow)\b|acer\s+(?:nitro|predator)\s+\d)/iu,
    negative: /(?:сумк\p{L}*|рюкзак\p{L}*|чехол\p{L}*|мыш\p{L}*|клавиатур\p{L}*|док\s*станц|подставк\p{L}*|зарядн\p{L}*|блок\s+питан|запчаст\p{L}*|ремонт\p{L}*|матриц\p{L}*|аккумулятор\p{L}*)/iu,
  },
  washing_machine: {
    positive: /(?:^|[^\p{L}\p{N}])(?:стиральн\p{L}+\s+машин\p{L}*|стиралк\p{L}*|washing\s+machines?|(?:samsung\s+)?ww\d{2}[a-z0-9-]*|lg\s+f\d[a-z0-9-]*|bosch\s+(?:wan|wgg|wga)\d[a-z0-9-]*|electrolux\s+ewf\d[a-z0-9-]*|beko\s+wue\d[a-z0-9-]*|miele\s+w\d{3,}[a-z0-9-]*)(?=$|[^\p{L}\p{N}])/iu,
    negative: /(?:порошок|гель\p{L}*|капсул\p{L}*|очистител\p{L}*|средств\p{L}*\s+для\s+(?:стирк|стиральн\p{L}*\s+машин)|кондиционер\p{L}*\s+для\s+белья|фильтр\p{L}*|насос\p{L}*|манжет\p{L}*|ремень\p{L}*|запчаст\p{L}*|подставк\p{L}*|чехол\p{L}*)/iu,
  },
  cosmetics: {
    positive: /(?:крем\p{L}*\s+(?:для\s+лица|лицевой)|face\s+creams?)/iu,
    negative: /(?:крем\p{L}*\s+(?:для\s+(?:рук|тела|ног)|для\s+загара)|гель\p{L}*|сыворотк\p{L}*|маск\p{L}*|лосьон\p{L}*|тоник\p{L}*|тональн\p{L}*|скраб\p{L}*|помад\p{L}*|набор\p{L}*\s+косметик)/iu,
  },
  coffee_machine: {
    positive: /(?:^|[^\p{L}\p{N}])(?:кофемашин\p{L}*|кофевар\p{L}*|кофейная\s+машин\p{L}*|coffee\s+machines?|espresso\s+machines?|espresso\s+makers?)(?=$|[^\p{L}\p{N}])/iu,
    negative: /(?:антинакипин|декальцин|descaler|средств\p{L}*\s+(?:от|для)\s+накип\p{L}*|очистител\p{L}*|чистящ\p{L}*\s+(?:средств\p{L}*|таблетк\p{L}*)|таблетк\p{L}*\s+для\s+очистк\p{L}*|фильтр\p{L}*|запчаст\p{L}*|ремонт\p{L}*|насадк\p{L}*|кружк\p{L}*|турк\p{L}*|френч[- ]?пресс\p{L}*|кофемолк\p{L}*|зерн\p{L}*\s+кофе|coffee\s+(?:beans?|filters?|grinders?|accessories|cleaners?))/iu,
  },
  tire: {
    positive: /(?:^|[^\p{L}\p{N}])(?:автомобильн\p{L}*\s+шин\p{L}*|шин(?:а|ы|у|ой|е|ам|ами|ах)|покрышк\p{L}*|tires?|tyres?|(?:michelin\s+(?:pilot\s+sport|primacy|crossclimate|x-ice|energy|alpin)|nokian\s+(?:hakkapeliitta|nordman|hakka)|continental\s+(?:contipremiumcontact|contisportcontact|wintercontact|allseasoncontact|icecontact)|bridgestone\s+(?:turanza|potenza|blizzak|ecopia)|goodyear\s+(?:eagle|ultragrip|efficientgrip)|pirelli\s+(?:p\s*zero|cinturato|scorpion|sottozero)|hankook\s+(?:ventus|kinergy|winter\s+i.?cept)|yokohama\s+(?:bluearth|geolandar|iceguard))\s+[a-z0-9-]*\s*\d{3}\s*\/\s*\d{2}\s*[rR]\s*\d{2})(?=$|[^\p{L}\p{N}])/iu,
    negative: /(?:наклейк\p{L}*|sticker\p{L}*|диск\p{L}*|колпак\p{L}*|герметик\p{L}*|ремкомплект\p{L}*|ремонт\p{L}*\s+(?:шин|покрыш)|камер\p{L}*|насос\p{L}*|датчик\p{L}*\s+давлен|цеп\p{L}*\s+противоскольжен|болт\p{L}*\s+(?:для\s+)?колес)/iu,
  },
};

export type ProductCategoryDecision = 'accepted' | 'excluded_category_positive' | 'excluded_category_negative';

/** Internal explanation for the existing category predicate; it does not broaden it. */
export function diagnoseProductCategory(offer: NormalizedOffer, productType: string | null, query = ''): ProductCategoryDecision {
  if (!productType) return 'accepted';
  const text = [
    offer.title,
    offer.brand ?? '',
    offer.identity?.brand ?? '',
    offer.identity?.model ?? '',
    offer.identity?.mpn ?? '',
    offer.article ?? '',
  ].join(' ').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  // The query-understanding taxonomy currently calls face cream "cosmetics";
  // narrow only when the user's request explicitly asks for a face cream.
  const faceCreamRequested = productType === 'cosmetics' && /(?:крем\s+для\s+лица|face\s+cream)/iu.test(query);
  if (productType === 'cosmetics' && !faceCreamRequested) return 'accepted';
  const rule = CATEGORY_RULES[productType];
  if (!rule) return 'accepted';
  if (sourceIsIncompatibleWithCategory(offer, productType)) return 'excluded_category_negative';
  if (NON_PRODUCT_MENTION.test(text)) return 'excluded_category_negative';

  // When the user names an iPhone generation, a generic brand-only listing
  // is not enough to claim it belongs to that generation. Keep Pro/Max variants
  // of the requested generation, but reject "Apple iPhone" without a model.
  if (productType === 'smartphone') {
    const requestedIphoneGeneration = /(?:iphone|айфон)\s*(\d{1,2})(?![\p{L}\p{N}])/iu.exec(query)?.[1];
    if (requestedIphoneGeneration) {
      const offerIphoneGeneration = /(?:iphone|айфон)\s*(\d{1,2})(?![\p{L}\p{N}])/iu.exec(text)?.[1];
      if (offerIphoneGeneration !== requestedIphoneGeneration) return 'excluded_category_positive';
    }
  }

  if (faceCreamRequested) {
    const faceCream = /(?:крем\p{L}*\s+(?:для\s+лица|лицевой)|face\s+creams?|facial\s+creams?|face\s+moisturi[sz](?:er|ing)(?:\s+cream)?|facial\s+moisturi[sz](?:er|ing)(?:\s+cream)?)/iu;
    const nonFaceCream = /(?:крем\p{L}*\s+(?:для\s+(?:рук|тела|ног)|для\s+загара)|гель\p{L}*|сыворотк\p{L}*|маск\p{L}*|лосьон\p{L}*|тоник\p{L}*|тональн\p{L}*|скраб\p{L}*)/iu;
    if (!faceCream.test(text)) return 'excluded_category_positive';
    return nonFaceCream.test(text) ? 'excluded_category_negative' : 'accepted';
  }
  if (!rule.positive.test(text)) return 'excluded_category_positive';
  return rule.negative.test(text) ? 'excluded_category_negative' : 'accepted';
}

/**
 * Conservative product relevance check. Query context distinguishes a face
 * cream from cosmetics generally; other categories use their canonical type.
 * Cards with only accessory/context words fail positive evidence. Categories
 * without an explicit rule intentionally retain legacy behavior.
 */
export function matchesProductCategory(offer: NormalizedOffer, productType: string | null, query = ''): boolean {
  return diagnoseProductCategory(offer, productType, query) === 'accepted';
}
