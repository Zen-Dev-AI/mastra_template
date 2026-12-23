import {
  Ban,
  CheckCircle2,
  CircleAlert,
  Hand,
  Loader2,
  Wrench,
} from 'lucide-react';
import type { DynamicToolUIPart, ToolUIPart } from 'ai';
import { getToolName } from 'ai';
import { Button } from '~/components/ui/button';

const MAX_JSON_CHARS = 4_000;

function formatJson(value: unknown, full: boolean): string {
  const text = JSON.stringify(value, null, 2) ?? 'undefined';
  return !full && text.length > MAX_JSON_CHARS
    ? `${text.slice(0, MAX_JSON_CHARS)}\n… (truncated)`
    : text;
}

/**
 * A collapsible card for one tool call: name, status, input and output. A
 * call that waits for approval is open, with its whole input, so a person
 * sees exactly what they approve.
 */
export function ToolCall({
  part,
  onApproval,
}: {
  part: ToolUIPart | DynamicToolUIPart;
  /** Left out when the call can no longer be answered. */
  onApproval?: (approvalId: string, approved: boolean) => void;
}) {
  const name = getToolName(part);
  const done = part.state === 'output-available';
  const failed = part.state === 'output-error';
  const waiting = part.state === 'approval-requested' && Boolean(onApproval);
  const unanswered = part.state === 'approval-requested' && !onApproval;
  const declined =
    part.state === 'output-denied' ||
    (part.state === 'approval-responded' && !part.approval.approved);

  return (
    <details
      open={waiting || undefined}
      className="group rounded-lg border bg-muted/40 text-sm"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-muted-foreground">
        <Wrench className="size-3.5" />
        <span className="font-mono text-xs text-foreground">{name}</span>
        <span className="ml-auto flex items-center gap-1 text-xs">
          {failed ? (
            <>
              <CircleAlert className="size-3.5 text-destructive" /> failed
            </>
          ) : waiting ? (
            <>
              <Hand className="size-3.5" /> needs approval
            </>
          ) : unanswered ? (
            <>
              <Ban className="size-3.5" /> not approved
            </>
          ) : declined ? (
            <>
              <Ban className="size-3.5" /> declined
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
        <ToolJson label="Input" value={part.input} full={waiting} />
        {part.state === 'approval-requested' && onApproval && (
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => onApproval(part.approval.id, true)}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onApproval(part.approval.id, false)}
            >
              Decline
            </Button>
          </div>
        )}
        {done && <ToolJson label="Output" value={part.output} />}
        {failed && <p className="text-xs text-destructive">{part.errorText}</p>}
      </div>
    </details>
  );
}

function ToolJson({
  label,
  value,
  full = false,
}: {
  label: string;
  value: unknown;
  full?: boolean;
}) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto rounded bg-background p-2 text-xs">
        {formatJson(value, full)}
      </pre>
    </div>
  );
}
