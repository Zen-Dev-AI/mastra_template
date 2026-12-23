import { ArrowUp, Square } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { Button } from '~/components/ui/button';
import { Textarea } from '~/components/ui/textarea';

/** Message box: Enter sends, Shift+Enter adds a line, and a stop button while busy. */
export function ChatInput({
  onSend,
  onStop,
  isBusy,
  disabled = false,
  placeholder = 'Send a message',
}: {
  onSend: (text: string) => void;
  onStop: () => void;
  isBusy: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState('');

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const value = text.trim();
    if (!value || isBusy || disabled) {
      return;
    }
    onSend(value);
    setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      submit(event);
    }
  };

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Textarea
        aria-label="Message"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        className="max-h-48 min-h-11 resize-none bg-background"
        rows={1}
      />
      {isBusy ? (
        <Button
          type="button"
          size="icon-lg"
          variant="outline"
          onClick={onStop}
          aria-label="Stop"
        >
          <Square />
        </Button>
      ) : (
        <Button
          type="submit"
          size="icon-lg"
          disabled={disabled || !text.trim()}
          aria-label="Send"
        >
          <ArrowUp />
        </Button>
      )}
    </form>
  );
}
