import { optionsForSources, sourcesForKeys } from '../marketplaces';

describe('marketplace preferences follow only the API inventory', () => {
  it('creates options only from returned searchable IDs', () => {
    expect(optionsForSources(['wildberries', 'dns'])).toEqual([
      { key: 'wildberries', title: 'wildberries', sourceId: 'wildberries' },
      { key: 'dns', title: 'dns', sourceId: 'dns' },
    ]);
    expect(optionsForSources([])).toEqual([]);
  });

  it('leaves the default unrestricted and filters explicit selections to available IDs', () => {
    expect(sourcesForKeys([], ['wildberries', 'dns'])).toBeUndefined();
    expect(sourcesForKeys(['dns', 'newly-added'], ['wildberries', 'dns'])).toEqual(['dns']);
    expect(sourcesForKeys(['removed-source'], ['wildberries', 'dns'])).toEqual([]);
  });
});
