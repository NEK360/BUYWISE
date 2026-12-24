import { buildTheme } from '../tokens';
import { contrastRatio } from '../contrast';
import { durationsFor, motion } from '../../animations/motion';

describe('theme tokens', () => {
  const light = buildTheme('light');
  const dark = buildTheme('dark');

  it('keeps identical geometry and typography across schemes', () => {
    expect(light.spacing).toEqual(dark.spacing);
    expect(light.radii).toEqual(dark.radii);
    const stripColors = (t: typeof light.typography) =>
      Object.fromEntries(
        Object.entries(t).map(([k, v]) => [k, { fontFamily: v.fontFamily, fontSize: v.fontSize, lineHeight: v.lineHeight }]),
      );
    expect(stripColors(light.typography)).toEqual(stripColors(dark.typography));
  });

  it.each([
    ['light', light],
    ['dark', dark],
  ] as const)('%s: text and accent pairs meet WCAG AA', (_name, theme) => {
    const c = theme.colors;
    expect(contrastRatio(c.textPrimary, c.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.textSecondary, c.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.textPrimary, c.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.textSecondary, c.surface)).toBeGreaterThanOrEqual(4.5);
    // Accent used for price text on surface.
    expect(contrastRatio(c.accent, c.surface)).toBeGreaterThanOrEqual(4.5);
    // Text on accent-filled buttons.
    expect(contrastRatio(c.onAccent, c.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.success, c.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.error, c.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('uses the approved Palette A anchors', () => {
    expect(buildTheme('light').colors.background).toBe('#F5F5F7');
    expect(buildTheme('light').colors.accent).toBe('#4338CA');
    expect(buildTheme('dark').colors.background).toBe('#101114');
    expect(buildTheme('dark').colors.accent).toBe('#8F93F8');
  });
});

describe('motion tokens', () => {
  it('uses the unified durations', () => {
    expect(motion).toMatchObject({ fast: 120, base: 220, slow: 320, theme: 260, exit: 160, skeletonPeriod: 1200 });
  });

  it('zeroes every duration under Reduce Motion', () => {
    const d = durationsFor(true);
    expect(Object.values(d).every((v) => v === 0)).toBe(true);
    expect(durationsFor(false)).toEqual(motion);
  });
});
