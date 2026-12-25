import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * Revisión de precios bloqueados por el sync de StarPOS.
 * El sync bloquea una actualización cuando el precio de StarPOS es >30% menor
 * al actual (suele ser un match equivocado) y lo deja en /priceFlagged.
 * Acá el admin decide: aceptar el precio de StarPOS o fijar un precio a mano.
 */
interface FlaggedPrice {
  productId: string;
  productName: string;
  currentPrice: number;
  starposPrice: number;
  starposName: string;
  dropPercent: number;
  flaggedAt: string;
}

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR');

export const PriceFlaggedReview: React.FC<{ onToast?: (msg: string) => void }> = ({ onToast }) => {
  const [items, setItems] = useState<FlaggedPrice[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [manualPrice, setManualPrice] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'priceFlagged'), where('reviewed', '==', false));
    return onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ ...(d.data() as FlaggedPrice), productId: d.id }));
      list.sort((a, b) => b.dropPercent - a.dropPercent);
      setItems(list);
      setLoadError(null);
    }, (err) => setLoadError(err.message));
  }, []);

  const markReviewed = (id: string, decision: 'accepted_starpos' | 'manual_price', price: number) =>
    setDoc(doc(db, 'priceFlagged', id), {
      reviewed: true, decision, finalPrice: price, reviewedAt: new Date().toISOString(),
    }, { merge: true });

  const acceptStarpos = async (it: FlaggedPrice) => {
    setBusyId(it.productId);
    try {
      await updateDoc(doc(db, 'products', it.productId), { price: it.starposPrice });
      await markReviewed(it.productId, 'accepted_starpos', it.starposPrice);
      onToast?.(`"${it.productName}" ahora cuesta ${fmt(it.starposPrice)}`);
    } catch (e: any) {
      onToast?.(`No se pudo actualizar: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  };

  const fixManual = async (it: FlaggedPrice) => {
    const raw = manualPrice[it.productId] ?? String(it.currentPrice);
    const price = Number(raw.replace(/[^\d]/g, ''));
    if (!Number.isFinite(price) || price <= 0) {
      onToast?.('Ingresá un precio válido.');
      return;
    }
    setBusyId(it.productId);
    try {
      // manualPriceOverride: el sync deja de tocar el precio de este producto.
      await updateDoc(doc(db, 'products', it.productId), {
        price,
        manualPriceOverride: true,
        manualPriceOverrideAt: new Date().toISOString(),
      });
      await markReviewed(it.productId, 'manual_price', price);
      onToast?.(`"${it.productName}" queda fijo en ${fmt(price)}`);
    } catch (e: any) {
      onToast?.(`No se pudo guardar: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
      <div>
        <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
          ⛔ Precios bloqueados para revisar {items.length > 0 && <span className="text-amber-600">({items.length})</span>}
        </h4>
        <p className="text-[10.5px] text-slate-500 font-semibold mt-1 leading-relaxed">
          El sync no aplicó estos precios porque StarPOS los tiene más de un 30% más baratos. Casi siempre es porque se emparejó con otro producto.
        </p>
      </div>

      {loadError && <p className="text-[11px] text-red-600 font-bold">No se pudieron leer: {loadError}</p>}
      {!loadError && items.length === 0 && (
        <p className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
          ✓ No hay precios pendientes de revisión.
        </p>
      )}

      {items.map(it => (
        <div key={it.productId} className="border border-slate-200 rounded-xl p-3 space-y-2">
          <div className="flex justify-between gap-2">
            <p className="text-xs font-black text-slate-800 leading-tight">{it.productName}</p>
            <span className="text-[10px] font-black text-red-600 shrink-0">−{it.dropPercent}%</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="block text-[9px] font-black text-slate-400 uppercase">Precio en la app</span>
              <b className="text-slate-800">{fmt(it.currentPrice)}</b>
            </div>
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="block text-[9px] font-black text-slate-400 uppercase">StarPOS</span>
              <b className="text-slate-800">{fmt(it.starposPrice)}</b>
              <span className="block text-[9.5px] text-slate-500 truncate" title={it.starposName}>{it.starposName}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <button
              type="button"
              disabled={busyId === it.productId}
              onClick={() => acceptStarpos(it)}
              className="min-h-[40px] px-3 text-[11px] font-black rounded-lg bg-[#1E3A5F] text-white disabled:opacity-50"
            >
              Usar {fmt(it.starposPrice)}
            </button>
            <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
              <input
                inputMode="numeric"
                aria-label={`Precio manual para ${it.productName}`}
                value={manualPrice[it.productId] ?? String(it.currentPrice)}
                onChange={e => setManualPrice(m => ({ ...m, [it.productId]: e.target.value }))}
                className="w-24 min-h-[40px] px-2 text-xs font-bold border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                disabled={busyId === it.productId}
                onClick={() => fixManual(it)}
                className="min-h-[40px] px-3 text-[11px] font-black rounded-lg border border-[#1E3A5F] text-[#1E3A5F] disabled:opacity-50"
              >
                Fijar a mano
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};
