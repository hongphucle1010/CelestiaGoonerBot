import type { CelestiaEnv } from "./env";
import { handleInteraction, productionDeps } from "./interactions";
import { handleRelay } from "./relay";
import { handlePreview } from "./facebookPost";
import { browserReader } from "./browser";

export default {
	async fetch(request, env, ctx): Promise<Response> {
		const { pathname } = new URL(request.url);

		if (pathname === "/interactions") {
			if (request.method !== "POST") {
				return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
			}
			return handleInteraction(request, env, productionDeps(env, ctx));
		}
		if (pathname === "/relay") {
			if (request.method !== "POST") {
				return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
			}
			return handleRelay(request, env, productionDeps(env, ctx));
		}
		if (pathname === "/preview") {
			if (request.method !== "POST") {
				return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "POST" } });
			}
			const deps = productionDeps(env, ctx);
			return handlePreview(request, env, { readPost: browserReader(env.BROWSER), store: deps.store, now: deps.now });
		}
		if (pathname === "/") {
			return new Response("celestia is running. Discord sends interactions to POST /interactions.\n");
		}
		return Response.json({ error: "not_found" }, { status: 404 });
	},
} satisfies ExportedHandler<CelestiaEnv>;
