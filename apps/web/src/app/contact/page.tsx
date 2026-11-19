import type { Metadata } from 'next';
import { PageHero, Section } from '@/components/sections';
import { site } from '@/site';

export const metadata: Metadata = { title: 'Contact' };

const channels = [
  {
    title: 'Sales and partnerships',
    text: 'Planning a production rollout or need enterprise features? Tell us about your apps and users.',
    action: {
      label: site.contactEmail,
      href: `mailto:${site.contactEmail}?subject=AuthaaS%20inquiry`,
    },
  },
  {
    title: 'Developer help',
    text: 'Most answers are in the documentation, including integration guides and error codes.',
    action: { label: 'Read the docs', href: '/docs/' },
  },
  {
    title: 'Security',
    text: 'Found a vulnerability? Report it privately so we can fix it before it is public.',
    action: { label: site.securityEmail, href: `mailto:${site.securityEmail}` },
  },
];

export default function Contact() {
  return (
    <>
      <PageHero
        eyebrow="Contact"
        title="Talk to the AuthaaS team"
        lead="We read every message. Include your organization name and, for technical issues, the request ID from the error response."
      />
      <Section className="py-14">
        <div className="grid gap-6 md:grid-cols-3">
          {channels.map((c) => (
            <div key={c.title} className="flex flex-col rounded-2xl border border-slate-200 p-6">
              <h2 className="text-lg font-semibold text-slate-900">{c.title}</h2>
              <p className="mt-2 flex-1 leading-relaxed text-slate-600">{c.text}</p>
              <a href={c.action.href} className="mt-5 font-medium text-blue-600 hover:underline">
                {c.action.label} →
              </a>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}
