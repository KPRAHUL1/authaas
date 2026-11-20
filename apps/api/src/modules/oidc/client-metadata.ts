import type { Application } from '@authaas/db';
import type { AdapterPayload } from 'oidc-provider';

/** Custom client metadata keys (oidc-provider keeps unrecognized keys in snake_case). */
export const EXTRA_CLIENT_METADATA = ['organization_id', 'first_party', 'allowed_origins'] as const;

/**
 * Projects an application row into oidc-provider client metadata.
 * `client_secret` carries the SHA-256 hash; OidcService overrides secret comparison to match.
 */
export function toClientMetadata(app: Application): AdapterPayload {
  const confidential = app.type === 'WEB';
  // Only the portal's "Try sign-in" callback can add a second host (ADR 0007). The provider
  // then requires a sector identifier; ours is the organization (pairwiseIdentifier ignores
  // the sector), so it is a name only and is never fetched (sectorIdentifierUriValidate).
  const hosts = new Set(app.redirectUris.map((uri) => new URL(uri).host));
  return {
    client_id: app.clientId,
    client_name: app.name,
    application_type: app.type === 'NATIVE' ? 'native' : 'web',
    ...(confidential
      ? {
          client_secret: app.clientSecretHash ?? undefined,
          token_endpoint_auth_method: 'client_secret_basic',
        }
      : { token_endpoint_auth_method: 'none' }),
    redirect_uris: app.redirectUris,
    post_logout_redirect_uris: app.postLogoutRedirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    subject_type: app.firstParty ? 'public' : 'pairwise',
    ...(hosts.size > 1 && !app.firstParty
      ? { sector_identifier_uri: `https://${app.organizationId}.sector.invalid/` }
      : {}),
    organization_id: app.organizationId,
    first_party: app.firstParty,
    allowed_origins: app.allowedOrigins,
  };
}
