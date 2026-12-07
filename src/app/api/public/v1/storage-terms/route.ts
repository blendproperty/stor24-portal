import { publicStorageTerms } from "@/lib/public-storage-terms";
import { publicApiAuthorized } from "@/lib/public-booking-contract";

export async function GET(request: Request) {
  if (!publicApiAuthorized(request)) return Response.json({ error: { message: "Request rejected." } }, { status: 401 });
  return Response.json({ data: publicStorageTerms() }, { headers: { "cache-control": "no-store" } });
}
