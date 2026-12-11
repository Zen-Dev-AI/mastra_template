import { describe, expect, it } from 'vitest';
import {
  DOCS_ASSISTANT_GOLDEN_V1,
  GoldenDatasetSchema,
  loadGoldenDataset,
  toGroundTruth,
} from './golden-dataset';

const base = {
  name: 'test',
  version: 1,
  description: '',
  corpus: ['https://a.test/x'],
};

describe('golden dataset', () => {
  it('loads the checked-in v1 dataset', () => {
    const dataset = loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1);
    expect(dataset.version).toBe(1);
    expect(dataset.items.some((item) => !item.covered)).toBe(true);
  });

  it('rejects duplicate item ids', () => {
    const item = {
      id: 'a',
      question: 'q',
      covered: false,
      expectedAnswer: 'not covered',
    };
    expect(
      GoldenDatasetSchema.safeParse({ ...base, items: [item, item] }).success,
    ).toBe(false);
  });

  it('rejects an expected source outside the corpus', () => {
    const result = GoldenDatasetSchema.safeParse({
      ...base,
      items: [
        {
          id: 'a',
          question: 'q',
          covered: true,
          expectedSourceUrl: 'https://b.test/y',
          expectedAnswer: 'a',
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('turns an item into ground truth', () => {
    expect(
      toGroundTruth({
        id: 'a',
        question: 'q',
        covered: false,
        expectedAnswer: 'not covered',
      }),
    ).toEqual({
      covered: false,
      expectedSourceUrl: null,
      expectedAnswer: 'not covered',
    });
  });
});
