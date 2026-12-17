import { notFound, json, type Ctx } from '../http';
import { infoDoc } from '../legal';
import type { Route } from '../router';

/** Privacy policy, terms, account deletion, about, help and FAQs for the mobile app. */
async function info(ctx: Ctx) {
  const doc = infoDoc(ctx.params.slug);
  if (!doc) throw notFound('Page not found.');
  return json(doc);
}

export const infoRoutes: Route[] = [['GET', '/info/:slug', info]];
