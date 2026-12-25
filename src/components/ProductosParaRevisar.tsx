import React, { useEffect, useState } from 'react';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { BarcodeCapture } from './BarcodeCapture';

/**
 * Dos listas que deja armadas el sync de StarPOS en settings/starpos_revision:
 *
 *  1. Productos sin código de barras: no se pueden cruzar con StarPOS, así que
 *     nunca reciben precio ni stock. Se resuelven escaneándolos acá.
 *  2. Productos con stock negativo en StarPOS: mercadería vendida sin haber
 *     sido ingresada al POS. El sync no los toca; se corrigen en StarPOS.
 *
 * Todo es de solo lectura salvo el botón de cargar código de barras.
 */
interface SinBarcode { id: string; name: string; price: number }
interface StockNegativo { name: string; barcode: string; units: number }

interface Revision {
  actualizadoEn?: string;
  sinBarcode?: SinBarcode[];
  sinBarcodeTotal?: number;
  stockNegativo?: StockNegativo[];
  stockNegativoTotal?: number;
}

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR');

const fechaCorta = (iso?: string) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
};

export const ProductosParaRevisar: React.FC<{ onToast?: (msg: string) => void }> = ({ onToast }) => {
  const [rev, setRev] = useState<Revision | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [guardados, setGuardados] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verTodosSinBarcode, setVerTodosSinBarcode] = useState(false);
  const [verTodosNegativos, setVerTodosNegativos] = useState(false);

  useEffect(() => {
    return onSnapshot(
      doc(db, 'settings', 'starpos_revision'),
      snap => { setRev(snap.exists() ? (snap.data() as Revision) : {}); setLoadError(null); },
      err => setLoadError(err.message)
    );
  }, []);

  const guardarBarcode = async (p: SinBarcode, code: string) => {
    setBusyId(p.id);
    try {
      await updateDoc(doc(db, 'products', p.id), { barcode: code });
      setGuardados(g => ({ ...g, [p.id]: code }));
      setAbierto(null);
      onToast?.(`"${p.name}" quedó con el código ${code}. El próximo sync le trae precio y stock.`);
    } catch (e: any) {
      onToast?.(`No se pudo guardar el código: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  };

  const sinBarcode = rev?.sinBarcode ?? [];
  const negativos = rev?.stockNegativo ?? [];
  const totalSinBarcode = rev?.sinBarcodeTotal ?? sinBarcode.length;
  const totalNegativos = rev?.stockNegativoTotal ?? negativos.length;
  const actualizado = fechaCorta(rev?.actualizadoEn);

  const TOPE_VISIBLE = 25;
  const sinBarcodeVisibles = verTodosSinBarcode ? sinBarcode : sinBarcode.slice(0, TOPE_VISIBLE);
  const negativosVisibles = verTodosNegativos ? negativos : negativos.slice(0, TOPE_VISIBLE);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 shadow-xs">
      <div>
        <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">🔎 Productos para revisar</h4>
        <p className="text-[10.5px] text-slate-500 font-semibold mt-1 leading-relaxed">
          Las arma el sync de StarPOS{actualizado ? `, última vez el ${actualizado}` : ''}.
        </p>
      </div>

      {loadError && <p className="text-[11px] text-red-600 font-bold">No se pudieron leer: {loadError}</p>}

      {!loadError && rev && !rev.actualizadoEn && (
        <p className="text-[11px] text-slate-600 font-bold bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
          Todavía no corrió ningún sync de stock. Las listas aparecen después del primero.
        </p>
      )}

      {/* ── 1. Sin código de barras ───────────────────────────── */}
      <section className="space-y-2">
        <div>
          <h5 className="text-[11px] font-black text-slate-700 uppercase tracking-wide">
            Sin código de barras {totalSinBarcode > 0 && <span className="text-amber-600">({totalSinBarcode})</span>}
          </h5>
          <p className="text-[10px] text-slate-500 font-semibold leading-relaxed">
            Sin código no se pueden cruzar con StarPOS: no reciben precio ni stock. Escaneá el código y el sync hace el resto.
          </p>
        </div>

        {totalSinBarcode === 0 ? (
          <p className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
            ✓ Todos los productos tienen código de barras.
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {sinBarcodeVisibles.map(p => (
                <li key={p.id} className="p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800 leading-tight truncate" title={p.name}>
                        {p.name || '(sin nombre)'}
                      </p>
                      <span className="text-[10.5px] font-bold text-slate-500">{fmt(p.price)}</span>
                    </div>
                    {guardados[p.id] ? (
                      <span className="text-[10.5px] font-black text-emerald-700 shrink-0">✓ {guardados[p.id]}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => setAbierto(abierto === p.id ? null : p.id)}
                        className="min-h-[40px] px-3 text-[11px] font-black rounded-lg bg-[#1E3A5F] text-white shrink-0 disabled:opacity-50"
                      >
                        {abierto === p.id ? 'Cerrar' : '📷 Cargar código'}
                      </button>
                    )}
                  </div>
                  {abierto === p.id && !guardados[p.id] && (
                    <BarcodeCapture
                      label={`Código de barras de ${p.name}`}
                      onDetected={code => guardarBarcode(p, code)}
                      onCancel={() => setAbierto(null)}
                    />
                  )}
                </li>
              ))}
            </ul>
            {!verTodosSinBarcode && sinBarcode.length > TOPE_VISIBLE && (
              <button
                type="button"
                onClick={() => setVerTodosSinBarcode(true)}
                className="text-[11px] font-black text-[#1E3A5F] underline"
              >
                Ver los {sinBarcode.length} de la lista
              </button>
            )}
            {totalSinBarcode > sinBarcode.length && (
              <p className="text-[10px] text-slate-400 font-semibold">
                Se muestran {sinBarcode.length} de {totalSinBarcode}.
              </p>
            )}
          </>
        )}
      </section>

      {/* ── 2. Stock negativo ─────────────────────────────────── */}
      <section className="space-y-2 pt-1 border-t border-slate-100">
        <div className="pt-2">
          <h5 className="text-[11px] font-black text-slate-700 uppercase tracking-wide">
            Stock negativo en StarPOS {totalNegativos > 0 && <span className="text-amber-600">({totalNegativos})</span>}
          </h5>
          <p className="text-[10px] text-slate-500 font-semibold leading-relaxed">
            Corregir la cantidad en StarPOS; el sync lo toma solo.
          </p>
        </div>

        {totalNegativos === 0 ? (
          <p className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
            ✓ No hay productos con stock negativo.
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {negativosVisibles.map(n => (
                <li key={n.barcode} className="p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-800 leading-tight truncate" title={n.name}>
                      {n.name || '(sin nombre)'}
                    </p>
                    <span className="text-[10px] font-semibold text-slate-400 tabular-nums">{n.barcode}</span>
                  </div>
                  <span className="text-[11px] font-black text-red-600 shrink-0 tabular-nums">
                    {n.units} u.
                  </span>
                </li>
              ))}
            </ul>
            {!verTodosNegativos && negativos.length > TOPE_VISIBLE && (
              <button
                type="button"
                onClick={() => setVerTodosNegativos(true)}
                className="text-[11px] font-black text-[#1E3A5F] underline"
              >
                Ver los {negativos.length} de la lista
              </button>
            )}
            {totalNegativos > negativos.length && (
              <p className="text-[10px] text-slate-400 font-semibold">
                Se muestran {negativos.length} de {totalNegativos}.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
};
