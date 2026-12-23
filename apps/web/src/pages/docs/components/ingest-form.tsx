import {
  type IngestPagesResult,
  IngestPagesInputSchema,
} from '@repo/contracts/mastra';
import { useForm } from '@tanstack/react-form';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { ingestPages } from '~/api/workflows';
import { FieldError } from '~/components/field-error';
import { Button } from '~/components/ui/button';
import { Card, CardContent } from '~/components/ui/card';
import { Label } from '~/components/ui/label';
import { Textarea } from '~/components/ui/textarea';

const urlsSchema = IngestPagesInputSchema.shape.urls;

/**
 * One URL per line, checked with the workflow's own input contract. Every
 * problem is reported on `urls` itself: the contract reports a bad URL at
 * `urls[0]`, which is no field of this form, so TanStack Form would neither
 * show that error nor clear it, and would refuse every later submit.
 */
const FormSchema = z.object({
  urls: z.string().transform((text, ctx) => {
    const entries = text.split(/\s+/).filter(Boolean);
    const parsed = urlsSchema.safeParse(entries);
    if (parsed.success) {
      return parsed.data;
    }
    for (const issue of parsed.error.issues) {
      const index = issue.path[0];
      ctx.addIssue({
        code: 'custom',
        message:
          typeof index === 'number'
            ? `“${entries[index]}” isn’t a full URL (it should start with https://).`
            : issue.message,
      });
    }
    return z.NEVER;
  }),
});

/** Runs the ingest-pages workflow: fetch, chunk, embed and store each URL. */
export function IngestForm() {
  const mutation = useMutation({ mutationFn: ingestPages });

  const form = useForm({
    defaultValues: { urls: '' },
    validators: { onSubmit: FormSchema },
    onSubmit: async ({ value }) => {
      await mutation.mutateAsync(FormSchema.parse(value).urls);
      form.reset();
    },
  });

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <form.Field name="urls">
            {(field) => (
              <div className="grid gap-2">
                <Label htmlFor="ingest-urls">
                  Pages to add (one URL per line)
                </Label>
                <Textarea
                  id="ingest-urls"
                  name={field.name}
                  rows={3}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  placeholder={'https://mastra.ai/docs/workflows/control-flow'}
                  aria-invalid={field.state.meta.errors.length > 0}
                />
                <FieldError errors={field.state.meta.errors} />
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
                {isSubmitting ? 'Adding pages…' : 'Add to knowledge base'}
              </Button>
            )}
          </form.Subscribe>
        </form>

        {mutation.data && <IngestSummary result={mutation.data} />}
      </CardContent>
    </Card>
  );
}

function IngestSummary({ result }: { result: IngestPagesResult }) {
  return (
    <div
      data-testid="ingest-result"
      className="rounded-lg bg-muted/60 p-3 text-sm"
    >
      <p className="font-medium">
        Stored {result.totalChunks} chunks from {result.pages.length}{' '}
        {result.pages.length === 1 ? 'page' : 'pages'}.
      </p>
      <ul className="mt-2 space-y-1 text-muted-foreground">
        {result.pages.map((page) => (
          <li key={page.url} className="break-all">
            {page.title ?? page.url}: {page.chunks} chunks
          </li>
        ))}
      </ul>
    </div>
  );
}
