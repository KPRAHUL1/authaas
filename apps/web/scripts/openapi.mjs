#!/usr/bin/env node
/**
 * Generates the OpenAPI 3.1 document of the management API (public/openapi/management-api.json).
 *
 * Nothing here is a second copy of the API:
 * - routes, HTTP status, minimum role, step-up, rate limits and the request schema are read
 *   from the Nest controllers in apps/api/src/modules/management
 * - request bodies are converted from the zod schemas in @authaas/shared (z.toJSONSchema)
 * Only prose and response shapes live here, keyed by route; a route without an entry (or an
 * entry without a route) fails the script, so the document cannot silently drift.
 *
 * Usage:  node scripts/openapi.mjs           write the document
 *         node scripts/openapi.mjs --check   exit 1 if the committed document is stale (CI)
 * Needs @authaas/shared built (pnpm turbo run build --filter=@authaas/web...).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as shared from '@authaas/shared';
import { z } from 'zod';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..', '..');
const CONTROLLERS = join(repo, 'apps/api/src/modules/management');
const OUT = join(root, 'public/openapi/management-api.json');

// ─── Routes, read from the controllers ───────────────────────────────────────

/** Controller class -> tag (one docs page per tag). */
const TAGS = {
  MeController: 'me',
  OrganizationsController: 'organizations',
  ApplicationsController: 'applications',
  DomainsController: 'domains',
  TeamController: 'team',
  InvitationsController: 'team',
  OrgUsersController: 'organizations',
  WebhooksController: 'organizations',
  RiskController: 'organizations',
};
/** operationId is `tag.method`: a suffix for controllers whose method names collide in a tag. */
const OPERATION_SUFFIX = {
  OrgUsersController: 'User',
  WebhooksController: 'Webhook',
  RiskController: 'RiskEvent',
};
const TAG_INFO = [
  {
    name: 'me',
    'x-displayName': 'Current user',
    description:
      'The signed-in user: profile, passkeys, recovery methods, recovery codes, consents, sessions, data export and account deletion.',
  },
  {
    name: 'organizations',
    'x-displayName': 'Organizations',
    description:
      'Create, rename, export and delete organizations; search, sign out, block and remove their end users; read the audit log.',
  },
  {
    name: 'applications',
    'x-displayName': 'Applications',
    description: 'OIDC clients (web, single-page, native) and API resources of an organization.',
  },
  {
    name: 'domains',
    'x-displayName': 'Domains',
    description:
      'DNS-verified domains of an organization, required for https API identifiers (ADR 0009).',
  },
  {
    name: 'team',
    'x-displayName': 'Members and invitations',
    description: 'Organization members, their roles, and email invitations.',
  },
];

const decorator = (src, name) =>
  [...src.matchAll(new RegExp(`@${name}\\(([^)]*)\\)`, 'g'))].map((m) => m[1].trim());
const str = (arg) => arg?.match(/^'([^']*)'$/)?.[1] ?? '';

function readRoutes() {
  const routes = [];
  const files = readdirSync(CONTROLLERS).filter((f) => f.endsWith('controllers.ts'));
  for (const file of files) {
    const src = readFileSync(join(CONTROLLERS, file), 'utf8');
    // Each controller: decorators, `export class Name`, body up to the next controller.
    const classes = [...src.matchAll(/@Controller\('([^']*)'\)([\s\S]*?)export class (\w+)/g)];
    classes.forEach((c, i) => {
      const [, base, classDecorators, className] = c;
      const body = src.slice(c.index + c[0].length, classes[i + 1]?.index ?? src.length);
      if (!(className in TAGS)) throw new Error(`${file}: no tag for ${className} (TAGS)`);
      const classGuards = decorator(classDecorators, 'UseGuards').join(',');
      // A route: a run of decorators containing an HTTP verb, then the method. Parameters may
      // contain one level of parentheses (`@Req() req`).
      const methods = [
        ...body.matchAll(
          /((?:[ \t]*@\w+\([^)]*\)[ \t]*\n)+)[ \t]*(?:async\s+)?(\w+)\(((?:[^()]|\([^()]*\))*)\)[^{]*\{/g,
        ),
      ].filter((m) => /@(Get|Post|Patch|Put|Delete)\(/.test(m[1]));
      // Private helpers: a route calling `this.helper(` gets the helper's checks too.
      const privates = [...body.matchAll(/^[ \t]*private\s+(?:async\s+)?(\w+)\(/gm)];
      const bounds = [...methods, ...privates].map((x) => x.index).sort((a, b) => a - b);
      const until = (from) => bounds.find((b) => b > from) ?? body.length;
      const helpers = Object.fromEntries(
        privates.map((p) => [p[1], body.slice(p.index, until(p.index))]),
      );
      const calls = (line, needle) =>
        line.includes(needle) ||
        [...line.matchAll(/this\.(\w+)\(/g)].some(([, h]) => helpers[h]?.includes(needle));

      // Step-up: `this.stepUp.require(...)` in the handler (or a helper it calls); "conditional"
      // when inside an `if`.
      const stepUpOf = (code) => {
        const lines = code.split('\n');
        const line = lines.find((l) => calls(l, 'stepUp.require('));
        if (!line) return 'never';
        const first = lines.find((l) => l.trim());
        const indent = (l) => l.match(/^\s*/)[0].length;
        if (/\bif\s*\(/.test(line) || indent(line) > indent(first)) return 'conditional';
        if (line.includes('stepUp.require(')) return 'always';
        const helper = [...line.matchAll(/this\.(\w+)\(/g)].find(([, h]) =>
          helpers[h]?.includes('stepUp.require('),
        )[1];
        return stepUpOf(helpers[helper].replace(/^[^{]*\{/, ''));
      };

      methods.forEach((m) => {
        const decorators = m[1];
        const start = m.index + m[0].length;
        const code = body.slice(start, until(m.index));
        const [, verb, arg] = decorators.match(/@(Get|Post|Patch|Put|Delete)\(([^)]*)\)/);
        const path = `/${[base, str(arg)].filter(Boolean).join('/')}`.replace(/:(\w+)/g, '{$1}');
        const method = verb.toLowerCase();
        const guards = `${classGuards},${decorator(decorators, 'UseGuards').join(',')}`;
        const httpCode = decorator(decorators, 'HttpCode')[0];

        routes.push({
          key: `${verb.toUpperCase()} ${path}`,
          source: `${relative(repo, join(CONTROLLERS, file)).replace(/\\/g, '/')} ${className}.${m[2]}`,
          tag: TAGS[className],
          operation: `${m[2]}${OPERATION_SUFFIX[className] ?? ''}`,
          method,
          path,
          status: Number(httpCode ?? (method === 'post' ? 201 : 200)),
          role: str(decorator(decorators, 'RequireRole')[0]) || null,
          orgScoped: guards.includes('OrgMemberGuard'),
          stepUp: stepUpOf(code),
          rateLimited: code.split('\n').some((l) => calls(l, 'limiter.consume(')),
          body: code.match(/parse\((\w+),\s*body\b/)?.[1] ?? null,
          // Named `@Query('x')` parameters, or the whole query parsed with a shared schema.
          query: [...m[3].matchAll(/@Query\('(\w+)'\)/g)].map((q) => q[1]),
          querySchema: code.match(/parse\((\w+),\s*query\b/)?.[1] ?? null,
          params: [...path.matchAll(/\{(\w+)\}/g)].map((p) => p[1]),
        });
      });
    });
  }
  return routes;
}

// ─── Response shapes (zod, converted like the requests) ──────────────────────

const id = () => z.string().meta({ format: 'uuid' });
const date = () => z.string().meta({ format: 'date-time' });
const role = shared.memberRoleSchema;
const outcome = z.enum(['SUCCESS', 'FAILURE', 'DENIED']);
const personal = (s) =>
  s.optional().meta({ description: 'Present only for ADMIN and OWNER: personal data.' });

const R = {
  Membership: z.object({
    role,
    organization: z.object({ id: id(), name: z.string(), slug: z.string() }),
  }),
  Me: z.object({
    id: id(),
    displayName: z.string().nullable(),
    createdAt: date(),
    memberships: z.array(z.lazy(() => R.Membership)),
  }),
  StepUpStatus: z.object({
    verifiedUntil: date().nullable().meta({
      description: 'End of the current step-up window for this portal session, or null.',
    }),
  }),
  StepUpStarted: z.object({
    url: z.string().meta({ format: 'uri', description: 'Send the browser here (auth domain).' }),
  }),
  Passkey: z.object({
    id: id(),
    label: z.string(),
    deviceType: z.enum(['singleDevice', 'multiDevice']),
    backedUp: z.boolean(),
    createdAt: date(),
    lastUsedAt: date().nullable(),
  }),
  Contact: z.object({
    id: id(),
    type: shared.contactTypeSchema,
    value: z.string().meta({ description: 'Lower-cased email or E.164 phone number.' }),
    verifiedAt: date(),
  }),
  Sent: z.object({ sent: z.literal(true) }),
  RecoveryCodeStatus: z.object({
    remaining: z.number().int(),
    generatedAt: date().nullable(),
  }),
  RecoveryCodes: z.object({
    codes: z.array(z.string()).meta({ description: 'Ten codes, shown only in this response.' }),
  }),
  Consent: z.object({
    clientId: z.string(),
    application: z.string(),
    organization: z.string(),
    scopes: z.array(z.string()),
    grantedAt: date(),
    updatedAt: date(),
  }),
  Session: z.object({
    id: z.string().meta({ description: 'The session’s uid (never the session cookie’s value).' }),
    current: z.boolean().meta({ description: 'The session this portal sign-in belongs to.' }),
    signedInAt: date().nullable(),
    lastActiveAt: date()
      .nullable()
      .meta({ description: 'Last authorization or token issued through it; else `signedInAt`.' }),
    expiresAt: date(),
    userAgent: z.string().nullable().meta({ description: 'Browser that last used the session.' }),
    ip: z.string().nullable(),
    applications: z.array(z.string()).meta({ description: 'Names of the apps signed in.' }),
  }),
  SessionsSignedOut: z.object({
    revoked: z
      .number()
      .int()
      .meta({ description: 'Records deleted: sessions, grants, tokens and codes.' }),
  }),
  Organization: z.object({ id: id(), name: z.string(), slug: z.string(), createdAt: date() }),
  OrganizationWithRole: z.object({
    id: id(),
    name: z.string(),
    slug: z.string(),
    role,
    createdAt: date(),
  }),
  OrganizationUser: z.object({
    subject: z.string().meta({ description: "Pairwise `sub` in this organization's apps." }),
    firstSeenAt: date(),
    lastSeenAt: date(),
    blockedAt: date()
      .nullable()
      .meta({ description: 'Set while the organization blocks the user.' }),
    email: z.string().nullable().meta({
      description:
        'The email the apps receive (first verified), only while the user consents to `email` for one of the organization’s apps.',
    }),
  }),
  OrganizationUserPage: z.object({
    users: z.array(z.lazy(() => R.OrganizationUser)),
    nextOffset: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Pass as `offset` for the next page; null on the last page.' }),
  }),
  UserRevoked: z.object({
    revokedGrants: z
      .number()
      .int()
      .meta({ description: 'Grants deleted, each with its tokens and codes.' }),
  }),
  AuditEvent: z.object({
    id: id(),
    occurredAt: date(),
    action: z.string().meta({ description: 'For example application.created, domain.verified.' }),
    outcome,
    targetType: z.string().nullable(),
    targetId: z.string().nullable(),
    ip: z
      .string()
      .nullable()
      .optional()
      .meta({ description: 'Present only for ADMIN and OWNER: IP addresses are personal data.' }),
  }),
  Application: z.object({
    id: id(),
    name: z.string(),
    type: shared.applicationTypeSchema,
    environment: shared.environmentSchema,
    status: z.enum(['ACTIVE', 'DISABLED']),
    clientId: z.string(),
    identifier: z.string().nullable().meta({ description: 'API resources only: the `aud`.' }),
    hasSecret: z.boolean(),
    secretRotatedAt: date().nullable(),
    redirectUris: z.array(z.string()),
    postLogoutRedirectUris: z.array(z.string()),
    allowedOrigins: z.array(z.string()),
    scopes: z.array(z.string()),
    createdAt: date(),
    updatedAt: date(),
  }),
  WebhookEndpoint: z.object({
    id: id(),
    organizationId: id(),
    url: z.string(),
    description: z.string().nullable(),
    events: z.array(shared.webhookEventSchema),
    status: z.enum(['ACTIVE', 'DISABLED']),
    createdAt: date(),
    updatedAt: date(),
  }),
  WebhookSecret: z.object({
    secret: z.string().meta({ description: 'Signing secret (`whsec_...`), shown once.' }),
  }),
  WebhookDelivery: z.object({
    id: id(),
    endpointId: id(),
    event: z.string(),
    payload: z.record(z.string(), z.unknown()),
    status: z.enum(['PENDING', 'DELIVERED', 'FAILED']),
    attempts: z.number().int(),
    responseCode: z.number().int().nullable(),
    errorMessage: z.string().nullable(),
    deliveredAt: date().nullable(),
    createdAt: date(),
  }),
  RiskEvent: z.object({
    id: id(),
    subject: z.string().nullable(),
    clientId: z.string().nullable(),
    score: z.number().int(),
    level: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    action: z.enum(['ALLOW', 'STEP_UP', 'REVIEW']),
    status: z.enum(['OPEN', 'RESOLVED']),
    signals: z.array(z.unknown()),
    ip: z.string().nullable(),
    country: z.string().nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    userAgent: z.string().nullable(),
    resolvedNote: z.string().nullable(),
    resolvedAt: date().nullable(),
    createdAt: date(),
  }),
  TrySignInResult: z.object({
    claims: z
      .record(z.string(), z.unknown())
      .meta({ description: 'Claims the app would receive.' }),
    scopes: z.array(z.string()),
  }),
  Domain: z.object({
    id: id(),
    domain: z.string(),
    verifiedAt: date().nullable(),
    createdAt: date(),
    record: z.object({ type: z.literal('TXT'), name: z.string(), value: z.string() }).meta({
      description: 'The DNS record to publish before verifying.',
    }),
  }),
  Member: z.object({
    id: id().meta({ description: 'Membership id (used in /members/{id}).' }),
    userId: id(),
    displayName: z.string().nullable(),
    email: z.string().nullable(),
    role,
    joinedAt: date(),
  }),
  MemberRoleChanged: z.object({ id: id(), role }),
  Invitation: z.object({ id: id(), email: z.string(), role, expiresAt: date(), createdAt: date() }),
  InvitationCreated: z.object({ id: id(), email: z.string(), role, expiresAt: date() }),
  InvitationAccepted: z.object({
    organization: z.object({ id: id(), name: z.string() }),
    role,
  }),
  Error: z.object({
    error: z.object({
      code: z.enum(Object.values(shared.ErrorCodes)).meta({
        description: 'Stable, machine-readable; safe to branch on.',
      }),
      message: z.string().meta({ description: 'Safe to show to users.' }),
      requestId: z.string().optional(),
      details: z.unknown().optional().meta({
        description:
          'validation_failed: field errors. last_owner: `organizations`, the names of the organizations the user is the only owner of.',
      }),
    }),
  }),
};
R.ApplicationWithSecret = R.Application.extend({
  clientSecret: z.string().nullable().meta({
    description: 'WEB and M2M apps only. Shown once: only its hash is stored.',
  }),
});
R.WebhookEndpointWithSecret = R.WebhookEndpoint.extend({
  secret: z.string().meta({
    description: 'HMAC-SHA256 signing secret (`whsec_...`), shown once.',
  }),
});
R.RiskEventPage = z.object({
  items: z.array(R.RiskEvent),
  total: z.number().int(),
});
R.OrganizationUserDetail = R.OrganizationUser.extend({
  applications: z
    .array(
      z.object({
        clientId: z.string(),
        name: z.string(),
        scopes: z.array(z.string()).meta({ description: 'Consented scopes; empty without one.' }),
        consentedAt: date().nullable().meta({ description: 'Last change of the consent.' }),
        activeGrants: z.number().int().meta({ description: 'Unexpired grants.' }),
      }),
    )
    .meta({
      description:
        'The organization’s apps the user has consented to or holds an unexpired grant for.',
    }),
  recentSignIns: z
    .array(
      z.object({
        id: id(),
        occurredAt: date(),
        action: z.string().meta({
          description:
            'auth.passkey_login, auth.signup_login, auth.recovery_login, or auth.blocked (refused).',
        }),
        outcome,
        ip: personal(z.string().nullable()),
        userAgent: personal(z.string().nullable()),
        clientId: z.string().nullable(),
      }),
    )
    .meta({ description: 'The last 20 hosted-login sign-ins to the organization’s apps.' }),
});
R.OrganizationExport = z.object({
  format: z.literal('authora.organization-export.v1'),
  exportedAt: date(),
  organization: R.Organization,
  applications: z.array(R.Application).meta({ description: 'Without secrets or their hashes.' }),
  members: z.array(R.Member),
  invitations: z.array(R.Invitation).meta({ description: 'Pending invitations.' }),
  domains: z.array(R.Domain),
  users: z.array(R.OrganizationUser.omit({ email: true })).meta({ description: 'Oldest first.' }),
  auditEvents: z
    .array(
      R.AuditEvent.extend({
        ip: z.string().nullable(),
        userAgent: z.string().nullable(),
        requestId: z.string().nullable(),
        metadata: z.record(z.string(), z.unknown()),
        actor: z.string().nullable().meta({
          description: 'The actor’s pairwise subject for this organization, never a global id.',
        }),
      }),
    )
    .meta({ description: 'The whole audit log, oldest first (streamed last).' }),
});
R.AccountExport = z.object({
  format: z.literal('authora.account-export.v1'),
  exportedAt: date(),
  account: R.Me.pick({ id: true, displayName: true, createdAt: true }),
  passkeys: z
    .array(R.Passkey.extend({ revokedAt: date().nullable() }))
    .meta({ description: 'Including removed ones; never the public keys.' }),
  contacts: z.array(R.Contact.omit({ id: true }).extend({ createdAt: date() })),
  recoveryCodes: z.object({
    total: z.number().int(),
    remaining: z.number().int(),
    generatedAt: date().nullable(),
  }),
  recoveryRequests: z.array(
    z.object({
      channel: shared.contactTypeSchema,
      createdAt: date(),
      availableAt: date(),
      expiresAt: date(),
      completedAt: date().nullable(),
      cancelledAt: date().nullable(),
      cancelReason: z.string().nullable(),
    }),
  ),
  memberships: z.array(
    z.object({ organization: z.string().meta({ description: 'Name.' }), role, joinedAt: date() }),
  ),
  organizations: z
    .array(
      R.OrganizationUser.omit({ email: true }).extend({
        organization: z.string().meta({ description: 'Name.' }),
      }),
    )
    .meta({ description: 'The identifier (`sub`) each organization’s apps know the user by.' }),
  consents: z.array(R.Consent),
  sessions: z.array(R.Session).meta({ description: '`current` is always false here.' }),
  activity: z
    .array(
      R.AuditEvent.pick({ id: true, occurredAt: true, action: true, outcome: true }).extend({
        ip: z.string().nullable(),
        userAgent: z.string().nullable(),
      }),
    )
    .meta({ description: 'Events the user performed, oldest first (streamed last).' }),
});

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const list = (name) => ({ type: 'array', items: ref(name) });

// ─── Prose and responses per route ───────────────────────────────────────────
// `response`: schema for the success status; omitted for 204. `errors`: route-specific error
// codes; the common ones (auth, membership, role, validation, step-up, rate limit) are derived.

const ROUTES = {
  'GET /v1/me': {
    summary: 'Get the current user',
    description: 'Profile and the organizations the user belongs to.',
    response: ref('Me'),
  },
  'GET /v1/me/step-up': {
    summary: 'Get step-up status',
    description:
      'Whether this portal session has a fresh passkey verification, and until when (5 minutes).',
    response: ref('StepUpStatus'),
  },
  'POST /v1/me/step-up': {
    summary: 'Start a step-up ceremony',
    description:
      'Creates a passkey verification (`verify`) or a passkey enrollment (`add_passkey`) on the auth domain; send the browser to `url`. `context` is the browser the portal is serving, shown on the verify page.',
    response: ref('StepUpStarted'),
  },
  'POST /v1/me/step-up/redeem': {
    summary: 'Redeem a step-up code',
    description:
      'The portal redeems the code a successful ceremony returned to its browser. Only the session that started the ceremony can redeem it.',
    response: ref('StepUpStatus'),
    errors: {
      interaction_expired: [400, 'The code expired, was used, or belongs to another session.'],
    },
  },
  'GET /v1/me/passkeys': {
    summary: 'List passkeys',
    description: 'Active passkeys, oldest first.',
    response: list('Passkey'),
  },
  'PATCH /v1/me/passkeys/{id}': {
    summary: 'Rename a passkey',
    description: 'Notifies the user’s verified contacts.',
    errors: { not_found: [404, 'No such passkey.'] },
  },
  'DELETE /v1/me/passkeys/{id}': {
    summary: 'Remove a passkey',
    description: 'Revokes the passkey and notifies the user’s verified contacts.',
    errors: {
      not_found: [404, 'No such passkey.'],
      last_passkey: [409, 'The last passkey cannot be removed.'],
    },
  },
  'GET /v1/me/contacts': {
    summary: 'List recovery methods',
    description: 'Verified email addresses and phone numbers.',
    response: list('Contact'),
  },
  'POST /v1/me/contacts/start': {
    summary: 'Add a recovery method: send a code',
    description: 'Sends a six-digit code (10 minutes, 5 attempts) to the email or phone number.',
    response: ref('Sent'),
    errors: { validation_failed: [400, 'Also: this channel (for example SMS) is not available.'] },
  },
  'POST /v1/me/contacts/verify': {
    summary: 'Add a recovery method: verify the code',
    description:
      'Adds the contact once the code matches and notifies the user’s verified contacts.',
    response: ref('Contact'),
    errors: {
      otp_invalid: [400, 'Wrong or expired code.'],
      conflict: [409, 'The contact belongs to another account.'],
    },
  },
  'DELETE /v1/me/contacts/{id}': {
    summary: 'Remove a recovery method',
    description: 'Deletes a verified email or phone number.',
    errors: { not_found: [404, 'No such recovery method.'] },
  },
  'GET /v1/me/recovery-codes': {
    summary: 'Get recovery code status',
    description: 'How many unused codes remain; codes themselves are never shown again.',
    response: ref('RecoveryCodeStatus'),
  },
  'POST /v1/me/recovery-codes': {
    summary: 'Generate recovery codes',
    description: 'Returns 10 new codes exactly once; the previous set stops working.',
    response: ref('RecoveryCodes'),
  },
  'GET /v1/me/consents': {
    summary: 'List consents',
    description: 'Third-party applications the user allowed to access their account.',
    response: list('Consent'),
  },
  'DELETE /v1/me/consents/{clientId}': {
    summary: 'Withdraw a consent',
    description:
      'Deletes the consent and every grant, token and refresh token issued to that application for the user.',
    errors: { not_found: [404, 'No consent for this client.'] },
  },
  'GET /v1/me/sessions': {
    summary: 'List sessions and devices',
    description:
      'Sessions at the auth domain, most recently active first, with the browser that last used each one and the applications it is signed in to. `current` marks the session of this portal sign-in.',
    response: list('Session'),
  },
  'DELETE /v1/me/sessions/{id}': {
    summary: 'Sign out a session',
    description: 'Ends the session and its grants, and revokes the user’s other portal tokens.',
    errors: { not_found: [404, 'No such session.'] },
  },
  'POST /v1/me/sessions/sign-out-others': {
    summary: 'Sign out everywhere else',
    description:
      'Ends every other session with every grant and token not issued through the current one, revokes the user’s other portal tokens, and notifies the user’s verified contacts.',
    response: ref('SessionsSignedOut'),
  },
  'GET /v1/me/export': {
    summary: 'Download my data',
    description:
      'Everything Authora stores about the account as one JSON download (`content-disposition: attachment`): profile, passkeys, recovery methods, recovery-code counts, recovery requests, memberships, each organization’s subject and block state, consents, sessions, and the user’s own audit trail. No public keys or hashes. At most 5 per hour. The body is streamed: a download cut short is not valid JSON.',
    response: ref('AccountExport'),
  },
  'DELETE /v1/me': {
    summary: 'Delete my account',
    description:
      'Deletes the global Authora identity (ADR 0010) with its passkeys, recovery methods, recovery codes and requests, consents, memberships and organization records, and every session, grant, token and code. Portal tokens stop working and every verified email is told. Refused while the user is the only owner of an organization. Cannot be undone.',
    errors: {
      last_owner: [
        409,
        'The user is the only owner of an organization; `details.organizations` names them.',
      ],
    },
  },

  'POST /v1/organizations': {
    summary: 'Create an organization',
    description: 'The caller becomes its OWNER.',
    response: ref('Organization'),
  },
  'GET /v1/organizations/{orgId}': {
    summary: 'Get an organization',
    description: 'Includes the caller’s role.',
    response: ref('OrganizationWithRole'),
  },
  'PATCH /v1/organizations/{orgId}': {
    summary: 'Rename an organization',
    description: 'Changes the display name; the slug stays.',
    response: ref('Organization'),
  },
  'DELETE /v1/organizations/{orgId}': {
    summary: 'Delete an organization',
    description:
      '`confirmName` must be the organization’s exact current name. In one transaction, revokes every grant, token and code issued to its apps, then deletes its applications and API resources (with their consents), domains, invitations, memberships and end-user records. Users’ Authora identities and sessions stay, and so does the audit log. Cannot be undone.',
    errors: {
      validation_failed: [400, 'Also: `confirmName` is not the organization’s name.'],
      forbidden: [403, 'Also: the platform organization cannot be deleted.'],
    },
  },
  'GET /v1/organizations/{orgId}/export': {
    summary: 'Export an organization',
    description:
      'One JSON download (`content-disposition: attachment`): applications (without secrets), members, pending invitations, domains, end users by subject, and the whole audit log with actors shown as their pairwise subject, never a global id. At most 10 per hour per organization. The body is streamed: a download cut short is not valid JSON.',
    response: ref('OrganizationExport'),
  },
  'GET /v1/organizations/{orgId}/users': {
    summary: 'Search end users',
    description:
      'Users who signed in to the organization’s apps, by pairwise subject, most recently seen first. `email` is shown and searched only while the user consents to `email` for one of the organization’s apps. Page with `limit` and `offset`.',
    response: ref('OrganizationUserPage'),
    query: {
      q: {
        description:
          'Start of a subject, or part of the email (case-insensitive). At most 254 characters.',
      },
      status: { description: '`blocked`: blocked by this organization; `active`: not blocked.' },
      createdFrom: { description: 'First sign-in at or after this time.', format: 'date-time' },
      createdTo: { description: 'First sign-in at or before this time.', format: 'date-time' },
      lastSeenFrom: { description: 'Last sign-in at or after this time.', format: 'date-time' },
      lastSeenTo: { description: 'Last sign-in at or before this time.', format: 'date-time' },
      limit: { description: 'Page size, 1–100 (default 50).' },
      offset: { description: 'Users to skip, 0–100000 (default 0): the previous `nextOffset`.' },
    },
  },
  'GET /v1/organizations/{orgId}/users/{sub}': {
    summary: 'Get an end user',
    description:
      'One user by pairwise subject: block state, email, the organization’s apps they consented to or hold grants for, and their last 20 sign-ins to those apps, newest first. Sign-ins include `ip` and `userAgent` only for ADMIN and OWNER.',
    response: ref('OrganizationUserDetail'),
    errors: { not_found: [404, 'No such user in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/users/{sub}/revoke': {
    summary: 'Sign a user out',
    description:
      'Deletes the user’s grants for the organization’s apps with every token and code issued under them, and removes those apps from the user’s sessions. The sessions stay: they are the user’s single sign-on across organizations. An unknown subject is 404 before step-up is asked for.',
    response: ref('UserRevoked'),
    errors: { not_found: [404, 'No such user in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/users/{sub}/block': {
    summary: 'Block a user',
    description:
      'The organization’s apps refuse the user (hosted login answers `access_blocked`; refresh, code exchange and UserInfo fail), and the user is signed out of them as by revoke. Other organizations are not affected. Blocking again keeps the original `blockedAt`.',
    errors: { not_found: [404, 'No such user in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/users/{sub}/unblock': {
    summary: 'Unblock a user',
    description:
      'The user can sign in to the organization’s apps again. Consents deleted by removing the user are not restored.',
    errors: { not_found: [404, 'No such user in this organization.'] },
  },
  'DELETE /v1/organizations/{orgId}/users/{sub}': {
    summary: 'Remove a user from the organization',
    description:
      'Signs the user out of the organization’s apps, deletes their consents to them, and blocks them (unblock reverses the block). Not a deletion: the user’s Authora identity and other organizations are untouched.',
    errors: { not_found: [404, 'No such user in this organization.'] },
  },
  'GET /v1/organizations/{orgId}/audit-events': {
    summary: 'List audit events',
    description:
      '50 events per page, newest first. Pass the last `occurredAt` as `before` for the next page. `ip` is included only for ADMIN and OWNER.',
    response: list('AuditEvent'),
    query: {
      before: { description: 'Return events strictly older than this time.', format: 'date-time' },
    },
  },

  'GET /v1/organizations/{orgId}/applications': {
    summary: 'List applications',
    description: 'Clients and API resources of the organization.',
    response: list('Application'),
  },
  'POST /v1/organizations/{orgId}/applications': {
    summary: 'Create an application',
    description:
      'A WEB, SPA, NATIVE or M2M client, or an API resource. Redirect URIs are exact (no wildcards); production web apps need https; all redirect URIs share one host. An https API identifier must be on a verified domain; a URN must start with `urn:<organization slug>:`. WEB and M2M apps receive `clientSecret` once.',
    response: ref('ApplicationWithSecret'),
    errors: { conflict: [409, 'The API identifier is already used.'] },
  },
  'GET /v1/organizations/{orgId}/applications/{id}': {
    summary: 'Get an application',
    description: 'One client or API resource.',
    response: ref('Application'),
    errors: { not_found: [404, 'No such application in this organization.'] },
  },
  'PATCH /v1/organizations/{orgId}/applications/{id}': {
    summary: 'Update an application',
    description: 'Only the fields sent change. An API resource can only be renamed.',
    stepUpNote: 'Only when `redirectUris` or `postLogoutRedirectUris` change.',
    response: ref('Application'),
    errors: { not_found: [404, 'No such application in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/applications/{id}/rotate-secret': {
    summary: 'Rotate the client secret',
    description:
      'Confidential clients (WEB and M2M) only. The old secret stops working immediately; the new one is shown once.',
    response: ref('ApplicationWithSecret'),
    errors: { not_found: [404, 'No such application in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/applications/{id}/try-sign-in': {
    summary: 'Exchange a "Try sign-in" code',
    description:
      'ADR 0007: redeems the code from the portal’s test callback with its PKCE verifier and returns the claims the app would receive. No token is issued.',
    response: ref('TrySignInResult'),
    errors: {
      not_found: [404, 'No such application in this organization.'],
      validation_failed: [400, 'Also: the code expired, was used, or was started elsewhere.'],
    },
  },
  'DELETE /v1/organizations/{orgId}/applications/{id}': {
    summary: 'Delete an application',
    description: 'Its users can no longer sign in to it.',
    errors: { not_found: [404, 'No such application in this organization.'] },
  },

  'GET /v1/organizations/{orgId}/domains': {
    summary: 'List domains',
    description: 'Each with the TXT record that proves control.',
    response: list('Domain'),
  },
  'POST /v1/organizations/{orgId}/domains': {
    summary: 'Add a domain',
    description: 'Unverified until its TXT record is published and checked.',
    response: ref('Domain'),
    errors: {
      conflict: [409, 'Already on this organization’s list.'],
      validation_failed: [400, 'Also: the organization has the maximum number of domains.'],
    },
  },
  'POST /v1/organizations/{orgId}/domains/{id}/verify': {
    summary: 'Verify a domain',
    description: 'Looks up the TXT record. Failed attempts are audited.',
    response: ref('Domain'),
    errors: {
      not_found: [404, 'No such domain in this organization.'],
      domain_verification_failed: [400, 'The record is missing or does not match.'],
      conflict: [409, 'Another organization holds this domain verified.'],
    },
  },
  'DELETE /v1/organizations/{orgId}/domains/{id}': {
    summary: 'Remove a domain',
    description: 'Existing API identifiers on it keep working.',
    errors: { not_found: [404, 'No such domain in this organization.'] },
  },

  'GET /v1/organizations/{orgId}/members': {
    summary: 'List members',
    description: 'Members and their roles, oldest first.',
    response: list('Member'),
  },
  'PATCH /v1/organizations/{orgId}/members/{id}': {
    summary: 'Change a member’s role',
    description:
      'Only an owner grants, changes or removes the OWNER role; the organization keeps at least one owner.',
    response: ref('MemberRoleChanged'),
    errors: {
      not_found: [404, 'No such member.'],
      forbidden: [403, 'Also: only an owner can change the owner role.'],
      conflict: [409, 'The last owner cannot be demoted.'],
    },
  },
  'DELETE /v1/organizations/{orgId}/members/{id}': {
    summary: 'Remove a member or leave',
    description:
      'Any member may remove themselves; removing someone else needs ADMIN, and removing an owner needs OWNER. The last owner cannot leave.',
    errors: {
      not_found: [404, 'No such member.'],
      forbidden: [403, 'Not allowed to remove this member.'],
      conflict: [409, 'The last owner cannot leave.'],
    },
  },
  'GET /v1/organizations/{orgId}/invitations': {
    summary: 'List invitations',
    description: 'Pending invitations.',
    response: list('Invitation'),
  },
  'POST /v1/organizations/{orgId}/invitations': {
    summary: 'Invite a member',
    description: 'Emails an invitation link valid for 7 days. Only an owner invites an owner.',
    stepUpNote: 'Only when inviting an ADMIN or OWNER.',
    response: ref('InvitationCreated'),
    errors: {
      forbidden: [403, 'Also: only an owner can invite an owner.'],
      conflict: [409, 'Already a member or already invited.'],
    },
  },
  'DELETE /v1/organizations/{orgId}/invitations/{id}': {
    summary: 'Revoke an invitation',
    description: 'The link stops working.',
    errors: { not_found: [404, 'No such pending invitation.'] },
  },
  'POST /v1/invitations/accept': {
    summary: 'Accept an invitation',
    description: 'The caller must have the invited email as a verified recovery method.',
    response: ref('InvitationAccepted'),
    errors: {
      not_found: [404, 'The invitation is invalid, expired or already used.'],
      forbidden: [403, 'The invitation was sent to a different email.'],
      conflict: [409, 'Already a member.'],
    },
  },
  'GET /v1/organizations/{orgId}/webhooks': {
    summary: 'List webhook endpoints',
    description: 'Configured HMAC webhook endpoints of the organization.',
    response: list('WebhookEndpoint'),
  },
  'POST /v1/organizations/{orgId}/webhooks': {
    summary: 'Create a webhook endpoint',
    description:
      'Registers an HTTPS webhook endpoint (localhost HTTP is allowed in development). Returns the `whsec_...` signing secret once.',
    response: ref('WebhookEndpointWithSecret'),
  },
  'GET /v1/organizations/{orgId}/webhooks/{id}': {
    summary: 'Get a webhook endpoint',
    description: 'One webhook endpoint of the organization.',
    response: ref('WebhookEndpoint'),
    errors: { not_found: [404, 'No such webhook endpoint in this organization.'] },
  },
  'PATCH /v1/organizations/{orgId}/webhooks/{id}': {
    summary: 'Update a webhook endpoint',
    description: 'Updates URL, description, subscribed events or active status.',
    response: ref('WebhookEndpoint'),
    errors: { not_found: [404, 'No such webhook endpoint in this organization.'] },
  },
  'DELETE /v1/organizations/{orgId}/webhooks/{id}': {
    summary: 'Delete a webhook endpoint',
    description: 'Removes the webhook endpoint and its delivery logs.',
    errors: { not_found: [404, 'No such webhook endpoint in this organization.'] },
  },
  'POST /v1/organizations/{orgId}/webhooks/{id}/secret': {
    summary: 'Rotate a webhook signing secret',
    description: 'Generates a new `whsec_...` HMAC signing secret and returns it once.',
    response: ref('WebhookSecret'),
    errors: { not_found: [404, 'No such webhook endpoint in this organization.'] },
  },
  'GET /v1/organizations/{orgId}/webhooks/{id}/deliveries': {
    summary: 'List webhook deliveries',
    description: 'Recent delivery attempts for a webhook endpoint, newest first.',
    response: list('WebhookDelivery'),
    errors: { not_found: [404, 'No such webhook endpoint in this organization.'] },
    query: {
      status: { description: 'Filter by delivery outcome.' },
      limit: { description: 'Maximum deliveries to return (1-100, default 50).' },
    },
  },
  'GET /v1/organizations/{orgId}/risk-events': {
    summary: 'List risk assessments',
    description:
      'Organization sign-in risk assessments, addressed by pairwise `subject` (never global user ID).',
    response: ref('RiskEventPage'),
    query: {
      status: { description: 'Filter by OPEN or RESOLVED.' },
      level: { description: 'Filter by LOW, MEDIUM or HIGH.' },
      limit: { description: 'Maximum events to return (1-100, default 50).' },
      offset: { description: 'Pagination offset.' },
    },
  },
  'POST /v1/organizations/{orgId}/risk-events/{id}/resolve': {
    summary: 'Resolve a risk event',
    description: 'Marks a flagged sign-in risk assessment as reviewed/resolved.',
    response: ref('RiskEvent'),
    errors: { not_found: [404, 'No such risk event in this organization.'] },
  },
};

// ─── Assemble ────────────────────────────────────────────────────────────────

const STATUS_TEXT = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No content' };
const ROLE_TEXT = { MEMBER: 'Any member', ADMIN: 'ADMIN or OWNER', OWNER: 'OWNER' };

/** Rules that are zod refinements (not expressible in JSON Schema), described in words. */
const NOTES = {
  ApiIdentifier:
    'An https URL or a `urn:`, compared exactly; no query, fragment or wildcard. An https host must be a verified domain of the organization (or under one); a URN must start with `urn:<organization slug>:`. http://localhost is allowed for DEVELOPMENT APIs.',
  DomainName: 'Lower-cased DNS name such as example.com, without scheme, port or path.',
  CreateApplicationRequest:
    'Redirect URIs are absolute and matched exactly: no wildcards or fragments. Allowed origins are bare origins (scheme://host[:port]).',
};

function componentSchemas() {
  const convert = (entries, io) => {
    const reg = z.registry();
    // One schema exported under two names (renameOrganizationSchema = createOrganizationSchema)
    // is converted once and copied to the other name.
    const first = new Map();
    const aliases = [];
    for (const [name, schema] of entries) {
      if (first.has(schema)) aliases.push([name, first.get(schema)]);
      else {
        first.set(schema, name);
        reg.add(schema, { id: name });
      }
    }
    const { schemas } = z.toJSONSchema(reg, {
      target: 'draft-2020-12',
      io,
      unrepresentable: 'any',
      uri: (name) => `#/components/schemas/${name}`,
    });
    for (const [alias, name] of aliases) schemas[alias] = structuredClone(schemas[name]);
    for (const [name, s] of Object.entries(schemas)) {
      delete s.$schema;
      delete s.$id;
      if (NOTES[name]) s.description = NOTES[name];
    }
    return schemas;
  };
  const requestNames = Object.keys(shared).filter((k) => k.endsWith('Schema'));
  const requestEntries = requestNames.map((k) => [requestName(k), shared[k]]);
  return {
    ...convert(requestEntries, 'input'),
    ...convert(Object.entries(R), 'output'),
  };
}

/** createApplicationSchema -> CreateApplicationRequest; enum and field schemas keep a plain name. */
function requestName(exportName) {
  const base = exportName.replace(/Schema$/, '');
  const pascal = base[0].toUpperCase() + base.slice(1);
  return /^(create|update|add|start|invite|change|accept|rename|delete|stepUp|trySignIn|otpCode|recoveryCode|signup)/.test(
    base,
  )
    ? `${pascal}Request`
    : pascal;
}

function errorResponses(route, meta) {
  const codes = [['unauthenticated', 401, 'Missing, invalid, expired or revoked access token.']];
  if (route.orgScoped)
    codes.push([
      'not_found',
      404,
      'Not a member of this organization (never 403, so ids cannot be probed).',
    ]);
  if (route.role && route.role !== 'MEMBER')
    codes.push(['forbidden', 403, `Requires ${ROLE_TEXT[route.role]}.`]);
  if (route.body)
    codes.push(['validation_failed', 400, 'The body is invalid; `details` lists the fields.']);
  if (route.querySchema)
    codes.push(['validation_failed', 400, 'The query is invalid; `details` lists the parameters.']);
  if (route.stepUp !== 'never')
    codes.push([
      'step_up_required',
      403,
      'Verify with a passkey (POST /v1/me/step-up), then retry.',
    ]);
  if (route.rateLimited) codes.push(['rate_limited', 429, 'Too many attempts; wait and retry.']);
  for (const [code, [status, text]] of Object.entries(meta.errors ?? {}))
    codes.push([code, status, text]);

  const byStatus = {};
  for (const [code, status, text] of codes)
    (byStatus[status] ??= []).push({ code, description: text });
  return Object.fromEntries(
    Object.entries(byStatus).map(([status, list]) => [
      status,
      {
        description: list.map((e) => `\`${e.code}\`: ${e.description}`).join(' '),
        'x-error-codes': list,
        content: { 'application/json': { schema: ref('Error') } },
      },
    ]),
  );
}

function build() {
  const routes = readRoutes();
  const seen = new Set();
  const operationIds = new Set();
  const paths = {};
  for (const route of routes) {
    const meta = ROUTES[route.key];
    if (!meta)
      throw new Error(
        `${route.key} (${route.source}) has no entry in ROUTES (scripts/openapi.mjs)`,
      );
    if (seen.has(route.key)) throw new Error(`${route.key} is declared twice`);
    seen.add(route.key);
    const operationId = `${route.tag}.${route.operation}`;
    if (operationIds.has(operationId))
      throw new Error(`${route.key}: operationId ${operationId} is taken (OPERATION_SUFFIX)`);
    operationIds.add(operationId);
    if (route.stepUp === 'conditional' && !meta.stepUpNote)
      throw new Error(`${route.key}: step-up is conditional in the code; add a stepUpNote`);
    if (route.stepUp !== 'conditional' && meta.stepUpNote)
      throw new Error(`${route.key}: stepUpNote set, but step-up is ${route.stepUp} in the code`);
    if ((route.status === 204) !== !meta.response)
      throw new Error(
        `${route.key}: returns ${route.status}; a response schema is ${route.status === 204 ? 'not ' : ''}expected`,
      );
    for (const name of [route.body, route.querySchema].filter(Boolean))
      if (!shared[name])
        throw new Error(`${route.key}: ${name} is not exported by @authaas/shared`);
    // Query parameters: named ones are strings; a query schema's come from its JSON Schema.
    const querySchema =
      route.querySchema &&
      z.toJSONSchema(shared[route.querySchema], { io: 'input', unrepresentable: 'any' });
    const query = [
      ...route.query.map((name) => [name, { type: 'string' }, false]),
      ...Object.entries(querySchema?.properties ?? {}).map(([name, s]) => [
        name,
        s,
        querySchema.required?.includes(name) ?? false,
      ]),
    ];
    for (const [q] of query)
      if (!meta.query?.[q]) throw new Error(`${route.key}: describe query parameter ${q}`);
    for (const q of Object.keys(meta.query ?? {}))
      if (!query.some(([name]) => name === q))
        throw new Error(`${route.key}: query parameter ${q} is described but not read`);

    const role = route.role ?? (route.orgScoped ? 'MEMBER' : null);
    paths[route.path] ??= {};
    paths[route.path][route.method] = {
      tags: [route.tag],
      operationId,
      summary: meta.summary,
      description: meta.description,
      'x-required-role': role,
      'x-step-up': route.stepUp,
      ...(meta.stepUpNote ? { 'x-step-up-note': meta.stepUpNote } : {}),
      'x-rate-limited': route.rateLimited,
      'x-source': route.source,
      parameters: [
        ...route.params.map((name) => ({
          name,
          in: 'path',
          required: true,
          // Session ids, client ids and subjects are opaque strings; every other id is a UUID.
          schema:
            name === 'clientId' || name === 'sub' || route.path.includes('/sessions/')
              ? { type: 'string' }
              : { type: 'string', format: 'uuid' },
        })),
        ...query.map(([name, schema, required]) => ({
          name,
          in: 'query',
          required,
          description: meta.query[name].description,
          // Dates are coerced (not representable in JSON Schema): the entry gives the format.
          schema: meta.query[name].format
            ? { type: 'string', format: meta.query[name].format }
            : schema,
        })),
      ],
      ...(route.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: ref(requestName(route.body)) } },
            },
          }
        : {}),
      responses: {
        [route.status]: {
          description: STATUS_TEXT[route.status],
          ...(meta.response ? { content: { 'application/json': { schema: meta.response } } } : {}),
        },
        ...errorResponses(route, meta),
      },
    };
  }
  const stale = Object.keys(ROUTES).filter((k) => !seen.has(k));
  if (stale.length)
    throw new Error(`ROUTES entries without a route in the controllers: ${stale.join(', ')}`);

  // Keep only the components the document references (shared exports more than this API uses).
  const all = componentSchemas();
  const used = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const name = node.$ref?.replace('#/components/schemas/', '');
    if (name && !used.has(name)) {
      if (!all[name]) throw new Error(`Unknown schema ${name}`);
      used.add(name);
      walk(all[name]);
    }
    Object.values(node).forEach(walk);
  };
  walk(paths);
  const schemas = Object.fromEntries(
    Object.keys(all)
      .filter((k) => used.has(k))
      .sort()
      .map((k) => [k, all[k]]),
  );

  return {
    openapi: '3.1.0',
    info: {
      title: 'Authora management API',
      version: '1',
      description:
        'The API behind the developer portal: organizations, applications, domains, members and the signed-in user’s own account. Generated from the API source by apps/web/scripts/openapi.mjs; do not edit by hand.',
    },
    servers: [
      {
        url: 'http://localhost:4000',
        description:
          'Local development (`pnpm dev`). In AWS the API is private and reached only by the portal.',
      },
    ],
    security: [{ managementToken: [] }],
    tags: TAG_INFO,
    paths,
    components: {
      securitySchemes: {
        managementToken: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description:
            'RS256 access token (`typ: at+jwt`) from the Authora issuer with audience `urn:authaas:management` and scope `management`, issued to the first-party developer portal. Lifetime 10 minutes; tokens issued before a sign-out or recovery are rejected.',
        },
      },
      schemas,
    },
  };
}

const json = `${JSON.stringify(build(), null, 2)}\n`;
if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (current.replace(/\r\n/g, '\n') !== json) {
    console.error(`${relative(repo, OUT)} is stale. Run: pnpm --filter @authaas/web openapi`);
    process.exit(1);
  }
  console.log('openapi: management-api.json is up to date');
} else {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, json);
  console.log(`openapi: wrote ${relative(repo, OUT)}`);
}
