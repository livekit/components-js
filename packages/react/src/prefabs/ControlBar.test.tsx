import { act, cleanup, render, screen } from '@testing-library/react';
import type * as ComponentsCore from '@livekit/components-core';
import { Room } from 'livekit-client';
import * as React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RoomContext } from '../context';
import { LayoutContextProvider } from '../components/layout/LayoutContextProvider';
import { ControlBar } from './ControlBar';
import { VoiceAssistantControlBar } from './VoiceAssistantControlBar';

// Avoid navigator.mediaDevices in jsdom and pretend the browser can share its screen.
vi.mock('@livekit/components-core', async (importOriginal) => {
  const actual = await importOriginal<typeof ComponentsCore>();
  return {
    ...actual,
    createMediaDeviceObserver: () => ({ subscribe: () => ({ unsubscribe: () => {} }) }),
    supportsScreenSharing: () => true,
  };
});

// Grant every publish permission so that all controls render.
vi.mock('../hooks/useLocalParticipantPermissions', () => ({
  useLocalParticipantPermissions: () => ({
    canPublish: true,
    canPublishData: true,
    canPublishSources: [],
  }),
}));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
});

async function renderInRoom(ui: React.ReactElement) {
  await act(async () => {
    render(
      <RoomContext.Provider value={new Room()}>
        <LayoutContextProvider>{ui}</LayoutContextProvider>
      </RoomContext.Provider>,
    );
  });
}

describe('ControlBar accessible names', () => {
  it.each(['minimal', 'verbose', 'textOnly'] as const)(
    'names every control in the %s variation',
    async (variation) => {
      await renderInRoom(
        <ControlBar
          variation={variation}
          controls={{ chat: true, settings: true, screenShare: true }}
        />,
      );

      for (const name of ['Microphone', 'Camera', 'Share screen', 'Chat', 'Settings', 'Leave']) {
        expect(screen.getByRole('button', { name })).toBeTruthy();
      }
      expect(screen.getByRole('button', { name: 'Select microphone' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Select camera' })).toBeTruthy();
    },
  );

  it('does not override the content-derived name with aria-label', async () => {
    await renderInRoom(<ControlBar variation="minimal" controls={{ chat: true }} />);

    // An aria-label would hide the unread-message badge, which is CSS content on the button.
    expect(screen.getByRole('button', { name: 'Chat' }).hasAttribute('aria-label')).toBe(false);
  });
});

describe('VoiceAssistantControlBar accessible names', () => {
  it('names the microphone toggle and its device menu', async () => {
    await renderInRoom(<VoiceAssistantControlBar />);

    expect(screen.getByRole('button', { name: 'Microphone' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Select microphone' })).toBeTruthy();
  });
});
