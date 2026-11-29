// Cloudflare Pages Function for /mcp: Tidewheel's MCP server for restricted passport data.
// The logic lives in server/handler.js, the same code the local dev server runs.
import { handleRequest } from "../server/handler.js";

/**
 * Hand every /mcp request to the passport service.
 *
 * :param context: The Pages Functions context, with request and env.
 * :return: A promise of the Response.
 */
export function onRequest(context) {
  return handleRequest(context.request, context.env);
}
