import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EndpointList, EndpointSection } from '@/components/openapi';
import { ALL_DOCS } from '@/docs-nav';
import { endpointsFor, spec, tagHref } from '@/lib/openapi';

export const dynamicParams = false;

export function generateStaticParams() {
  // The sidebar lists these pages by hand: fail the build when the document gains a resource.
  for (const t of spec.tags) {
    if (!ALL_DOCS.some((d) => d.href === tagHref(t.name)))
      throw new Error(`docs-nav.ts has no entry for ${tagHref(t.name)}`);
  }
  return spec.tags.map((t) => ({ tag: t.name }));
}

const find = (tag: string) => spec.tags.find((t) => t.name === tag);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tag: string }>;
}): Promise<Metadata> {
  const t = find((await params).tag);
  return { title: t ? `${t['x-displayName']}: Management API` : 'Management API' };
}

export default async function ManagementApiTagPage({
  params,
}: {
  params: Promise<{ tag: string }>;
}) {
  const t = find((await params).tag);
  if (!t) notFound();
  const items = endpointsFor(t.name);
  return (
    <>
      <p className="not-prose text-sm text-slate-500">
        <Link href="/docs/reference/management-api/" className="hover:text-blue-700">
          Management API
        </Link>
      </p>
      <h1>{t['x-displayName']}</h1>
      <p>{t.description}</p>
      <EndpointList items={items} />
      {items.map((e) => (
        <EndpointSection key={`${e.method} ${e.path}`} e={e} />
      ))}
    </>
  );
}
