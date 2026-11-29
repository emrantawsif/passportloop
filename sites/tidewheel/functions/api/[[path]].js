// Cloudflare Pages Function for /api/*: the owner's health endpoint and the access log.
// The logic lives in server/handler.js, the same code the local dev server runs.
import { handleRequest } from "../../server/handler.js";

/**
 * Hand every /api request to the passport service.
 *
 * :param context: The Pages Functions context, with request and env.
 * :return: A promise of the Response.
 */
export function onRequest(context) {
  return handleRequest(context.request, context.env);
}
