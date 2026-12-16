import type { Processor, ProcessInputStepArgs } from '@mastra/core/processors';
import { estimateModelCost } from '@mastra/observability';

type CostInput = Parameters<typeof estimateModelCost>[0];

/** The parts of a finished model step this guard reads. */
export interface PricedStep {
  usage?: CostInput['usage'];
  providerMetadata?: CostInput['providerMetadata'];
  response?: { modelId?: string };
}

export interface RunSpend {
  /** Estimated USD spent by the steps so far. */
  cost: number;
  /** True when a step had no price, so `cost` is a lower bound. */
  partial: boolean;
}

/**
 * Estimated cost of the run's model steps so far, priced with Mastra's own
 * price table (the one its cost metrics use). `model` is "provider/model";
 * a step's reported model id wins when it has one.
 */
export function runSpend(
  steps: ReadonlyArray<PricedStep>,
  model: string,
): RunSpend {
  const [provider = '', fallbackModelId = ''] = model.split('/');
  let cost = 0;
  let partial = false;
  for (const step of steps) {
    if (!step.usage) {
      continue;
    }
    const estimate = estimateModelCost({
      provider,
      model: step.response?.modelId ?? fallbackModelId,
      usage: step.usage,
      providerMetadata: step.providerMetadata,
    });
    if (!estimate) {
      partial = true;
      continue;
    }
    cost += estimate.totalCost;
    partial ||= estimate.partial;
  }
  return { cost, partial };
}

const usd = (value: number) => `$${value.toFixed(6)}`;

/**
 * Stops the run before the next model call once its estimated cost reaches
 * the cap. It sums the run's own step usage, so the check is exact for the
 * agent's calls and needs no stored metrics. Guard model calls (the
 * detectors) are not included.
 */
export class CapRunSpend implements Processor<'cap-run-spend'> {
  readonly id = 'cap-run-spend';
  readonly name = 'Cap run spend';

  constructor(
    private readonly maxCostUsd: number,
    /** The agent's model, "provider/model", for pricing. */
    private readonly model: string,
  ) {}

  processInputStep({ steps, abort }: ProcessInputStepArgs) {
    const spend = runSpend(steps as ReadonlyArray<PricedStep>, this.model);
    if (spend.cost >= this.maxCostUsd) {
      abort(
        `Stopped: this answer reached its spend cap (${usd(spend.cost)} of ${usd(this.maxCostUsd)}).`,
        { metadata: { ...spend, maxCostUsd: this.maxCostUsd } },
      );
    }
  }
}
