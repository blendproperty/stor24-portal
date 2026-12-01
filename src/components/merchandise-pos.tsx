"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Barcode, PackageOpen } from "lucide-react";
import type { serializePosSale } from "@/lib/merchandise-pos";
import styles from "./merchandise-pos.module.css";

type Sale = ReturnType<typeof serializePosSale>;
type Product = {
  id: string; name: string; sku: string; category: string; barcode: string | null;
  unitPrice: string; available: number;
};
type Facility = { id: string; name: string; products: Product[]; sales: Sale[] };
type CartLine = { product: Product; quantity: number };

const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const localDate = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
});

function downloadReceipt(store: string, sale: Sale) {
  const text = [
    "STOR24 | Merchandise sale receipt",
    store, localDate.format(new Date(sale.createdAt)), `Sale ${sale.id}`,
    `Card terminal reference ${sale.terminalReference}`, "",
    ...sale.items.map(item => `${item.quantity} × ${item.name} (${item.sku}) at ${money.format(Number(item.unitPriceZar))}  ${money.format(Number(item.lineTotalZar))}`),
    "", `Total paid ${money.format(Number(sale.total))}`,
    "Keep the card terminal slip with this sale record.",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `STOR24-sale-${sale.id}.txt`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MerchandisePos({ facilities, enabled }: { facilities: Facility[]; enabled: boolean }) {
  const [facilityId, setFacilityId] = useState(facilities[0]?.id ?? "");
  const [pending, setPending] = useState(false);
  const facility = facilities.find(store => store.id === facilityId);
  if (!facility) return <p className="panel">No active store is available for your account.</p>;

  return <>
    {facilities.length > 1 && <label className={styles.store}>Store
      <select disabled={pending} value={facility.id} onChange={event => setFacilityId(event.target.value)}>
        {facilities.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
      </select>
    </label>}
    <Terminal key={facility.id} facility={facility} enabled={enabled} pending={pending} setPending={setPending} />
  </>;
}

function Terminal({ facility, enabled, pending, setPending }: { facility: Facility; enabled: boolean; pending: boolean; setPending: (value: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [reference, setReference] = useState("");
  const [paid, setPaid] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const saving = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches = facility.products.filter(product =>
    [product.name, product.sku, product.barcode, product.category].some(value => value?.toLowerCase().includes(term)));
  const history = receipt ? [receipt, ...facility.sales.filter(sale => sale.id !== receipt.id)].slice(0, 20) : facility.sales;
  const total = cart.reduce((sum, line) => sum + Math.round(Number(line.product.unitPrice) * 100) * line.quantity, 0) / 100;

  function changeQuantity(product: Product, adjustment: 1 | -1) {
    setCart(current => {
      const line = current.find(item => item.product.id === product.id);
      const quantity = (line?.quantity ?? 0) + adjustment;
      if (adjustment === 1 && (quantity > Math.min(product.available, 100) || (!line && current.length >= 50))) return current;
      if (!quantity) return current.filter(item => item.product.id !== product.id);
      if (!line) return [...current, { product, quantity }];
      return current.map(item => item === line ? { ...item, quantity } : item);
    });
  }

  function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!term || pending) return;
    const exact = matches.filter(product => product.barcode?.toLowerCase() === term || product.sku.toLowerCase() === term);
    if (exact.length === 1) {
      changeQuantity(exact[0], 1);
      setQuery("");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || saving.current || !cart.length || total <= 0) return;
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(paid.trim())) {
      setError("Enter the amount shown on the approved terminal slip.");
      return;
    }
    const paidAmount = Number(paid.trim().replace(",", ".")).toFixed(2);
    if (paidAmount !== total.toFixed(2)) {
      setError("The amount on the terminal slip must match the sale total.");
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/v1/operations/merchandise-pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          facilityId: facility.id, terminalReference: reference, paidAmount,
          items: cart.map(({ product, quantity }) => ({ productId: product.id, unitPrice: product.unitPrice, quantity })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(response.status === 422
        ? "Enter the transaction reference from the terminal slip. Use 6–32 letters, numbers or hyphens."
        : result.error?.message);
      setReceipt(result.data);
      setCart([]);
      setReference("");
      setPaid("");
      setQuery("");
      router.refresh();
      search.current?.focus();
    } catch (failure) {
      setError(failure instanceof Error && failure.message && !(failure instanceof SyntaxError) && !(failure instanceof TypeError)
        ? failure.message
        : "Could not confirm the sale. Keep the slip and retry with the same reference or check Recent sales before charging again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <>
    {!enabled && <p className={styles.notice} role="status"><strong>Catalogue preview.</strong> Sale recording is paused. Use the existing store process for payments.</p>}
    <div className={styles.terminal}>
      <section className={`panel ${styles.catalogue}`} aria-labelledby="pos-catalogue">
        <div className={styles.heading}><div><h2 id="pos-catalogue">Products</h2><p>{facility.name}</p></div><PackageOpen aria-hidden="true" /></div>
        <form onSubmit={scan}>
          <label className={styles.field}>Search or scan a barcode
            <span className={styles.search}><Barcode size={20} aria-hidden="true" />
              <input ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Product name, SKU or barcode" />
            </span>
          </label>
        </form>
        {matches.length ? <div className={styles.products}>
          {matches.map(product => {
            const quantity = cart.find(item => item.product.id === product.id)?.quantity ?? 0;
            return <button type="button" className={styles.product} key={product.id}
              disabled={pending || quantity >= Math.min(product.available, 100) || (!quantity && cart.length >= 50)}
              onClick={() => changeQuantity(product, 1)} aria-label={`Add ${product.name} to sale`}>
              <small>{product.sku}</small>
              <strong>{product.name}</strong>
              <span className={styles.productPrice}><b>{money.format(Number(product.unitPrice))}</b><span>{product.available ? `${product.available} in stock` : "Out of stock"}</span></span>
            </button>;
          })}
        </div> : <p>No products match your search.</p>}
      </section>
      <section className={`panel ${styles.basket}`} aria-labelledby="pos-basket">
        <h2 id="pos-basket">Current sale</h2>
        {cart.length ? <ul className={styles.lines}>{cart.map(({ product, quantity }) => {
          const available = facility.products.find(item => item.id === product.id)?.available ?? 0;
          return <li key={product.id}>
            <div><strong>{product.name}</strong><small>{money.format(Number(product.unitPrice))} each</small></div>
            <div className={styles.quantity}>
              <button type="button" disabled={pending} aria-label={`Remove one ${product.name}`} onClick={() => changeQuantity(product, -1)}>−</button>
              <span>{quantity}</span>
              <button type="button" disabled={pending || quantity >= Math.min(available, 100)} aria-label={`Add one ${product.name}`} onClick={() => changeQuantity({ ...product, available }, 1)}>+</button>
            </div>
          </li>;
        })}</ul> : <p className={styles.empty}>Add products to start a sale.</p>}
        <div className={styles.total}><span>Total</span><strong>{money.format(total)}</strong></div>
        {enabled && <form onSubmit={save} className={styles.payment}>
          <h3>Card payment</h3>
          <p>After approval on the store card terminal, enter the transaction reference and amount from the slip.</p>
          <fieldset disabled={pending || !cart.length}>
            <label className={styles.field}>Terminal transaction reference
              <input value={reference} onChange={event => setReference(event.target.value)} autoComplete="off" maxLength={32} minLength={6} required />
            </label>
            <label className={styles.field}>Approved amount (R)
              <input value={paid} onChange={event => setPaid(event.target.value)} inputMode="decimal" autoComplete="off" maxLength={10} required />
            </label>
            <button type="submit" className="button button-primary" disabled={total <= 0}>{pending ? "Recording…" : "Record card sale"}</button>
          </fieldset>
        </form>}
        {error && <p className={styles.notice} role="alert">{error}</p>}
        {receipt && <p className={styles.saved} role="status"><strong>Sale recorded.</strong> <button type="button" className="button button-secondary" onClick={() => downloadReceipt(facility.name, receipt)}>Download receipt</button></p>}
      </section>
    </div>
    <section className="panel" aria-labelledby="pos-history">
      <div className={styles.heading}><h2 id="pos-history">Recent sales</h2><button type="button" className="button button-secondary" disabled={pending} onClick={() => router.refresh()}>Refresh</button></div>
      {history.length ? <ul className={styles.history}>{history.map(sale => <li key={sale.id}>
        <div><strong>{money.format(Number(sale.total))}</strong><small>{localDate.format(new Date(sale.createdAt))} · {sale.terminalReference}</small></div>
        <button type="button" className="button button-secondary" aria-label={`Download receipt for ${sale.terminalReference}`} onClick={() => downloadReceipt(facility.name, sale)}>Download receipt</button>
      </li>)}</ul> : <p>No recorded counter sales for this store.</p>}
    </section>
  </>;
}
