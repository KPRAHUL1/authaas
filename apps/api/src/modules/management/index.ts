import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/index.js';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { OidcModule } from '../oidc/index.js';
import { ApplicationService } from './application.service.js';
import { DomainsController } from './domain.controllers.js';
import { DomainService, dnsTxtLookup, TXT_LOOKUP } from './domain.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { RolesGuard } from './permissions.js';
import { InvitationsController, TeamController } from './team.controllers.js';
import { TeamService } from './team.service.js';
import {
  ApplicationsController,
  MeController,
  OrganizationsController,
} from './management.controllers.js';

/** Management API used by the developer portal. */
@Module({
  imports: [ConsentModule, IdentityModule, KeysModule, OidcModule],
  controllers: [
    MeController,
    OrganizationsController,
    ApplicationsController,
    DomainsController,
    TeamController,
    InvitationsController,
  ],
  providers: [
    ApplicationService,
    DomainService,
    { provide: TXT_LOOKUP, useValue: dnsTxtLookup },
    TeamService,
    AccessTokenGuard,
    OrgMemberGuard,
    RolesGuard,
  ],
})
export class ManagementModule {}

/** Replaced in tests, which never query real DNS. */
export { TXT_LOOKUP, type TxtLookup } from './domain.service.js';
