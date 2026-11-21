/** Static rendering of the management API's OpenAPI document (server components only). */
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import {
  resolve,
  roleLabel,
  stepUpLabel,
  tagHref,
  type Endpoint,
  type JsonSchema,
} from '@/lib/openapi';

/** Text with `code` spans, as written in the document's descriptions. */
export function Inline({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(`[^`]+`)/)
        .map((part, i) =>
          part.startsWith('`') && part.endsWith('`') ? (
            <code key={i}>{part.slice(1, -1)}</code>
          ) : (
            <Fragment key={i}>{part}</Fragment>
          ),
        )}
    </>
  );
}

const METHOD_STYLE: Record<string, string> = {
  get: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  post: 'bg-blue-50 text-blue-800 ring-blue-200',
  patch: 'bg-amber-50 text-amber-900 ring-amber-200',
  put: 'bg-amber-50 text-amber-900 ring-amber-200',
  delete: 'bg-rose-50 text-rose-800 ring-rose-200',
};

export function Method({ method }: { method: string }) {
  return (
    <span
      className={`inline-block w-16 shrink-0 rounded-md py-0.5 text-center font-mono text-xs font-semibold uppercase ring-1 ring-inset ${METHOD_STYLE[method] ?? ''}`}
    >
      {method}
    </span>
  );
}

/** Endpoints as compact rows linking to their sections. */
export function EndpointList({ items, showTag = false }: { items: Endpoint[]; showTag?: boolean }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Endpoint</th>
          <th>Role</th>
          <th>Step-up</th>
        </tr>
      </thead>
      <tbody>
        {items.map((e) => (
          <tr key={`${e.method} ${e.path}`}>
            <td>
              <Link
                href={`${showTag ? tagHref(e.tags[0]!) : ''}#${e.anchor}`}
                className="not-prose flex items-start gap-2 no-underline"
              >
                <Method method={e.method} />
                <span className="flex flex-col">
                  <code className="text-[13px] break-all text-slate-900">{e.path}</code>
                  <span className="text-sm text-slate-600">{e.summary}</span>
                </span>
              </Link>
            </td>
            <td className="text-sm whitespace-nowrap">{roleLabel(e)}</td>
            <td className="text-sm">
              {e['x-step-up'] === 'never'
                ? 'No'
                : e['x-step-up'] === 'always'
                  ? 'Yes'
                  : 'Sometimes'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── Schemas ─────────────────────────────────────────────────────────────────

interface Row {
  name: string;
  type: string;
  required: boolean;
  notes: ReactNode[];
}

const nonNull = (s: JsonSchema) =>
  s.anyOf?.find((x) => x.type !== 'null') ?? {
    ...s,
    type: [s.type].flat().find((t) => t !== 'null'),
  };
const isNullable = (s: JsonSchema) =>
  Boolean(s.anyOf?.some((x) => x.type === 'null')) || [s.type].flat().includes('null');

function typeLabel(input: JsonSchema): string {
  const { name, schema } = resolve(input);
  if (isNullable(schema)) return `${typeLabel(nonNull(schema))} | null`;
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (schema.oneOf) return name ?? 'one of';
  const type = [schema.type].flat()[0];
  if (type === 'array') return `${schema.items ? typeLabel(schema.items) : 'unknown'}[]`;
  if (type === 'object') return name ?? 'object';
  if (!type) return 'any';
  return schema.format ? `${type} (${schema.format})` : type;
}

function notesFor(input: JsonSchema): ReactNode[] {
  // Keywords next to a $ref (default, description) apply on top of the referenced schema.
  const { $ref: _ref, ...local } = input;
  const raw = { ...resolve(input).schema, ...local };
  const s = isNullable(raw) ? { ...resolve(nonNull(raw)).schema, default: raw.default } : raw;
  const description = raw.description ?? s.description;
  const notes: ReactNode[] = [];
  const range = (min?: number, max?: number, unit = '') =>
    min !== undefined && max !== undefined
      ? `${min}–${max}${unit}`
      : min !== undefined
        ? `at least ${min}${unit}`
        : max !== undefined
          ? `at most ${max}${unit}`
          : null;
  const len = range(s.minLength, s.maxLength, ' characters');
  if (len) notes.push(len);
  const items = range(s.minItems, s.maxItems, ' items');
  if (items) notes.push(items);
  const itemSchema = s.items && resolve(s.items).schema;
  const itemLen = itemSchema && range(itemSchema.minLength, itemSchema.maxLength, ' characters');
  if (itemLen) notes.push(`each ${itemLen}`);
  if (s.default !== undefined)
    notes.push(
      <>
        default <code>{JSON.stringify(s.default)}</code>
      </>,
    );
  if (s.pattern && s.format !== 'email')
    notes.push(
      <>
        pattern <code className="break-all">{s.pattern}</code>
      </>,
    );
  if (description) notes.push(<Inline text={description} />);
  return notes;
}

function rows(input: JsonSchema, prefix = '', depth = 0): Row[] {
  const { schema } = resolve(input);
  const props = schema.properties ?? {};
  return Object.entries(props).flatMap(([key, prop]) => {
    const name = `${prefix}${key}`;
    const row: Row = {
      name,
      type: typeLabel(prop),
      required: schema.required?.includes(key) ?? false,
      notes: notesFor(prop),
    };
    const target = resolve(nonNull(resolve(prop).schema)).schema;
    const inner =
      depth < 3 && target.properties
        ? rows(target, `${name}.`, depth + 1)
        : depth < 3 && target.items && resolve(target.items).schema.properties
          ? rows(target.items, `${name}[].`, depth + 1)
          : [];
    return [row, ...inner];
  });
}

function FieldTable({ schema }: { schema: JsonSchema }) {
  const list = rows(schema);
  if (!list.length) return <p className="text-sm text-slate-600">No fields.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Field</th>
          <th>Type</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        {list.map((r) => (
          <tr key={r.name}>
            <td className="align-top">
              <code className="whitespace-nowrap">{r.name}</code>
              {r.required && <span className="ml-1.5 text-xs text-rose-700">required</span>}
            </td>
            <td className="align-top font-mono text-[13px]">{r.type}</td>
            <td className="align-top text-sm">
              {r.notes.map((n, i) => (
                <Fragment key={i}>
                  {i > 0 && '; '}
                  {n}
                </Fragment>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A request or response body: an object, an array of objects, or one of several objects. */
export function SchemaView({ schema }: { schema: JsonSchema }) {
  const { name, schema: s } = resolve(schema);
  const label = name && <code className="text-xs text-slate-500">{name}</code>;
  if (s.oneOf) {
    return (
      <>
        {s.description && (
          <p>
            <Inline text={s.description} />
          </p>
        )}
        <p>
          {label} One of (by <code>type</code>):
        </p>
        {s.oneOf.map((variant, i) => {
          const v = resolve(variant).schema;
          const disc = v.properties?.type && resolve(v.properties.type).schema;
          const values = disc?.const !== undefined ? [disc.const] : (disc?.enum ?? []);
          return (
            <div key={i}>
              <p className="mb-0 text-sm font-medium">
                <code>type</code>: {values.map((x) => JSON.stringify(x)).join(' | ')}
              </p>
              <FieldTable schema={variant} />
            </div>
          );
        })}
      </>
    );
  }
  if ([s.type].flat()[0] === 'array' && s.items) {
    return (
      <>
        <p className="text-sm">
          Array of <code>{typeLabel(s.items)}</code>:
        </p>
        <FieldTable schema={s.items} />
      </>
    );
  }
  return (
    <>
      {s.description && (
        <p>
          <Inline text={s.description} />
        </p>
      )}
      <FieldTable schema={schema} />
    </>
  );
}

// ─── One endpoint ────────────────────────────────────────────────────────────

export function EndpointSection({ e }: { e: Endpoint }) {
  const success = Object.entries(e.responses).find(([status]) => Number(status) < 300);
  const body = e.requestBody?.content['application/json'].schema;
  const result = success?.[1].content?.['application/json'].schema;
  const errorCodes = Object.entries(e.responses).flatMap(([status, r]) =>
    (r['x-error-codes'] ?? []).map((c) => ({ status, ...c })),
  );
  return (
    <section className="mt-14 border-t border-slate-200 pt-2 first:mt-8">
      <h2 id={e.anchor}>{e.summary}</h2>
      <div className="not-prose flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <Method method={e.method} />
        <code className="font-mono text-sm break-all text-slate-900">{e.path}</code>
      </div>
      <p>
        <Inline text={e.description} />
      </p>
      <dl className="not-prose grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-[15px]">
        <dt className="text-slate-500">Required role</dt>
        <dd>{roleLabel(e)}</dd>
        <dt className="text-slate-500">Step-up</dt>
        <dd>
          <Inline text={stepUpLabel(e)} />
        </dd>
        <dt className="text-slate-500">Rate limited</dt>
        <dd>{e['x-rate-limited'] ? 'Yes (429 rate_limited)' : 'No'}</dd>
      </dl>

      {e.parameters.length > 0 && (
        <>
          <h3 id={`${e.anchor}-parameters`}>Parameters</h3>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>In</th>
                <th>Type</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {e.parameters.map((p) => (
                <tr key={p.name}>
                  <td>
                    <code>{p.name}</code>
                    {p.required && <span className="ml-1.5 text-xs text-rose-700">required</span>}
                  </td>
                  <td>{p.in}</td>
                  <td className="font-mono text-[13px]">{typeLabel(p.schema)}</td>
                  <td className="text-sm">{p.description && <Inline text={p.description} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {body && (
        <>
          <h3 id={`${e.anchor}-request`}>Request body</h3>
          <SchemaView schema={body} />
        </>
      )}

      {success && (
        <>
          <h3 id={`${e.anchor}-response`}>
            Response <code>{success[0]}</code>
          </h3>
          {result ? <SchemaView schema={result} /> : <p>{success[1].description}: no body.</p>}
        </>
      )}

      <h3 id={`${e.anchor}-errors`}>Errors</h3>
      <table>
        <thead>
          <tr>
            <th>HTTP</th>
            <th>Code</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {errorCodes.map((c) => (
            <tr key={`${c.status} ${c.code}`}>
              <td>{c.status}</td>
              <td>
                <code>{c.code}</code>
              </td>
              <td className="text-sm">
                <Inline text={c.description} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
