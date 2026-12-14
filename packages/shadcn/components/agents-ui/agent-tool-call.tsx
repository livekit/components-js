'use client';

import { type ComponentProps, type ReactNode } from 'react';
import { CheckIcon, ChevronRightIcon, LoaderIcon, TriangleAlertIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker';

/** Whether a tool call is still running, has returned, or returned an error. */
export type AgentToolCallStatus = 'running' | 'done' | 'error';

/**
 * Text the tool call shows. Pass any of these to `AgentToolCall`'s `labels` to translate or
 * reword them.
 */
export interface AgentToolCallLabels {
  /** The call's text. Gets the tool's label, or its name, and its status. */
  status: (label: string, status: AgentToolCallStatus) => string;
  /** Above the arguments in the details. */
  arguments: string;
  /** Above the output in the details. */
  output: string;
}

export const defaultAgentToolCallLabels: AgentToolCallLabels = {
  status: (label, status) => {
    switch (status) {
      case 'running':
        return `Using ${label}...`;
      case 'done':
        return `Used ${label}`;
      case 'error':
        return `${label} failed`;
    }
  },
  arguments: 'Arguments',
  output: 'Output',
};

/** Fills in defaults for any label that's missing or `undefined`, such as an untranslated one. */
function withDefaultLabels(labels: Partial<AgentToolCallLabels> = {}): AgentToolCallLabels {
  return {
    status: labels.status ?? defaultAgentToolCallLabels.status,
    arguments: labels.arguments ?? defaultAgentToolCallLabels.arguments,
    output: labels.output ?? defaultAgentToolCallLabels.output,
  };
}

/** Indents JSON so it's readable, and leaves anything else as it is. */
function formatJson(value: string) {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

const STATUS_ICONS = {
  running: <LoaderIcon className="animate-spin" />,
  done: <CheckIcon />,
  error: <TriangleAlertIcon className="text-destructive" />,
} satisfies Record<AgentToolCallStatus, ReactNode>;

/**
 * Props for the AgentToolCall component.
 */
export interface AgentToolCallProps extends ComponentProps<'div'> {
  /** The tool's name, as the agent called it. */
  name: string;
  /** What the person sees in place of the tool's name, such as "your order". */
  label?: string;
  /** Whether the call is still running, has returned, or returned an error. */
  status: AgentToolCallStatus;
  /** The call's arguments, as the model wrote them. Usually JSON. */
  args?: string;
  /** What the tool returned, once it has. Usually JSON. */
  output?: string;
  /**
   * Whether the person can expand the call to see its arguments and output. Leave it off for
   * people who don't need the details, such as customers.
   * @defaultValue false
   */
  showDetails?: boolean;
  /** Text the tool call shows. */
  labels?: Partial<AgentToolCallLabels>;
}

/**
 * One tool call the agent made: its status, and, if `showDetails` is on, its arguments and
 * output. In `AgentChatTranscript`, it's the default for a thread's tool calls.
 *
 * @example
 * ```tsx
 * <AgentToolCall name="find_order" label="your order" status="done" args={args} output={output} />
 * ```
 */
export function AgentToolCall({
  name,
  label,
  status,
  args,
  output,
  showDetails = false,
  labels: labelsProp,
  className,
  ...props
}: AgentToolCallProps) {
  const labels = withDefaultLabels(labelsProp);
  const text = labels.status(label ?? name, status);
  const hasDetails = showDetails && Boolean(args || output);

  const icon = <MarkerIcon>{STATUS_ICONS[status]}</MarkerIcon>;
  const content = (
    <MarkerContent className={cn(status === 'running' && 'shimmer')}>{text}</MarkerContent>
  );

  return (
    <div
      data-slot="agent-tool-call"
      data-status={status}
      data-tool={name}
      className={cn('text-muted-foreground', className)}
      {...props}
    >
      {hasDetails ? (
        <details className="group/tool-call">
          {/* The summary is the marker, since a summary can't hold a div */}
          <Marker asChild>
            <summary className="hover:text-foreground cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              {icon}
              {content}
              <ChevronRightIcon
                aria-hidden="true"
                className="size-3 shrink-0 transition-transform group-open/tool-call:rotate-90"
              />
            </summary>
          </Marker>
          <div className="bg-muted mt-1 ml-6 flex flex-col gap-2 rounded-md p-2 text-xs">
            {args && (
              <section>
                <p className="font-medium">{labels.arguments}</p>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{formatJson(args)}</pre>
              </section>
            )}
            {output && (
              <section>
                <p className="font-medium">{labels.output}</p>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                  {formatJson(output)}
                </pre>
              </section>
            )}
          </div>
        </details>
      ) : (
        <Marker>
          {icon}
          {content}
        </Marker>
      )}
    </div>
  );
}
