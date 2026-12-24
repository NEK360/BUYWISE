let currentSearchableSources: string[] = [];

export function setAvailableSources(sources: string[]): void {
  currentSearchableSources = [...new Set(sources)];
}

export function getAvailableSources(): string[] {
  return [...currentSearchableSources];
}

export interface MarketplaceOption {
  key: string;
  title: string;
  sourceId: string;
}

/** Options must originate in the API inventory, never a client-side guess. */
export function optionsForSources(searchable: string[]): MarketplaceOption[] {
  return [...new Set(searchable)].map((sourceId) => ({ key: sourceId, title: sourceId, sourceId }));
}

/** Empty preferences mean all sources the API currently reports as searchable. */
export function sourcesForKeys(keys: string[], searchable: string[] = []): string[] | undefined {
  if (!keys.length) return undefined;
  const available = new Set(searchable);
  const selected = [...new Set(keys)].filter((key) => available.has(key));
  return selected;
}
