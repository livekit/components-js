import { describe, it, expect } from 'vitest';
import registry from '@/registry.json';

// The shadcn CLI skips a dependency the app already has only when the registry names it without a
// version. With a version, it reinstalls the package at that range, which replaces newer and
// preview builds of the LiveKit SDKs.
const LIVEKIT_PACKAGE = /^(@livekit\/|livekit-)/;

describe('registry', () => {
  const livekitDependencies = registry.items.flatMap((item) =>
    (item.dependencies ?? [])
      .filter((dependency) => LIVEKIT_PACKAGE.test(dependency))
      .map((dependency) => ({ item: item.name, dependency })),
  );

  it('lists LiveKit dependencies', () => {
    expect(livekitDependencies.length).toBeGreaterThan(0);
  });

  it.each(livekitDependencies)('$item names $dependency without a version', ({ dependency }) => {
    expect(dependency).toMatch(/^(@[^/@]+\/)?[^/@]+$/);
  });
});
