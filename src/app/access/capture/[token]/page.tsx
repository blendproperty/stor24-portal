import { additionalPhotoHandoff } from "@/lib/additional-access-people";
import { getSession } from "@/lib/session";
import { AdditionalPhotoCapture } from "@/components/additional-photo-capture";

export const dynamic = "force-dynamic";
export const metadata = { title: "Access photograph", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function CapturePage({ params }: { params: Promise<{ token: string }> }) {
  if (await getSession()) return <main className="tenant-card"><h1>Open in a private browser</h1><p>This capture link cannot open in a staff session. Open it on the nominated person’s device or a separate unsigned customer tablet.</p></main>;
  const { token } = await params;
  let details: Awaited<ReturnType<typeof additionalPhotoHandoff>> | null = null;
  try {
    details = await additionalPhotoHandoff(token);
  } catch { /* Invalid and expired links share one response. */ }
  return details ? <AdditionalPhotoCapture token={token} details={details} /> : <main className="tenant-card"><h1>Capture link unavailable</h1><p>Ask the person who invited you or the store for a new link. Each link expires after use or when its time runs out.</p></main>;
}
