import { CheckCircle2, CircleAlert, Loader2, Wrench } from 'lucide-react';
import type { DynamicToolUIPart, ToolUIPart } from 'ai';
import { getToolName } from 'ai';

const MAX_JSON_CHARS = 4_000;

function formatJson(value: unknown): string {
  const text = JSON.stringify(value, null, 2) ?? 'undefined';
  return text.length > MAX_JSON_CHARS
    ? `${text.slice(0, MAX_JSON_CHARS)}\n… (truncated)`
    : text;
}

/** A collapsible card for one tool call: name, status, input and output. */
export function ToolCall({ part }: { part: ToolUIPart | DynamicToolUIPart }) {
  const name = getToolName(part);
  const done = part.state === 'output-available';
  const failed = part.state === 'output-error';

  return (
    <details className="group rounded-lg border bg-muted/40 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-muted-foreground">
        <Wrench className="size-3.5" />
        <span className="font-mono text-xs text-foreground">{name}</span>
        <span className="ml-auto flex items-center gap-1 text-xs">
          {failed ? (
            <>
              <CircleAlert className="size-3.5 text-destructive" /> failed
            </>
          ) : done ? (
            <>
              <CheckCircle2 className="size-3.5 text-emerald-600" /> done
            </>
          ) : (
            <>
              <Loader2 className="size-3.5 animate-spin" /> running
            </>
          )}
        </span>
      </summary>
      <div className="space-y-2 border-t px-3 py-2">
        <ToolJson label="Input" value={part.input} />
        {done && <ToolJson label="Output" value={part.output} />}
        {failed && <p className="text-xs text-destructive">{part.errorText}</p>}
      </div>
    </details>
  );
}

function ToolJson({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto rounded bg-background p-2 text-xs">
        {formatJson(value)}
      </pre>
    </div>
  );
}
