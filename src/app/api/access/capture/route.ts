import { boundedPhotoForm } from "@/lib/facial-photo-security";
import { captureHikCentralFaceHandoff, hikCentralFaceHandoff } from "@/lib/hikcentral-face-capture";
import { captureAdditionalPhotoHandoff } from "@/lib/additional-access-people";
import { facialPhotoError } from "@/lib/facial-photo-response";
import { rateLimit, requestIp, sameOrigin } from "@/lib/request-security";
import { tenantPrivateHeaders } from "@/lib/tenant-portal-response";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new Error("FORBIDDEN");
    if (await getSession()) throw new Error("HANDOFF_STAFF_SESSION");
    if (request.headers.get("content-type")?.startsWith("text/plain")) {
      if (await rateLimit("remote-photo-view:" + requestIp(request), 30, 60_000)) throw new Error("PHOTO_RATE_LIMITED");
      const reader = request.body?.getReader();
      if (!reader) throw new Error("PHOTO_CHANGED");
      const decoder = new TextDecoder();
      let token = "", length = 0;
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.length;
        if (length > 43) { await reader.cancel(); throw new Error("PHOTO_CHANGED"); }
        token += decoder.decode(next.value, { stream: true });
      }
      token += decoder.decode();
      const data = await hikCentralFaceHandoff(token, undefined, true);
      return Response.json({ data }, { headers: tenantPrivateHeaders });
    }
    const form = await boundedPhotoForm(request), image = form.get("image");
    if (!(image instanceof File)) throw new Error("PHOTO_INVALID");
    const token = String(form.get("token") ?? "");
    const input = { policyHash: String(form.get("policyHash") ?? ""), consent: form.get("consent") === "on", image };
    if (form.get("captureSource") === "email") {
      await captureHikCentralFaceHandoff(token, input, undefined, true);
    } else {
      await captureAdditionalPhotoHandoff(token, input);
    }
    return Response.json({ data: { captured: true } }, { status: 201, headers: tenantPrivateHeaders });
  } catch (error) { return facialPhotoError(error); }
}
