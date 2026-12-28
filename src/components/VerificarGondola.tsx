import React, { useCallback, useState } from 'react';
import { authedFetch } from '../utils/authedFetch';
import { CampoCodigoBarras } from './CampoCodigoBarras';
import { ConfirmarCodigoStarPOS } from './ConfirmarCodigoStarPOS';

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

interface Parecido extends FichaApp {
  coincidencias: number;
  mismoPrecio: boolean;
}

interface Verificacion {
  success: boolean;
  error?: string;
  barcode: string;
  starpos: { name: string; price: number | null; stock: number | null } | null;
  enLaApp: FichaApp | null;
  parecidos: Parecido[];
  cargadoEn?: string;
}

/** Tarjeta de un producto de la app: foto, nombre, código, precio y stock. */
const TarjetaApp: React.FC<{ p: FichaApp; children?: React.ReactNode }> = ({ p, children }) => (
  <div className="rounded-xl border-2 border-slate-200 bg-white p-2.5 flex gap-2.5">
    {p.image ? (
      <img src={p.image} alt="" className="h-16 w-16 rounded-lg object-cover shrink-0 bg-slate-100" />
    ) : (
      <div className="h-16 w-16 rounded-lg bg-slate-100 shrink-0 flex items-center justify-center text-[10px] font-bold text-slate-400">
        sin foto
      </div>
    )}
    <div className="min-w-0 flex-1">
      <p className="text-sm font-black text-slate-900 leading-tight break-words">{p.name || '(sin nombre)'}</p>
      <p className="text-[11px] font-bold text-slate-500 tabular-nums break-all">
        {p.barcode || 'sin código'}
      </p>
      <p className="text-xs font-bold text-slate-700 mt-0.5">
        {money(p.price)}
        {' · '}
        {p.stockQty != null ? `${p.stockQty} u. en la app` : 'sin stock cargado'}
        {' · '}
        <span className={p.inStock ? 'text-emerald-600' : 'text-slate-400'}>
          {p.inStock ? 'se muestra' : 'oculto'}
        </span>
      </p>
      <p className="text-[11px] font-bold text-slate-600">
        {p.stockReal != null
          ? `StarPOS: ${p.stockReal} u. con ese código`
          : 'StarPOS no tiene stock para ese código'}
      </p>
      {children}
    </div>
  </div>
);

/**
 * Verificar góndola.
 *
 * Se recorre la góndola con la pistola y se escanea lo que está en el estante.
 * Por cada código se contesta qué producto es para StarPOS y qué producto de
 * la app lo tiene. Cuando no lo tiene ninguno —el caso frecuente: la app
 * arrastra un código viejo— se ofrecen los productos de la app con nombre
 * parecido para reasignarlo.
 *
 * Al reasignar se le copian en el momento stock, precio y visibilidad desde
 * StarPOS, sin esperar al sync de la hora.
 */
export const VerificarGondola: React.FC<{ onToast?: (msg: string) => void }> = ({ onToast }) => {
  const [listo, setListo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [resumen, setResumen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [consultando, setConsultando] = useState(false);
  const [res, setRes] = useState<Verificacion | null>(null);

  // Confirmación previa a escribir: {producto destino, código}.
  const [porConfirmar, setPorConfirmar] = useState<Parecido | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [hecho, setHecho] = useState<{ nombre: string; sugerirApagar: boolean; id: string; detalle: string } | null>(null);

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
    setPorConfirmar(null);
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

  const asignar = async (destino: Parecido, barcode: string) => {
    setGuardando(true);
    try {
      const r = await authedFetch('/api/starpos/verificar-gondola/asignar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: destino.id, barcode }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo asignar.');

      const partes: string[] = [];
      if (typeof d.cambios?.price === 'number') partes.push(`precio ${money(d.cambios.price)}`);
      else if (d.precioManual) partes.push('precio fijado a mano');
      if (typeof d.cambios?.stockQty === 'number') partes.push(`${d.cambios.stockQty} u.`);
      else if (d.stockManual) partes.push('stock forzado a mano');
      if (d.bajaFuerte) partes.push('⚠️ el precio bajó más de 30%');

      setHecho({
        nombre: destino.name,
        sugerirApagar: d.sugerirApagar === true,
        id: destino.id,
        detalle: partes.join(' · ') || 'solo se cambió el código',
      });
      setPorConfirmar(null);
      setRes(null);
      onToast?.(`"${destino.name}" quedó con el código ${barcode}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo asignar.');
      setPorConfirmar(null);
    } finally {
      setGuardando(false);
    }
  };

  const apagar = async (id: string, nombre: string) => {
    try {
      const r = await authedFetch('/api/starpos/verificar-gondola/apagar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo apagar.');
      onToast?.(`"${nombre}" quedó oculto`);
      setHecho(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo apagar.');
    }
  };

  return (
    <div className="rounded-2xl border-2 border-slate-200 bg-white p-3 space-y-3">
      <div>
        <h3 className="text-sm font-black text-slate-900">🔎 Verificar góndola</h3>
        <p className="text-[11px] font-semibold text-slate-500 leading-snug">
          Escaneá con la pistola lo que está en el estante. Te digo qué es ese código en StarPOS y
          qué producto de la app lo tiene.
        </p>
      </div>

      {!listo && (
        <button
          type="button"
          onClick={preparar}
          disabled={preparando}
          className="w-full min-h-[44px] text-sm font-black rounded-xl bg-[#1E3A5F] text-white disabled:opacity-50"
        >
          {preparando ? 'Cargando catálogo y stock de StarPOS…' : 'Preparar verificación'}
        </button>
      )}

      {resumen && (
        <p className="text-[11px] font-bold text-slate-500">{resumen}</p>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 border-2 border-red-300 p-2.5">
          <p className="text-xs font-black text-red-700 break-words">{error}</p>
        </div>
      )}

      {listo && !porConfirmar && (
        <CampoCodigoBarras
          label="Código del producto de la góndola"
          onCodigo={escanear}
          disabled={consultando || guardando}
          textoBoton="Verificar"
        />
      )}

      {consultando && (
        <p className="text-sm font-bold text-slate-600 text-center py-2">Buscando el código…</p>
      )}

      {porConfirmar && res && (
        <ConfirmarCodigoStarPOS
          barcode={res.barcode}
          precioApp={porConfirmar.price}
          nombreApp={porConfirmar.name}
          destinoId={porConfirmar.id}
          guardando={guardando}
          onConfirmar={() => asignar(porConfirmar, res.barcode)}
          onVolver={() => setPorConfirmar(null)}
        />
      )}

      {hecho && (
        <div className="rounded-xl bg-emerald-50 border-2 border-emerald-300 p-2.5 space-y-2">
          <p className="text-xs font-black text-emerald-800 break-words">
            ✅ "{hecho.nombre}" actualizado — {hecho.detalle}
          </p>
          {hecho.sugerirApagar && (
            <>
              <p className="text-[11px] font-bold text-amber-800">
                En StarPOS no queda stock real de ese código. ¿Lo apagás para que no se venda?
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => apagar(hecho.id, hecho.nombre)}
                  className="flex-1 min-h-[40px] text-xs font-black rounded-xl bg-slate-800 text-white"
                >
                  Apagar producto
                </button>
                <button
                  type="button"
                  onClick={() => setHecho(null)}
                  className="flex-1 min-h-[40px] text-xs font-black rounded-xl bg-slate-200 text-slate-700"
                >
                  Dejarlo como está
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {res && !porConfirmar && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {/* (a) Lado StarPOS */}
          <div className="rounded-xl border-2 border-slate-900 bg-slate-50 p-2.5">
            <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">En StarPOS</p>
            {res.starpos ? (
              <>
                <p className="text-sm font-black text-slate-900 leading-tight break-words mt-0.5">
                  {res.starpos.name}
                </p>
                <p className="text-xs font-bold text-slate-700 mt-0.5">
                  {res.starpos.price != null ? money(res.starpos.price) : 'sin precio en el catálogo'}
                </p>
                <p className="text-xs font-bold text-slate-700">
                  {res.starpos.stock != null
                    ? `${res.starpos.stock} u. en CurrentStock`
                    : 'sin registro en CurrentStock'}
                </p>
              </>
            ) : (
              <p className="text-xs font-bold text-amber-800 mt-1">
                Este código no está en StarPOS: el sync no le va a traer precio ni stock.
              </p>
            )}
            <p className="text-[11px] font-bold text-slate-400 tabular-nums mt-1 break-all">{res.barcode}</p>
          </div>

          {/* (b) Lado app */}
          <div className="rounded-xl border-2 border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">En la app</p>
            {res.enLaApp ? (
              <div className="mt-1">
                <TarjetaApp p={res.enLaApp} />
              </div>
            ) : (
              <p className="text-xs font-bold text-amber-800 mt-1">
                Ningún producto de la app tiene este código.
              </p>
            )}
          </div>
        </div>
      )}

      {res && !porConfirmar && !res.enLaApp && (
        <div className="space-y-2">
          <p className="text-xs font-black text-slate-900">¿Es alguno de estos productos de la app?</p>
          {res.parecidos.length === 0 && (
            <p className="text-[11px] font-semibold text-slate-500">
              No encontramos un producto parecido en la app.
            </p>
          )}
          {res.parecidos.map(p => (
            <TarjetaApp key={p.id} p={p}>
              <button
                type="button"
                onClick={() => setPorConfirmar(p)}
                className="mt-1.5 min-h-[36px] px-3 text-xs font-black rounded-lg bg-emerald-600 text-white"
              >
                Asignar este código
              </button>
              {p.barcode && (
                <p className="text-[10px] font-bold text-slate-400 mt-0.5 break-all">
                  reemplaza {p.barcode}
                </p>
              )}
            </TarjetaApp>
          ))}
        </div>
      )}
    </div>
  );
};
