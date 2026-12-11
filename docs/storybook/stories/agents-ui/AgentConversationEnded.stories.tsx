import * as React from 'react';
import type { StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import {
  AgentConversationEnded,
  AgentConversationEndedAction,
  AgentConversationEndedDescription,
  AgentConversationEndedTitle,
  type AgentConversationEndedProps,
} from '@livekit/agents-ui';

export default {
  component: AgentConversationEnded,
  subcomponents: {
    AgentConversationEndedTitle,
    AgentConversationEndedDescription,
    AgentConversationEndedAction,
  },
  render: (args: AgentConversationEndedProps) => (
    <div className="w-80">
      <AgentConversationEnded {...args} />
    </div>
  ),
  args: {
    onAction: fn(),
  },
  argTypes: {
    reason: {
      options: ['ended', 'expired', 'unavailable'],
      control: { type: 'radio' },
    },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
  },
};

/** The conversation closed after a while without activity. */
export const Ended: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'ended' },
};

/** The conversation's history can't be loaded anymore. */
export const Expired: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'expired' },
};

/** The conversation can't be opened, such as after a refused token. */
export const Unavailable: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'unavailable' },
};

/** `labels` rewords or translates the text for each reason. */
export const Labels: StoryObj<AgentConversationEndedProps> = {
  args: {
    reason: 'expired',
    labels: {
      expiredTitle: 'Esta conversación caducó',
      expiredDescription: 'Ya no se puede cargar su historial.',
      startNew: 'Empezar otra',
    },
  },
};

/** Parts as children change the layout: here, a heading and a link to sign in again. */
export const CustomParts: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'unavailable' },
  render: (args: AgentConversationEndedProps) => (
    <div className="w-80">
      <AgentConversationEnded {...args}>
        <AgentConversationEndedTitle asChild>
          <h2>Sign in to keep going</h2>
        </AgentConversationEndedTitle>
        <AgentConversationEndedDescription>Your sign-in ran out.</AgentConversationEndedDescription>
        <AgentConversationEndedAction asChild>
          <a href="#sign-in">Sign in</a>
        </AgentConversationEndedAction>
      </AgentConversationEnded>
    </div>
  ),
};

/** Without `onAction`, the default layout has no action. */
export const WithoutAction: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'expired', onAction: undefined },
};
