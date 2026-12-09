import * as React from 'react';
import type { StoryObj } from '@storybook/react-vite';
import { AgentConversationEnded, type AgentConversationEndedProps } from '@livekit/agents-ui';

export default {
  component: AgentConversationEnded,
  render: (args: AgentConversationEndedProps) => (
    <div className="w-80">
      <AgentConversationEnded {...args} />
    </div>
  ),
  args: {
    onAction: () => {},
  },
  argTypes: {
    reason: {
      options: ['ended', 'expired', 'unavailable'],
      control: { type: 'radio' },
    },
    title: { control: { type: 'text' } },
    description: { control: { type: 'text' } },
    actionLabel: { control: { type: 'text' } },
    className: { control: { type: 'text' } },
  },
  parameters: {
    layout: 'centered',
  },
};

export const Ended: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'ended' },
};

export const Expired: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'expired' },
};

export const Unavailable: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'unavailable' },
};

export const CustomCopy: StoryObj<AgentConversationEndedProps> = {
  args: {
    reason: 'unavailable',
    title: 'Sign in to keep going',
    description: 'Your sign-in ran out.',
    actionLabel: 'Sign in again',
  },
};

export const WithoutAction: StoryObj<AgentConversationEndedProps> = {
  args: { reason: 'expired', onAction: undefined },
};
