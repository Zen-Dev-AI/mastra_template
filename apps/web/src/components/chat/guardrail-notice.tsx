import type { GuardrailTripwire } from '@repo/contracts/mastra';

/** Shown in place of an answer when a guardrail stopped the agent. */
export function GuardrailNotice({ tripwire }: { tripwire: GuardrailTripwire }) {
  return (
    <div
      role="status"
      data-testid="guardrail-notice"
      className="max-w-[85%] rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
    >
      <p className="font-medium text-destructive">
        Stopped by a guardrail
        {tripwire.processorId ? (
          <code className="ml-2 text-xs font-normal text-muted-foreground">
            {tripwire.processorId}
          </code>
        ) : null}
      </p>
      <p className="mt-1 text-muted-foreground">{tripwire.reason}</p>
    </div>
  );
}
