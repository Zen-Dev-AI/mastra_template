import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** One golden case. `covered: false` means the corpus can't answer it. */
export const GoldenItemSchema = z.discriminatedUnion('covered', [
  z.object({
    id: z.string().min(1),
    question: z.string().min(1),
    covered: z.literal(true),
    expectedSourceUrl: z.url(),
    expectedAnswer: z.string().min(1),
  }),
  z.object({
    id: z.string().min(1),
    question: z.string().min(1),
    covered: z.literal(false),
    expectedAnswer: z.string().min(1),
  }),
]);
export type GoldenItem = z.infer<typeof GoldenItemSchema>;

export const GoldenDatasetSchema = z
  .object({
    name: z.string().min(1),
    /** Bump it (and the file name) whenever items change meaning. */
    version: z.number().int().positive(),
    description: z.string(),
    /** Pages the eval ingests first, so the run doesn't depend on local state. */
    corpus: z.array(z.url()).min(1),
    items: z.array(GoldenItemSchema).min(1),
  })
  .superRefine((dataset, ctx) => {
    const ids = new Set<string>();
    for (const [index, item] of dataset.items.entries()) {
      if (ids.has(item.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'id'],
          message: `Duplicate item id "${item.id}"`,
        });
      }
      ids.add(item.id);
      if (item.covered && !dataset.corpus.includes(item.expectedSourceUrl)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'expectedSourceUrl'],
          message: `${item.expectedSourceUrl} is not in the corpus`,
        });
      }
    }
  });
export type GoldenDataset = z.infer<typeof GoldenDatasetSchema>;

/** The `groundTruth` each eval item carries into the scorers. */
export const DocsGroundTruthSchema = z.object({
  covered: z.boolean(),
  expectedSourceUrl: z.string().nullable(),
  expectedAnswer: z.string(),
});
export type DocsGroundTruth = z.infer<typeof DocsGroundTruthSchema>;

export function toGroundTruth(item: GoldenItem): DocsGroundTruth {
  return {
    covered: item.covered,
    expectedSourceUrl: item.covered ? item.expectedSourceUrl : null,
    expectedAnswer: item.expectedAnswer,
  };
}

export const DOCS_ASSISTANT_GOLDEN_V1 = new URL(
  './datasets/docs-assistant.golden.v1.json',
  import.meta.url,
);

export function loadGoldenDataset(file: URL): GoldenDataset {
  return GoldenDatasetSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}
