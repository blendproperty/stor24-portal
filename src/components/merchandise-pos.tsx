"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { Barcode, Box, Boxes, CreditCard, History, LockKeyhole, LogOut, Maximize, PackageCheck, PackageOpen, Plus, ShoppingBag, WrapText } from "lucide-react";
import type { serializePosSale } from "@/lib/merchandise-pos";
import styles from "./merchandise-pos.module.css";

type Sale = ReturnType<typeof serializePosSale>;
type Product = {
  id: string; name: string; sku: string; category: string; barcode: string | null;
  imageUrl: string | null; unitPrice: string; available: number;
};
type Facility = { id: string; name: string; units: { id: string; number: string }[]; products: Product[]; sales: Sale[] };
type CartLine = { product: Product; quantity: number };

const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });
const localDate = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
});
const login = "/login?next=%2Fpos%2Fmerchandise";
const categoryIcons = new Map([
  ["Moving boxes", Box], ["Boxes", Box], ["Padlocks", LockKeyhole], ["Locks", LockKeyhole],
  ["Protection materials", WrapText], ["Packing accessories", PackageCheck], ["Packing", PackageCheck],
]);

function downloadReceipt(store: string, sale: Sale) {
  const text = [
    "STOR24 | Merchandise sale receipt",
    store, ...(sale.unitNumber ? [`Unit ${sale.unitNumber}`] : []),
    localDate.format(new Date(sale.createdAt)), `Sale ${sale.id}`,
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

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

export function MerchandisePos({ facilities, enabled }: { facilities: Facility[]; enabled: boolean }) {
  const [facilityId, setFacilityId] = useState(facilities[0]?.id);
  const facility = facilities.find(store => store.id === facilityId) ?? facilities[0];
  if (!facility) return <main className={styles.noStore}><h1>Merchandise POS</h1><p>No active store is assigned to your account.</p><a href={login}>Return to sign-in</a></main>;

  return <Terminal key={facility.id} facility={facility} facilities={facilities} enabled={enabled} selectStore={setFacilityId} />;
}

function Terminal({ facility, facilities, enabled, selectStore }: {
  facility: Facility; facilities: Facility[]; enabled: boolean; selectStore: (id: string) => void;
}) {
  const router = useRouter();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [unitId, setUnitId] = useState("");
  const [checkout, setCheckout] = useState(false);
  const [reference, setReference] = useState("");
  const [paid, setPaid] = useState("");
  const [error, setError] = useState("");
  const [scanMessage, setScanMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [completed, setCompleted] = useState<{ receipt: Sale; lines: CartLine[] } | null>(null);
  const saving = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const slip = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const categories = [...new Set(facility.products.map(product => product.category).filter(Boolean))].sort();
  const matches = facility.products.filter(product =>
    (!category || category === product.category || Boolean(term)) &&
    (!term || [product.name, product.sku, product.barcode].some(value => value?.toLowerCase().includes(term))));
  const receipt = completed?.receipt;
  const needsRefresh = Boolean(receipt && !facility.sales.some(sale => sale.id === receipt.id));
  const history = needsRefresh && receipt ? [receipt, ...facility.sales].slice(0, 20) : facility.sales;
  const total = cart.reduce((sum, line) => sum + Math.round(Number(line.product.unitPrice) * 100) * line.quantity, 0) / 100;
  const itemCount = cart.reduce((count, line) => count + line.quantity, 0);
  const unit = facility.units.find(candidate => candidate.id === unitId);
  const stock = new Map(facility.products.map(product => {
    const recentSaleQuantity = needsRefresh ? completed?.lines.find(line => line.product.id === product.id)?.quantity ?? 0 : 0;
    return [product.id, Math.max(0, product.available - recentSaleQuantity)] as const;
  }));
  const staleBasket = cart.some(line => {
    const current = facility.products.find(product => product.id === line.product.id);
    return !current || current.unitPrice !== line.product.unitPrice || line.quantity > (stock.get(line.product.id) ?? 0);
  });

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible" && navigator.onLine && !checkout && !saving.current) router.refresh();
    }
    const timer = window.setInterval(refresh, 45_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [checkout, router]);

  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) (checkout ? slip : search).current?.focus();
  }, [checkout]);

  useEffect(() => {
    const update = () => setFullScreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  async function toggleFullScreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setError("Fullscreen is unavailable in this window. You can still leave the terminal open."); }
  }

  async function signOut() {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok && response.status !== 401) throw new Error();
      window.location.replace(login);
    } catch { setError("Could not sign out. Check your connection and try again."); }
  }

  function changeQuantity(product: Product, adjustment: 1 | -1) {
    setCart(current => {
      const line = current.find(item => item.product.id === product.id);
      const quantity = (line?.quantity ?? 0) + adjustment;
      if (adjustment === 1 && (quantity > Math.min(stock.get(product.id) ?? 0, 100) || (!line && current.length >= 50))) return current;
      if (!quantity) return current.filter(item => item.product.id !== product.id);
      if (!line) return [...current, { product, quantity }];
      return current.map(item => item === line ? { ...item, quantity } : item);
    });
  }

  function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!term || pending || checkout) return;
    const exact = facility.products.filter(product => product.barcode?.toLowerCase() === term || product.sku.toLowerCase() === term);
    if (exact.length === 1) {
      const product = exact[0];
      const quantity = cart.find(line => line.product.id === product.id)?.quantity ?? 0;
      if (quantity >= Math.min(stock.get(product.id) ?? 0, 100) || (!quantity && cart.length >= 50)) {
        setScanMessage(`Cannot add another ${product.name}.`);
        return;
      }
      changeQuantity(product, 1);
      setScanMessage(`${product.name} added to the basket.`);
      setQuery("");
    } else if (!exact.length) setScanMessage("No exact barcode or SKU match. Select a product below.");
    else setScanMessage("More than one product matches this code. Select the correct product below.");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || !online || saving.current || !cart.length || total <= 0) return;
    if (!unit) {
      setError("Select the unit for this sale before recording payment.");
      setCheckout(false);
      return;
    }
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
          facilityId: facility.id, unitId: unit.id, terminalReference: reference, paidAmount,
          items: cart.map(({ product, quantity }) => ({ productId: product.id, unitPrice: product.unitPrice, quantity })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(response.status === 422
        ? "Enter the transaction reference from the terminal slip. Use 6–32 letters, numbers or hyphens."
        : result.error?.message);
      setCompleted({ receipt: result.data, lines: cart });
      setCart([]);
      setUnitId("");
      setReference("");
      setPaid("");
      setQuery("");
      setCheckout(false);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error && failure.message && !(failure instanceof SyntaxError) && !(failure instanceof TypeError)
        ? failure.message
        : "Could not confirm the sale. Keep the slip and retry with the same reference or check Recent sales before charging again.");
      router.refresh();
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function resetBasket() {
    setCart([]);
    setUnitId("");
    setCheckout(false);
    setReference("");
    setPaid("");
    setError("");
    search.current?.focus();
  }

  return <main className={styles.screen}>
    <header className={styles.top}>
      <div className={styles.identity}>
        <Image src="/brand/stor24-logo-white.svg" alt="STOR24" width={138} height={36} unoptimized />
        <h1>Merchandise POS</h1>
      </div>
      <label className={styles.store}><span>Store</span>
        <select aria-label="Store" disabled={Boolean(cart.length) || pending} value={facility.id} onChange={event => selectStore(event.target.value)}>
          {facilities.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
        </select>
      </label>
      <div className={styles.tools}>
        <span className={styles.state} data-open={online && enabled}>{!online ? "Offline" : enabled ? "Ready to sell" : "Sales paused"}</span>
        <button type="button" onClick={toggleFullScreen}><Maximize size={17} aria-hidden="true" />{fullScreen ? "Exit full screen" : "Full screen"}</button>
        <button type="button" disabled={pending || Boolean(cart.length)} onClick={signOut}><LogOut size={17} aria-hidden="true" />Sign out</button>
      </div>
    </header>

    <div className={styles.terminal}>
      <section className={styles.catalogue} aria-labelledby="pos-catalogue">
        <div className={styles.heading}><h2 id="pos-catalogue">Products</h2><p>Tap a product or scan its barcode</p></div>
        <form onSubmit={scan}>
          <label className={styles.search}>
            <Barcode size={24} aria-hidden="true" />
            <input aria-label="Search or scan a barcode" ref={search} type="search" disabled={checkout} value={query}
              onChange={event => { setQuery(event.target.value); setScanMessage(""); }} placeholder="Scan barcode, search product or SKU" />
          </label>
        </form>
        <p className={styles.scanStatus} role="status">{scanMessage}</p>
        <div className={styles.categories} role="group" aria-label="Product categories">
          <button type="button" aria-pressed={!category} onClick={() => { setCategory(""); setQuery(""); }}>All products</button>
          {categories.map(value => <button key={value} type="button" aria-pressed={category === value} onClick={() => { setCategory(value); setQuery(""); }}>{value}</button>)}
        </div>
        {matches.length ? <div className={styles.products}>
          {matches.map(product => {
            const quantity = cart.find(item => item.product.id === product.id)?.quantity ?? 0;
            const available = stock.get(product.id) ?? 0;
            const remaining = Math.max(0, available - quantity);
            const photo = product.imageUrl?.startsWith("https://") || product.imageUrl?.startsWith("/") && !product.imageUrl.startsWith("//") ? product.imageUrl : null;
            const ProductIcon = categoryIcons.get(product.category) ?? PackageOpen;
            return <button type="button" className={styles.product} key={product.id}
              disabled={pending || checkout || quantity >= Math.min(available, 100) || (!quantity && cart.length >= 50)}
              onClick={event => {
                changeQuantity(product, 1);
                setScanMessage("");
                if (event.detail && window.matchMedia("(pointer: fine)").matches) search.current?.focus();
              }} aria-label={`Add ${product.name} to sale`}>
              <span className={styles.image}>
                {photo ? <Image src={photo} alt="" width={220} height={130} unoptimized /> : <ProductIcon size={44} aria-hidden="true" />}
                <span className={styles.stock} data-low={remaining <= 3}>{remaining ? `${remaining} left` : "0 left"}</span>
              </span>
              <span className={styles.productText}><small>{product.sku}</small><strong>{product.name}</strong></span>
              <span className={styles.price}><b>{money.format(Number(product.unitPrice))}</b><span aria-hidden="true"><Plus size={20} /></span></span>
            </button>;
          })}
        </div> : <p className={styles.empty}>No products match your search.</p>}
      </section>

      <section className={styles.basket} aria-labelledby="pos-basket">
        <div className={styles.basketTitle}><ShoppingBag size={22} aria-hidden="true" /><h2 id="pos-basket">Current sale</h2><span>{itemCount} {itemCount === 1 ? "item" : "items"}</span></div>
        {cart.length ? <ul className={styles.lines}>{cart.map(({ product, quantity }) =>
          <li key={product.id}>
            <div><strong>{product.name}</strong><small>{money.format(Number(product.unitPrice))} each</small></div>
            <b>{money.format(Number(product.unitPrice) * quantity)}</b>
            <div className={styles.quantity}>
              <button type="button" disabled={pending || checkout} aria-label={`Remove one ${product.name}`} onClick={() => changeQuantity(product, -1)}>−</button>
              <span>{quantity}</span>
              <button type="button" disabled={pending || checkout || quantity >= Math.min(stock.get(product.id) ?? 0, 100)} aria-label={`Add one ${product.name}`} onClick={() => changeQuantity(product, 1)}>+</button>
            </div>
          </li>
        )}</ul> : <div className={styles.empty}><Boxes size={34} aria-hidden="true" /><p>Scan or tap a product to start.</p></div>}
        <div className={styles.basketFooter}>
          <label className={styles.unit}>Unit number
            <select value={unit?.id ?? ""} disabled={pending || checkout} onChange={event => setUnitId(event.target.value)} required>
              <option value="">Select a unit</option>
              {facility.units.map(candidate => <option value={candidate.id} key={candidate.id}>{candidate.number}</option>)}
            </select>
          </label>
          <div className={styles.total}><span>Total due</span><strong aria-live="polite">{money.format(total)}</strong></div>
          {staleBasket && <p className={styles.warning} role="status">Stock or prices have changed. Check the basket before taking payment.</p>}
          {!checkout ? <>
            <button type="button" className={styles.pay} disabled={!enabled || !online || !unit || staleBasket || !cart.length || total <= 0}
              onClick={() => { setCheckout(true); setError(""); }}><CreditCard size={21} aria-hidden="true" />{enabled ? "Card checkout" : "Sales paused"}</button>
            {Boolean(cart.length) && <button className={styles.secondary} type="button" onClick={resetBasket}>Clear basket</button>}
          </> : <form onSubmit={save} className={styles.payment}>
            <p>Enter the reference and amount from the approved card-terminal slip.</p>
            <fieldset disabled={pending}>
              <label>Terminal transaction reference
                <input ref={slip} value={reference} onChange={event => setReference(event.target.value)} autoComplete="off" maxLength={32} minLength={6} required />
              </label>
              <label>Approved amount (R)
                <input value={paid} onChange={event => setPaid(event.target.value)} inputMode="decimal" autoComplete="off" maxLength={10} required />
              </label>
              <button type="submit" className={styles.pay} disabled={!enabled || !online}>{pending ? "Recording…" : "Record card sale"}</button>
            </fieldset>
            <button className={styles.secondary} type="button" disabled={pending} onClick={() => { setCheckout(false); setError(""); }}>Back to basket</button>
          </form>}
          {!enabled && <p className={styles.pause}>Use the existing store payment process while recording is paused.</p>}
          {error && <p className={styles.warning} role="alert">{error}</p>}
          {receipt && !cart.length && <div className={styles.saved} role="status"><strong>Sale recorded</strong><button type="button" onClick={() => downloadReceipt(facility.name, receipt)}>Download receipt</button></div>}
        </div>
        <details className={styles.history} id="pos-history">
          <summary><History size={17} aria-hidden="true" />Recent sales</summary>
          {history.length ? <ul>{history.map(sale => <li key={sale.id}>
            <div><strong>{money.format(Number(sale.total))}</strong><small>{sale.unitNumber ? `Unit ${sale.unitNumber} · ` : ""}{localDate.format(new Date(sale.createdAt))} · {sale.terminalReference}</small></div>
            <button type="button" aria-label={`Download receipt for ${sale.terminalReference}`} onClick={() => downloadReceipt(facility.name, sale)}>Receipt</button>
          </li>)}</ul> : <p>No recorded sales for this store.</p>}
        </details>
      </section>
    </div>
  </main>;
}
