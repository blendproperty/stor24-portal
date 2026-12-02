"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import "@/styles/facial-access.css";

export type AccessPhotoDetails = { name: string; notice: string; consentLabel: string; alternativeContact?: string; retentionHours: number; policyHash: string };

export function AdditionalPhotoCapture({ token, details, email = false }: { token: string; details: AccessPhotoDetails; email?: boolean }) {
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const cameraRequest = useRef<AbortController | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [opening, setOpening] = useState(false);
  const [cameraError, setCameraError] = useState("");

  useEffect(() => () => cameraRequest.current?.abort(), []);

  useEffect(() => {
    if (!stream || !video.current) return;
    video.current.srcObject = stream;
    return () => stream.getTracks().forEach(track => track.stop());
  }, [stream]);

  useEffect(() => {
    if (photo) return () => URL.revokeObjectURL(photo.url);
  }, [photo]);

  function selectPhoto(file: File) {
    setPhoto({ file, url: URL.createObjectURL(file) });
  }

  async function openCamera() {
    const request = new AbortController();
    cameraRequest.current = request;
    setOpening(true);
    setCameraError("");
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
      });
      if (request.signal.aborted) {
        opened.getTracks().forEach(track => track.stop());
        return;
      }
      setStream(opened);
    } catch {
      if (!request.signal.aborted) setCameraError("Unable to open the camera. Check your browser’s camera permission, or choose an existing photo.");
    } finally {
      if (!request.signal.aborted) setOpening(false);
    }
  }

  async function capturePhoto() {
    const frame = video.current;
    if (!frame || !frame.videoWidth || frame.readyState < 2) {
      setCameraError("Wait for the camera preview, then try again.");
      return;
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(frame.videoWidth, frame.videoHeight));
    canvas.width = Math.round(frame.videoWidth * scale);
    canvas.height = Math.round(frame.videoHeight * scale);
    const context = canvas.getContext("2d");
    context?.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const image = context && await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (video.current !== frame) return;
    if (!image) {
      setCameraError("Unable to capture the photo. Please try again.");
      return;
    }
    selectPhoto(new File([image], "stor24-access-photo.jpg", { type: "image/jpeg" }));
    setStream(null);
    setCameraError("");
  }

  async function submit(form: HTMLFormElement) {
    if (!photo || stream || opening || busy) return;
    setBusy(true); setError("");
    try {
      const body = new FormData(form); body.set("image", photo.file);
      const response = await fetch("/api/access/capture", { method: "POST", body, cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDone(true); setPhoto(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Please ask staff to try again."); }
    finally { setBusy(false); }
  }
  return <main className="tenant-card face-tenant" style={{ maxWidth: 650, margin: "2rem auto" }}>
    <header className="face-customer-heading">
      <h1>Photograph for {details.name}</h1>
      <p>Please provide your own photograph.</p>
    </header>
    <div className="face-customer-form">
      {done ? <p role="status">Your photo was saved for staff review. This has not activated door access. {email ? "The store will confirm the next steps." : "Please hand the tablet back to staff."}</p> : <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
        {email && <input type="hidden" name="captureSource" value="email" />}
        <input type="hidden" name="token" value={token} /><input type="hidden" name="policyHash" value={details.policyHash} />
        {stream ? <>
          <video className="face-camera-preview" ref={video} autoPlay playsInline muted aria-label="Front camera preview" />
          <div className="face-row-actions">
            <button className="button button-primary" type="button" onClick={() => void capturePhoto()}>Capture photo</button>
            <button className="button button-secondary" type="button" onClick={() => { setStream(null); setCameraError(""); }}>Cancel camera</button>
          </div>
        </> : <>
          {photo && <Image className="face-camera-preview" src={photo.url} alt="Selected access photograph" width={600} height={450} unoptimized />}
          <button className="button button-primary" type="button" disabled={busy || opening} onClick={() => void openCamera()}>{opening ? "Opening camera…" : photo ? "Retake photo" : "Take photo with camera"}</button>
          <label className="face-photo-picker">Choose an existing photo
            <input type="file" aria-label="Choose your access photograph" accept="image/jpeg,image/png" onChange={event => {
              const selected = event.currentTarget.files?.[0];
              if (selected) { selectPhoto(selected); setCameraError(""); }
              event.currentTarget.value = "";
            }} disabled={busy || opening} />
          </label>
        </>}
        {cameraError && <p role="alert">{cameraError}</p>}
        <details open>
          <summary>How we use your photograph</summary>
          <p className="face-consent">{details.notice}</p>
          {details.alternativeContact && <p>{details.alternativeContact}</p>}
          <p>Photo retention: up to {details.retentionHours} hours.</p>
        </details>
        <label className="face-checkbox"><input type="checkbox" name="consent" required disabled={busy} /> {details.consentLabel}</label>
        <button className="face-submit" disabled={!photo || busy || opening || !!stream}>{busy ? "Saving securely…" : "Submit my photograph"}</button>
        <p>Staff will review the image. Door access requires separate activation and verification.</p>
        {error && <p role="alert">{error}</p>}
      </form>}
    </div>
  </main>;
}
