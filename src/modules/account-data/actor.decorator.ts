import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * Either identity a data-portability endpoint can serve.
 *
 * `user`  — a signed-in account (JWT), and
 * `device` — an installation with no account yet, resolved from the install
 *            headers (see `DevicePrincipalService`).
 *
 * Both flow through the same code path so the guest screen and the account
 * screen cannot drift apart, and so a guest gets real numbers from the server
 * instead of a client-side guess.
 */
export type AccountActor =
  { kind: 'user'; user_id: string } | { kind: 'device'; principal_id: string };

export const ACCOUNT_ACTOR = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AccountActor => {
    const request = ctx.switchToHttp().getRequest<{
      user?: { user_id?: string; sub?: string };
      accountActor?: AccountActor;
    }>();

    if (request.user?.user_id)
      return { kind: 'user', user_id: request.user.user_id };
    if (request.accountActor) return request.accountActor;

    throw new Error('AccountActor missing — is the guard applied?');
  },
);
