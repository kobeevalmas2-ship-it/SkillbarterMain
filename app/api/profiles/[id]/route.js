import { requireActor } from "@/lib/server/auth.mjs";
import { readPublicProfile } from "@/lib/server/public-profiles.mjs";
import { jsonError, PRIVATE_HEADERS } from "@/lib/server/http.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request, { params }) {
  try {
    const viewer = await requireActor(request, { optional: true });
    const { id } = await params;
    return Response.json(await readPublicProfile(id, viewer), { headers: PRIVATE_HEADERS });
  } catch (error) { return jsonError(error); }
}
