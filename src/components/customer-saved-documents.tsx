"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { z } from "zod";
import { formatSouthAfricaDate } from "@/lib/south-africa-time";

const documentList = z.object({ data: z.array(z.object({
  id: z.string(), type: z.enum(["LEASE_AGREEMENT", "INVOICE", "STATEMENT"]), reference: z.string().nullable(),
  status: z.string(), date: z.iso.datetime(), facility: z.string(), account: z.string(), format: z.enum(["PDF", "HTML"]),
})) });
type Document = z.infer<typeof documentList>["data"][number];
const labels = { LEASE_AGREEMENT: "Signed lease agreement", INVOICE: "Invoice", STATEMENT: "Statement" };

export function CustomerSavedDocuments({ customerId }: { customerId: string }) {
  const url = `/api/v1/customers/${encodeURIComponent(customerId)}/documents`;
  const [documents, setDocuments] = useState<Document[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 403 ? "You don’t have access to these documents." : "Saved documents could not be loaded.");
        const result = documentList.parse(await response.json());
        if (!controller.signal.aborted) setDocuments(result.data);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error && error.message === "You don’t have access to these documents."
          ? error.message : "Saved documents could not be loaded.");
      }
    }
    void load();
    return () => controller.abort();
  }, [url, attempt]);

  return <section aria-label="Saved tenancy documents">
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
  </section>;
}
