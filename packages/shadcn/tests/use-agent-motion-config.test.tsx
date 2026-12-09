// Kept in its own file: Motion caches the OS setting in a module-level singleton the first time
// any of its reduced-motion hooks runs, so these checks need a fresh module with Reduce Motion on.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { type AgentMotion, useAgentMotion } from '@/hooks/agents-ui/use-agent-motion';

let reduced = true;
const listeners = new Set<() => void>();
const originalMatchMedia = window.matchMedia;

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return reduced && query.includes('prefers-reduced-motion');
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
});

afterAll(() => {
  window.matchMedia = originalMatchMedia;
});

describe('useAgentMotion inside <MotionConfig reducedMotion="user"> with Reduce Motion on', () => {
  it('hydrates server markup without a mismatch', async () => {
    reduced = true;
    function Probe() {
      return <span>{useAgentMotion()}</span>;
    }
    // The server can't read the OS setting, so it renders 'full'
    const container = document.createElement('div');
    container.innerHTML = '<span>full</span>';
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(
        container,
        <MotionConfig reducedMotion="user">
          <Probe />
        </MotionConfig>,
        { onRecoverableError },
      );
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe('calm');
  });

  it('follows the OS setting when it is turned off, without a Motion warning', () => {
    reduced = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: AgentMotion[] = [];
    function Probe() {
      seen.push(useAgentMotion());
      return null;
    }
    render(
      <MotionConfig reducedMotion="user">
        <Probe />
      </MotionConfig>,
    );
    expect(seen.at(-1)).toBe('calm');

    act(() => {
      reduced = false;
      listeners.forEach((listener) => listener());
    });
    expect(seen.at(-1)).toBe('full');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
