"use client";

import { useEffect, useState } from "react";
import { Camera, Download, ExternalLink, Mail, MessageCircle, ReceiptText } from "lucide-react";
import { z } from "zod";
import { formatSouthAfricaDate } from "@/lib/south-africa-time";

const documentList = z.object({ data: z.array(z.object({
  id: z.string(), type: z.enum(["LEASE_AGREEMENT", "INVOICE", "STATEMENT"]), reference: z.string().nullable(),
  status: z.string(), date: z.iso.datetime(), facility: z.string(), account: z.string(), format: z.enum(["PDF", "HTML"]),
})), moveInInvoices: z.array(z.object({
  accountId: z.string(), account: z.string(), facility: z.string(), balance: z.string(),
  lines: z.array(z.object({ id: z.string(), amount: z.string(), tax: z.string() })).min(1),
})).default([]), welcomeAccountId: z.string().nullable().default(null),
  welcomeWhatsApp: z.object({ phone: z.string().nullable(), blockedReason: z.string().nullable() }).nullable().default(null),
  photoStores: z.array(z.object({ id: z.string(), name: z.string(), version: z.number() })).default([]) });
type Document = z.infer<typeof documentList>["data"][number];
const labels = { LEASE_AGREEMENT: "Signed lease agreement", INVOICE: "Invoice", STATEMENT: "Statement" };

const customerSignInUrl = "https://portal.stor24.co.za/my";
const zar = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });

export function CustomerSavedDocuments({ customerId, customerEmail }: { customerId: string; customerEmail?: string | null }) {
  const url = `/api/v1/customers/${encodeURIComponent(customerId)}/documents`;
  const [documents, setDocuments] = useState<Document[] | null>(null);
  const [options, setOptions] = useState<Pick<z.infer<typeof documentList>, "moveInInvoices" | "photoStores" | "welcomeAccountId" | "welcomeWhatsApp"> | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 403 ? "You don’t have access to these documents." : "Saved documents could not be loaded.");
        const result = documentList.parse(await response.json());
        if (!controller.signal.aborted) {
          setDocuments(result.data);
          setOptions(result);
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error && error.message === "You don’t have access to these documents."
          ? error.message : "Saved documents could not be loaded.");
      }
    }
    void load();
    return () => controller.abort();
  }, [url, attempt]);

  async function send(url: string, payload: unknown, success?: string) {
    setSending(true);
    setNotice("");
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : result.error?.message ?? "Check staff permissions before sending.");
      setNotice(success ?? result.message ?? "Delivery could not be confirmed.");
    } catch (error) {
      setNotice(error instanceof TypeError ? "Delivery could not be confirmed. Review the saved record before retrying."
        : error instanceof Error ? error.message : "Delivery could not be confirmed.");
    } finally {
      setSending(false);
      setAttempt(current => current + 1);
    }
  }

  const welcomeAccountId = options?.welcomeAccountId;
  const welcomeWhatsApp = options?.welcomeWhatsApp;
  const whatsappReady = Boolean(welcomeWhatsApp?.phone && !welcomeWhatsApp.blockedReason);
  const invitationUnavailable = "My STOR24 invitations require an active tenancy with an eligible sign-in email and staff permission.";

  function invite(channel: "email" | "whatsapp" | "both") {
    if (!welcomeAccountId || !customerEmail || (channel !== "email" && !whatsappReady)) return;
    void send(`/api/v1/accounts/${encodeURIComponent(welcomeAccountId)}/invitation`, {
      customerId, channel, email: customerEmail, phone: channel === "email" ? null : welcomeWhatsApp?.phone, attemptId: crypto.randomUUID(),
    });
  }

  return <>
    {customerEmail && options && <section className="tenant-document-actions" aria-label="Send to tenant">
      <h3>Send to tenant</h3>
      <p className="tenant-document-recipient">{customerEmail}</p>
      <div className="tenant-document-action-grid">
        <div className="tenant-document-action">
          <h4><ExternalLink size={20} aria-hidden="true" />My STOR24</h4>
          <p>The tenant’s online storage account. They can check their balance and find signed leases, issued invoices, receipts and statements.</p>
          <p>Tenants sign in with the email on their account and a one-time code.</p>
          {welcomeAccountId ? <>
            {welcomeWhatsApp?.phone && <p>WhatsApp to {welcomeWhatsApp.phone}</p>}
            <div className="tenant-invitation-buttons">
              <button type="button" className="button tenant-document-send" disabled={sending} onClick={() => invite("email")}><Mail size={16} aria-hidden="true" />Send email</button>
              <button type="button" className="button button-secondary" disabled={sending || !whatsappReady} onClick={() => invite("whatsapp")}><MessageCircle size={16} aria-hidden="true" />Send WhatsApp</button>
              <button type="button" className="button button-secondary" disabled={sending || !whatsappReady} onClick={() => invite("both")}>Send both</button>
            </div>
            {!whatsappReady && <p>{welcomeWhatsApp?.blockedReason ?? "WhatsApp sending is unavailable for this account."}</p>}
          </> : <p>{invitationUnavailable}</p>}
          <button type="button" className="button button-secondary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(customerSignInUrl);
              setNotice("My STOR24 sign-in link copied.");
            } catch {
              setNotice("The My STOR24 link could not be copied.");
            }
          }}>Copy sign-in link</button>
        </div>
        {options.moveInInvoices.map(invoice => {
          const total = invoice.lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100;
          const tax = invoice.lines.reduce((sum, line) => sum + Math.round(Number(line.tax) * 100), 0) / 100;
          return <div className="tenant-document-action" key={invoice.accountId}>
            <h4><ReceiptText size={20} aria-hidden="true" />Move-in invoice</h4>
            <p>{invoice.facility} · {invoice.account}</p>
            <dl>
              <div><dt>Move-in charge</dt><dd>{zar.format(total)}</dd></div>
              <div><dt>Included VAT</dt><dd>{zar.format(tax)}</dd></div>
              <div><dt>Account balance</dt><dd>{zar.format(Number(invoice.balance))}</dd></div>
            </dl>
            <button type="button" className="button tenant-document-send" aria-label={`Email move-in invoice for ${invoice.facility}, account ${invoice.account}`} disabled={sending} onClick={() => {
              if (!window.confirm("Email the invoice for " + zar.format(total) + " on account " + invoice.account + " to " + customerEmail + "?")) return;
              void send("/api/v1/accounts/" + encodeURIComponent(invoice.accountId) + "/documents",
                { documentType: "INVOICE", recipientEmail: customerEmail, ledgerEntryIds: invoice.lines.map(line => line.id) }, "Invoice emailed and saved under Documents.");
            }}>Email move-in invoice</button>
          </div>;
        })}
        {options.photoStores.map(store => <div className="tenant-document-action" key={store.id}>
          <h4><Camera size={20} aria-hidden="true" />Access photo</h4>
          <p>{store.name}</p>
          <p className="tenant-document-photo-expiry">Private upload link · Expires after 24 hours or one upload.</p>
          <button type="button" className="button tenant-document-send" aria-label={`Email photo link for ${store.name}`} disabled={sending} onClick={() => {
            if (!window.confirm("Email a private access photo link for " + store.name + " to " + customerEmail + "? A new link replaces the previous one.")) return;
            void send("/api/v1/access/hikcentral-face", { action: "email-photo", customerId, facilityId: store.id, version: store.version, recipientEmail: customerEmail },
              "Access photo link emailed. It expires after 24 hours or one upload.");
          }}>Email photo link</button>
        </div>)}
      </div>
    </section>}
    <div className="tenant-document-status" role="status">{sending ? "Sending…" : notice}</div>
    <section className="tenant-saved-documents" aria-label="Saved tenancy documents">
      <h3>Saved tenancy documents</h3>
      {error ? <div role="alert"><p>{error}</p><button type="button" className="button button-secondary"
        onClick={() => { setError(""); setDocuments(null); setAttempt(value => value + 1); }}>Retry</button></div>
        : documents === null ? <p role="status">Loading saved documents…</p>
        : documents.length === 0 ? <p className="empty-cell">No saved tenancy documents available.</p>
        : <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Document</th><th>Store and account</th><th>Date</th><th>Status</th><th>Download</th></tr></thead>
          <tbody>{documents.map(document => {
            const href = document.type === "LEASE_AGREEMENT"
              ? `/api/v1/documents/${encodeURIComponent(document.id)}/signed`
              : `${url}?download=${encodeURIComponent(document.id)}`;
            return <tr key={document.id}>
              <td>{labels[document.type]}{document.reference && <div>{document.reference}</div>}</td>
              <td>{document.facility}<div>{document.account}</div></td>
              <td>{formatSouthAfricaDate(document.date)}</td>
              <td>{document.status.replaceAll("_", " ").toLowerCase()}</td>
              <td><a className="button button-secondary" href={href} aria-label={`Download ${labels[document.type].toLowerCase()} (${document.format})`}>
                <Download size={14} aria-hidden="true" />{document.format}
              </a></td>
            </tr>;
          })}</tbody>
        </table></div>}
    </section>
  </>;
}
