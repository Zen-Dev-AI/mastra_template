import { useMemo } from 'react';
import { Streamdown } from 'streamdown';
import { planDocsAnswer } from '~/lib/generative-ui';
import { CatalogComponent } from './catalog-components';

/**
 * One docs-assistant answer: prose as Markdown (sanitized by Streamdown, as
 * in the chat), OpenUI blocks as catalog components once they validate, and
 * a block that doesn't validate as plain text.
 */
export function AnswerView({
  text,
  isStreaming,
}: {
  text: string;
  isStreaming: boolean;
}) {
  const parts = useMemo(
    () => planDocsAnswer(text, !isStreaming),
    [text, isStreaming],
  );

  return (
    <div data-testid="genui-answer" className="flex flex-col gap-4">
      {parts.map((part, index) => {
        const key = `${index}-${part.kind}`;
        switch (part.kind) {
          case 'text':
            return (
              <Streamdown
                key={key}
                isAnimating={isStreaming && index === parts.length - 1}
                className="max-w-none text-sm leading-relaxed"
              >
                {part.text}
              </Streamdown>
            );
          case 'components':
            return (
              <div key={key} className="flex flex-col gap-3">
                {part.elements.map((element, elementIndex) => (
                  <CatalogComponent
                    key={`${elementIndex}-${element.name}`}
                    element={element}
                  />
                ))}
              </div>
            );
          case 'fallback':
            return (
              <div
                key={key}
                data-testid="genui-fallback"
                className="flex flex-col gap-1"
              >
                <p className="text-sm whitespace-pre-wrap">{part.text}</p>
                <p className="text-xs text-muted-foreground">
                  Shown as text: the component didn't pass validation (
                  {part.reason}).
                </p>
              </div>
            );
          case 'pending':
            return (
              <p key={key} className="text-sm text-muted-foreground">
                Building a component…
              </p>
            );
        }
      })}
    </div>
  );
}
