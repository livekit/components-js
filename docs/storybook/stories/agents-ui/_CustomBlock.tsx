import React from 'react';

/**
 * Wraps content a story passes to a component, such as from a render prop. The dashed border sets
 * it apart from what the component draws itself. Use it for every custom block in these stories.
 */
export function CustomBlock({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md border border-dashed p-2 text-xs">{children}</div>;
}
