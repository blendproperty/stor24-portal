"use client";

import { useEffect, useState } from "react";
import { AdditionalPhotoCapture, type AccessPhotoDetails } from "@/components/additional-photo-capture";

export function EmailedAccessPhoto() {
  const [invite, setInvite] = useState<{ token: string; details: AccessPhotoDetails } | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let pending: AbortController | undefined;
    function openLink() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const token = window.location.hash.slice(1);
      queueMicrotask(async () => {
        if (controller.signal.aborted) return;
        setInvite(null);
        setUnavailable(false);
        if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
          setUnavailable(true);
          return;
        }
        try {
          const response = await fetch("/api/access/capture", { method: "POST", body: token, cache: "no-store", signal: controller.signal });
          if (!response.ok) throw Error("PHOTO_CHANGED");
          const { data } = await response.json();
          if (controller.signal.aborted) return;
          window.history.replaceState(window.history.state, "", window.location.pathname);
          setInvite({ token, details: data });
        } catch { if (!controller.signal.aborted) setUnavailable(true); }
      });
    }
    openLink();
    window.addEventListener("hashchange", openLink);
    return () => {
      pending?.abort();
      window.removeEventListener("hashchange", openLink);
    };
  }, []);

  if (invite) return <AdditionalPhotoCapture key={invite.token} {...invite} email />;
  return <main className="tenant-card">
    <h1>STOR24 access photo</h1>
    <p role="status">{unavailable ? "This photo link is unavailable. Reopen the original email or ask your STOR24 store for a new link." : "Opening your private photo request…"}</p>
  </main>;
}
