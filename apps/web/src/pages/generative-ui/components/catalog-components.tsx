import type {
  ComparisonTableProps,
  GenerativeUiComponentName,
  GenerativeUiElement,
  SourceCardsProps,
  StepsProps,
} from '@repo/contracts/generative-ui';
import { ExternalLink } from 'lucide-react';
import type { ComponentType } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '~/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '~/components/ui/table';

// Every value below passed the catalog's Zod schemas and is rendered as a
// React text node or an http(s) link: never as HTML.

function SourceCards({ sources }: SourceCardsProps) {
  return (
    <div data-testid="genui-source-cards" className="grid gap-3 sm:grid-cols-2">
      {sources.map((source) => (
        <Card key={source.url} className="gap-2 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-sm">
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:underline"
              >
                {source.title}
                <ExternalLink aria-hidden className="size-3" />
              </a>
            </CardTitle>
            <CardDescription className="truncate text-xs">
              {source.url}
            </CardDescription>
          </CardHeader>
          {source.excerpt && (
            <CardContent className="px-4 text-sm text-muted-foreground">
              {source.excerpt}
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}

function Steps({ title, steps }: StepsProps) {
  return (
    <Card data-testid="genui-steps" className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        <ol className="flex flex-col gap-3">
          {steps.map((step, index) => (
            <li key={`${index}-${step.title}`} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground">
                {index + 1}
              </span>
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">{step.title}</span>
                {step.detail && (
                  <span className="text-sm whitespace-pre-wrap text-muted-foreground">
                    {step.detail}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function ComparisonTable({ title, columns, rows }: ComparisonTableProps) {
  return (
    <Card data-testid="genui-comparison-table" className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              {columns.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.label}>
                <TableHead scope="row">{row.label}</TableHead>
                {row.cells.map((cell, index) => (
                  <TableCell
                    key={`${index}-${columns[index]}`}
                    className="whitespace-normal"
                  >
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/**
 * The renderer of every catalog component. Typed by the catalog's names, so
 * a component added to the catalog without a renderer fails the typecheck.
 */
const RENDERERS: {
  [Name in GenerativeUiComponentName]: ComponentType<
    Extract<GenerativeUiElement, { name: Name }>['props']
  >;
} = { SourceCards, Steps, ComparisonTable };

export function CatalogComponent({
  element,
}: {
  element: GenerativeUiElement;
}) {
  const Renderer = RENDERERS[element.name] as ComponentType<
    typeof element.props
  >;
  return <Renderer {...element.props} />;
}
