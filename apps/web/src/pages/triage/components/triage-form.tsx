import { type TriageResult, TriageInputSchema } from '@repo/contracts/mastra';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { runTriage, startReviewedTriage, workflowKeys } from '~/api/workflows';
import { FieldError } from '~/components/field-error';
import { Button } from '~/components/ui/button';
import { Card, CardContent } from '~/components/ui/card';
import { Checkbox } from '~/components/ui/checkbox';
import { Label } from '~/components/ui/label';
import { Textarea } from '~/components/ui/textarea';

const FormSchema = TriageInputSchema.extend({ review: z.boolean() });

/**
 * Sends a message to triage-request, or to reviewed-triage when "ask me" is
 * ticked. A reviewed run that is unsure suspends and appears under
 * "Waiting for you".
 */
export function TriageForm({
  onResult,
}: {
  onResult: (message: string, result: TriageResult) => void;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({ message, review }: z.infer<typeof FormSchema>) => {
      if (!review) {
        return { message, result: await runTriage(message) };
      }
      const started = await startReviewedTriage(message);
      return {
        message,
        result: started.status === 'done' ? started.result : null,
      };
    },
    onSuccess: async ({ message, result }) => {
      if (result) {
        onResult(message, result);
      } else {
        await queryClient.invalidateQueries({
          queryKey: workflowKeys.pendingTriageReviews(),
        });
      }
    },
  });

  const form = useForm({
    defaultValues: { message: '', review: true },
    validators: { onSubmit: FormSchema },
    onSubmit: async ({ value }) => {
      await mutation.mutateAsync(FormSchema.parse(value));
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
          <form.Field name="message">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="triage-message">Message</Label>
                <Textarea
                  id="triage-message"
                  name={field.name}
                  rows={3}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder="Ask a question, or paste a link to summarize"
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
                  id="triage-review"
                  checked={field.state.value}
                  onCheckedChange={(checked) =>
                    field.handleChange(checked === true)
                  }
                />
                <Label htmlFor="triage-review" className="font-normal">
                  Ask me when the route is unclear (reviewed-triage)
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
                {isSubmitting ? 'Routing…' : 'Send'}
              </Button>
            )}
          </form.Subscribe>
        </form>
      </CardContent>
    </Card>
  );
}
