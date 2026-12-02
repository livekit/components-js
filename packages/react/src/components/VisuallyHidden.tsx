import * as React from 'react';

// Inline styles so the text stays hidden even when `@livekit/components-styles` is not loaded.
const visuallyHiddenStyle: React.CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

/**
 * Renders text that screen readers announce but that is not shown on screen.
 * Use it to give icon-only controls an accessible name from their content.
 *
 * @internal
 */
export function VisuallyHidden({ children }: React.PropsWithChildren) {
  return <span style={visuallyHiddenStyle}>{children}</span>;
}
