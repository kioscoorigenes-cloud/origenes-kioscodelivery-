import React, { useCallback, useState } from 'react';
import { authedFetch } from '../utils/authedFetch';
import { CampoCodigoBarras } from './CampoCodigoBarras';

const money = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);

interface FichaApp {
  id: string;
  name: string;
  barcode: string;
  price: number;
  stockQty: number | null;
  inStock: boolean;
  image?: string;
  stockReal: number | null;
}

interface Verificacion {
  success: boolean;
  error?: string;
  barcode: string;
  starpos: { name: string; price: number | null; stock: number | null } | null;
  enLaApp: FichaApp | null;
}

/**
 * CONTEO RÁPIDO — puente para los productos con stock negativo en StarPOS.
 *
 * Un stock negativo en el POS significa que se vendió mercadería que nunca se
 * ingresó: el número no sirve y el sync no lo escribe, así que el producto se
 * queda sin stock usable hasta que alguien corrija el POS. Contar las unidades
 * de la góndola destraba la venta mientras tanto.
 *
 * Flujo: escanear → ver nombre, foto y lo que dice StarPOS → poner cuántas hay
 * → guardar. Usa la misma consulta que Verificar góndola (el cache del
 * catálogo se arma una vez y sirve para las dos pantallas).
 *
 * Lo que se guarda: stockQty, inStock y conteoApp. NO toca
 * manualStockOverride: ese exime al producto del sync para siempre, y acá
 * queremos lo contrario — que el sync siga descontando lo que se vende y que
 * el conteo se borre solo cuando StarPOS se arregle.
 */
export const ConteoRapido: React.FC<{ onToast?: (msg: string) => void }> = ({ onToast }) => {
  const [listo, setListo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [resumen, setResumen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [consultando, setConsultando] = useState(false);
  const [res, setRes] = useState<Verificacion | null>(null);
  const [cantidad, setCantidad] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [hecho, setHecho] = useState<{ nombre: string; cantidad: number; inStock: boolean } | null>(null);
  /** Cuántos se contaron en esta sesión, para no perder la cuenta del recorrido. */
  const [contadosEnLaSesion, setContadosEnLaSesion] = useState(0);

  const preparar = async () => {
    setPreparando(true);
    setError(null);
    try {
      const r = await authedFetch('/api/starpos/verificar-gondola/preparar', { method: 'POST' });
      const d = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo preparar.');
      setResumen(`${d.catalogo} códigos de StarPOS · ${d.stock} filas de stock · ${d.productos} productos de la app`);
      setListo(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo preparar.');
    } finally {
      setPreparando(false);
    }
  };

  const escanear = useCallback(async (code: string) => {
    setConsultando(true);
    setError(null);
    setRes(null);
    setHecho(null);
    setCantidad('');
    try {
      const r = await authedFetch(`/api/starpos/verificar-gondola?barcode=${encodeURIComponent(code)}`);
      const d: Verificacion = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo consultar.');
      setRes(d);
      setListo(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo consultar.');
    } finally {
      setConsultando(false);
    }
  }, []);

  const guardar = async () => {
    const p = res?.enLaApp;
    if (!p) return;
    // Un campo vacío NO es 0: sería apagar el producto sin querer.
    if (cantidad.trim() === '') {
      setError('Poné cuántas unidades hay.');
      return;
    }
    const n = Number(cantidad);
    if (!Number.isFinite(n) || n < 0) {
      setError('La cantidad tiene que ser 0 o más.');
      return;
    }

    setGuardando(true);
    setError(null);
    try {
      const r = await authedFetch('/api/starpos/conteo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, cantidad: Math.floor(n) }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo guardar el conteo.');

      setHecho({ nombre: p.name, cantidad: d.cantidad, inStock: d.inStock === true });
      setContadosEnLaSesion(c => c + 1);
      setRes(null);
      setCantidad('');
      onToast?.(`✓ ${p.name}: ${d.cantidad} u. contadas`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el conteo.');
    } finally {
      setGuardando(false);
    }
  };

  const p = res?.enLaApp ?? null;
  const starposStock = res?.starpos?.stock ?? null;

  return (
    <div className="space-y-3">
      <div>
        <h5 className="text-[11px] font-black text-slate-700 uppercase tracking-wide">Conteo rápido</h5>
        <p className="text-[10px] text-slate-500 font-semibold leading-relaxed">
          Escaneá y poné cuántas unidades hay en la góndola. Sirve mientras el stock
          siga mal cargado en StarPOS; cuando el POS se corrija, el conteo se borra solo.
        </p>
      </div>

      {!listo && (
        <button
          type="button"
          onClick={preparar}
          disabled={preparando}
          className="w-full rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-black text-white disabled:opacity-50"
        >
          {preparando ? 'Cargando catálogo…' : 'Empezar a contar'}
        </button>
      )}

      {resumen && (
        <p className="text-[10px] font-semibold text-slate-500">{resumen}</p>
      )}

      {listo && (
        <CampoCodigoBarras
          label="Escaneá el producto"
          onCodigo={escanear}
          disabled={consultando || guardando}
          textoBoton="Buscar"
        />
      )}

      {consultando && (
        <p className="text-[11px] font-bold text-slate-500">Buscando…</p>
      )}

      {error && (
        <p className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
          {error}
        </p>
      )}

      {hecho && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-2 space-y-0.5">
          <p className="text-[11px] font-black text-emerald-800">
            ✓ {hecho.nombre}: {hecho.cantidad} u.
          </p>
          <p className="text-[10px] font-semibold text-emerald-700">
            {hecho.inStock
              ? 'Ya se muestra en la tienda con ese stock.'
              : 'Queda oculto: con esa cantidad no alcanza para ofrecerlo.'}
          </p>
          {contadosEnLaSesion > 1 && (
            <p className="text-[10px] font-bold text-emerald-600">
              {contadosEnLaSesion} contados en esta vuelta.
            </p>
          )}
        </div>
      )}

      {/* Resultado del escaneo: qué producto es y cuánto dice StarPOS. */}
      {res && !p && (
        <p className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
          Ese código no lo tiene ningún producto de la app. Asignalo primero en
          "Verificar góndola".
        </p>
      )}

      {p && (
        <div className="rounded-xl border-2 border-slate-200 bg-white p-2.5 space-y-2.5">
          <div className="flex gap-2.5">
            {p.image ? (
              <img src={p.image} alt="" className="h-16 w-16 rounded-lg object-cover shrink-0 bg-slate-100" />
            ) : (
              <div className="h-16 w-16 rounded-lg bg-slate-100 shrink-0 flex items-center justify-center text-[10px] font-bold text-slate-400">
                sin foto
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-slate-900 leading-tight break-words">
                {p.name || '(sin nombre)'}
              </p>
              <p className="text-[11px] font-bold text-slate-500 tabular-nums break-all">{p.barcode}</p>
              <p className="text-xs font-bold text-slate-700 mt-0.5">
                {money(p.price)}
                {' · '}
                {p.stockQty != null ? `${p.stockQty} u. en la app` : 'sin stock cargado'}
              </p>
              <p className={`text-[11px] font-black ${starposStock != null && starposStock < 0 ? 'text-red-600' : 'text-slate-600'}`}>
                {starposStock != null
                  ? `StarPOS dice ${starposStock} u.`
                  : 'StarPOS no tiene stock para ese código'}
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
            <label htmlFor="conteo-cantidad" className="text-[10px] font-black text-slate-700 uppercase tracking-wide block">
              ¿Cuántos hay?
            </label>
            <div className="flex gap-2">
              <input
                id="conteo-cantidad"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                autoFocus
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !guardando) guardar(); }}
                placeholder="0"
                className="w-24 rounded-lg border-2 border-slate-300 px-2.5 py-2 text-sm font-black text-slate-900 tabular-nums outline-none focus:border-slate-800"
              />
              <button
                type="button"
                onClick={guardar}
                disabled={guardando}
                className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-black text-white disabled:opacity-50"
              >
                {guardando ? 'Guardando…' : 'Guardar conteo'}
              </button>
            </div>
            <p className="text-[9.5px] font-semibold text-slate-400 leading-relaxed">
              Se guarda como stock del producto. El sync le va a ir descontando lo que
              se venda por el POS desde ahora.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
