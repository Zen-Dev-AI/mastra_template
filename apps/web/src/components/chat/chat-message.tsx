import { isToolUIPart, type UIMessage } from 'ai';
import { cn } from 'cn';
import { Streamdown } from 'streamdown';
import { ToolCall } from './tool-call';

/**
 * One chat message. User text is shown as typed; assistant text is
 * Markdown (rendered as it streams) and tool calls are inline cards.
 */
export function ChatMessage({
  message,
  isStreaming = false,
}: {
  message: UIMessage;
  isStreaming?: boolean;
}) {
  const isUser = message.role === 'user';

  return (
    <div
      data-testid={`chat-message-${message.role}`}
      className={cn('flex flex-col gap-2', isUser && 'items-end')}
    >
      {message.parts.map((part, index) => {
        const key = `${message.id}-${index}`;
        if (part.type === 'text') {
          return isUser ? (
            <p
              key={key}
              className="max-w-[85%] rounded-2xl bg-primary px-4 py-2 whitespace-pre-wrap text-primary-foreground"
            >
              {part.text}
            </p>
          ) : (
            <Streamdown
              key={key}
              isAnimating={isStreaming}
              className="max-w-none text-sm leading-relaxed"
            >
              {part.text}
            </Streamdown>
          );
        }
        if (isToolUIPart(part)) {
          return <ToolCall key={key} part={part} />;
        }
        return null;
      })}
    </div>
  );
}
