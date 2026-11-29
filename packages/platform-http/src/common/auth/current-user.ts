import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

export type IdentityActorType = 'user' | 'service' | 'system';
export type IdentitySource = 'gateway' | 'sirius-token' | 'system';

export interface AuthenticatedUser {
  id: string;
  username?: string;
  roles: string[];
  tenantId?: string;
  organizationId?: string;
  actorType: IdentityActorType;
  source: IdentitySource;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | undefined =>
    context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user,
);

/** Preferred semantic alias for new business modules. */
export const CurrentActor = CurrentUser;
