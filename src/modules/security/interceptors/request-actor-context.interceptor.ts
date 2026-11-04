import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, Subscription } from 'rxjs';

import { runWithRequestActor } from '../rls/request-actor-context';

/**
 * Binds the authenticated actor to the async execution of one HTTP request.
 *
 * Guards have already validated the JWT and attached `req.user` when an
 * interceptor runs, so the value here is server-derived. `next.handle()` is
 * subscribed *inside* `AsyncLocalStorage.run`, which is what makes the whole
 * downstream promise chain (service -> repository -> RlsContextService)
 * observe the actor. Requests without an authenticated user are left untouched
 * and any patient-scoped query they attempt fails closed in
 * `RlsContextService.withActor()`.
 */
@Injectable()
export class RequestActorContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { user_id?: string } }>();
    const actorUserId = request?.user?.user_id;
    if (!actorUserId) {
      return next.handle();
    }

    return new Observable((subscriber) => {
      let subscription: Subscription | undefined;
      runWithRequestActor({ actorUserId, origin: 'http' }, () => {
        subscription = next.handle().subscribe(subscriber);
      });
      return () => subscription?.unsubscribe();
    });
  }
}
