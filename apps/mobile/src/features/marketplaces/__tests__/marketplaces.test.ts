import { MARKETPLACE_OPTIONS, sourcesForKeys } from '../marketplaces';

describe('marketplace preferences use canonical upstream source IDs', () => {
  it('sends the canonical Wildberries registry name while keeping the UI preference key', () => {
    expect(MARKETPLACE_OPTIONS.find((source) => source.key === 'wb')?.sourceId).toBe('wildberries');
    expect(sourcesForKeys(['wb'])).toEqual(['wildberries']);
  });

  it('keeps an explicit all-14 selection restricted to those canonical sources', () => {
    expect(sourcesForKeys(MARKETPLACE_OPTIONS.map((source) => source.key))).toEqual(MARKETPLACE_OPTIONS.map((source) => source.sourceId));
    expect(sourcesForKeys([])).toBeUndefined();
  });

  it('does not advertise detsky_mir text search or Cian as a goods marketplace', () => {
    expect(MARKETPLACE_OPTIONS.some((source) => source.sourceId === 'detsky_mir')).toBe(false);
    expect(MARKETPLACE_OPTIONS.some((source) => source.sourceId === 'cian')).toBe(false);
  });
});
