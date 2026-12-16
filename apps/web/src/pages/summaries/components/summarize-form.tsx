import { PageUrlInputSchema, type PageSummary } from '@repo/contracts/mastra';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { startReview, summarizePage, workflowKeys } from '~/api/workflows';
import { FieldError } from '~/components/field-error';
import { Button } from '~/components/ui/button';
import { Card, CardContent } from '~/components/ui/card';
import { Checkbox } from '~/components/ui/checkbox';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';

const FormSchema = PageUrlInputSchema.extend({ review: z.boolean() });

/**
 * Runs page-summary, or reviewed-page-summary when review is ticked. A
 * reviewed run suspends and shows up under "Waiting for your review".
 */
export function SummarizeForm({
  onSummary,
}: {
  onSummary: (summary: PageSummary) => void;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({ url, review }: z.infer<typeof FormSchema>) => {
      if (review) {
        await startReview(url);
        return null;
      }
      return summarizePage(url);
    },
    onSuccess: async (summary) => {
      if (summary) {
        onSummary(summary);
      } else {
        await queryClient.invalidateQueries({
          queryKey: workflowKeys.pendingReviews(),
        });
      }
    },
  });

  const form = useForm({
    defaultValues: { url: '', review: true },
    validators: { onSubmit: FormSchema },
    onSubmit: async ({ value }) => {
      await mutation.mutateAsync(value);
      form.reset();
    },
  });

  return (
    <Card>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="url">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="summary-url">Page URL</Label>
                <Input
                  id="summary-url"
                  name={field.name}
                  type="url"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="https://mastra.ai/docs/agents/overview"
                  aria-invalid={field.state.meta.errors.length > 0}
                />
                <FieldError errors={field.state.meta.errors} />
              </div>
            )}
          </form.Field>

          <form.Field name="review">
            {(field) => (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="summary-review"
                  checked={field.state.value}
                  onCheckedChange={(checked) =>
                    field.handleChange(checked === true)
                  }
                />
                <Label htmlFor="summary-review" className="font-normal">
                  Let me review the summary before it becomes a note
                </Label>
              </div>
            )}
          </form.Field>

          {mutation.error && (
            <p role="alert" className="text-sm text-destructive">
              {mutation.error.message}
            </p>
          )}

          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(isSubmitting) => (
              <Button
                type="submit"
                className="self-end"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Summarizing…' : 'Summarize'}
              </Button>
            )}
          </form.Subscribe>
        </form>
      </CardContent>
    </Card>
  );
}
