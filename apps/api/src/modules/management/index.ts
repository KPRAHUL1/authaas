import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/index.js';
import { KeysModule } from '../keys/index.js';
import { ApplicationService } from './application.service.js';
import { AccessTokenGuard, OrgMemberGuard } from './guards.js';
import {
  ApplicationsController,
  MeController,
  OrganizationsController,
} from './management.controllers.js';

/** Management API used by the developer portal. */
@Module({
  imports: [IdentityModule, KeysModule],
  controllers: [MeController, OrganizationsController, ApplicationsController],
  providers: [ApplicationService, AccessTokenGuard, OrgMemberGuard],
})
export class ManagementModule {}
