import React from 'react';
import { StoryObj } from '@storybook/react-vite';
import { AgentToolCall, AgentToolCallProps } from '@livekit/agents-ui';

export default {
  component: AgentToolCall,
  render: (args: AgentToolCallProps) => (
    <div className="w-80">
      <AgentToolCall {...args} />
    </div>
  ),
  args: {
    name: 'find_order',
    status: 'done',
    args: '{"day":"Saturday"}',
    output: '{"order":"A-1042","items":["croissant x4"]}',
  },
  argTypes: {
    status: {
      options: ['running', 'done', 'error'],
      control: { type: 'radio' },
    },
  },
  parameters: {
    layout: 'centered',
    actions: { handles: [] },
  },
};

export const Running: StoryObj<AgentToolCallProps> = {
  args: { status: 'running', output: undefined },
};

export const Done: StoryObj<AgentToolCallProps> = {
  args: {},
};

export const Failed: StoryObj<AgentToolCallProps> = {
  args: { status: 'error', output: '{"error":"No order on Saturday"}' },
};

/** `label` shows something friendlier than the tool's name. */
export const WithLabel: StoryObj<AgentToolCallProps> = {
  args: { label: 'your order' },
};

/** `showDetails` lets the person expand the call to see its arguments and output. */
export const WithDetails: StoryObj<AgentToolCallProps> = {
  args: { showDetails: true },
};
