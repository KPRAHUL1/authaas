import { Module } from '@nestjs/common';
import { ConsentModule } from '../consent/index.js';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { OidcModule } from '../oidc/index.js';
import { ApplicationService } from './application.service.js';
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
    TeamController,
    InvitationsController,
  ],
  providers: [ApplicationService, TeamService, AccessTokenGuard, OrgMemberGuard, RolesGuard],
})
export class ManagementModule {}
