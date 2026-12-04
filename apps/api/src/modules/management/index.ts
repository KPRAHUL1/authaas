import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/index.js';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { OidcModule } from '../oidc/index.js';
import { RiskModule } from '../risk/index.js';
import { AccountService } from './account.service.js';
import { ApplicationService } from './application.service.js';
import { DomainsController } from './domain.controllers.js';
import { DomainService, dnsTxtLookup, TXT_LOOKUP } from './domain.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import { OrgUsersController } from './org-user.controllers.js';
import { OrgUserService } from './org-user.service.js';
import { OrganizationService } from './organization.service.js';
import { RolesGuard } from './permissions.js';
import { RiskController } from './risk.controllers.js';
import { InvitationsController, TeamController } from './team.controllers.js';
import { TeamService } from './team.service.js';
import { WebhooksController } from './webhook.controllers.js';
import {
  ApplicationsController,
  MeController,
  OrganizationsController,
} from './management.controllers.js';

/** Management API used by the developer portal. */
@Module({
  imports: [ConsentModule, IdentityModule, KeysModule, OidcModule, RiskModule],
  controllers: [
    MeController,
    OrganizationsController,
    OrgUsersController,
    ApplicationsController,
    DomainsController,
    TeamController,
    InvitationsController,
    WebhooksController,
    RiskController,
  ],
  providers: [
    AccountService,
    ApplicationService,
    OrganizationService,
    OrgUserService,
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
