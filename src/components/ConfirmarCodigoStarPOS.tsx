import React, { useEffect, useRef, useState } from 'react';
import { authedFetch } from '../utils/authedFetch';
import { evaluarDiferenciaPrecio } from '../utils/precioStarPOS';

const money = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);

/** Lo que StarPOS sabe de un código. `price`/`stock` en null = no lo tiene. */
export interface InfoStarPOS {
  name: string;
  price: number | null;
  stock: number | null;
}

export interface RespuestaVerificacion {
  success: boolean;
  error?: string;
  starpos: InfoStarPOS | null;
  enLaApp: { id: string; name: string; barcode: string } | null;
}

/**
 * Confirmación previa a guardar un código de barras.
 *
 * Antes de escribir nada se le pregunta a StarPOS qué es ese código y se lo
 * muestra con nombre completo, precio y stock. El operador tiene el producto
 * en la mano: comparar contra el nombre real del POS es lo único que evita
 * dejar pegado un código equivocado, que después arrastra precio y stock
 * ajenos en cada sync.
 *
 * Con la pistola no hay mouse: Enter confirma, Escape vuelve a escanear.
 */
export const ConfirmarCodigoStarPOS: React.FC<{
  barcode: string;
  /** Precio actual en la app, para avisar si difiere mucho del de StarPOS. */
  precioApp?: number | null;
  /** Nombre del producto de la app que va a recibir el código. */
  nombreApp?: string;
  onConfirmar: () => void;
  onVolver: () => void;
  guardando?: boolean;
}> = ({ barcode, precioApp, nombreApp, onConfirmar, onVolver, guardando }) => {
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<InfoStarPOS | null>(null);
  const [yaLoTiene, setYaLoTiene] = useState<{ id: string; name: string } | null>(null);
  const botonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    setError(null);
    authedFetch(`/api/starpos/verificar-gondola?barcode=${encodeURIComponent(barcode)}`)
      .then(r => r.json())
      .then((d: RespuestaVerificacion) => {
        if (!vivo) return;
        if (!d.success) { setError(d.error || 'No se pudo consultar StarPOS.'); return; }
        setInfo(d.starpos);
        setYaLoTiene(d.enLaApp ? { id: d.enLaApp.id, name: d.enLaApp.name } : null);
      })
      .catch((e: unknown) => {
        if (!vivo) return;
        // Sin respuesta de StarPOS igual se puede guardar: el aviso alcanza.
        setError(e instanceof Error ? e.message : 'No se pudo consultar StarPOS.');
      })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [barcode]);

  // Enter guarda, Escape vuelve a escanear: la pistola no mueve el mouse.
  useEffect(() => {
    const alTecla = (e: KeyboardEvent) => {
      if (guardando) return;
      if (e.key === 'Enter') { e.preventDefault(); if (!cargando) onConfirmar(); }
      else if (e.key === 'Escape') { e.preventDefault(); onVolver(); }
    };
    window.addEventListener('keydown', alTecla);
    return () => window.removeEventListener('keydown', alTecla);
  }, [cargando, guardando, onConfirmar, onVolver]);

  useEffect(() => { if (!cargando) botonRef.current?.focus(); }, [cargando]);

  const dif = evaluarDiferenciaPrecio(precioApp ?? null, info?.price ?? null);

  return (
    <div className="rounded-2xl border-2 border-slate-900 bg-white p-3 space-y-3">
      <div className="text-center bg-slate-900 rounded-xl py-2 px-2">
        <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Código escaneado</p>
        <p className="text-2xl font-black text-white tracking-[0.15em] tabular-nums break-all leading-tight">
          {barcode}
        </p>
      </div>

      {cargando && (
        <p className="text-sm font-bold text-slate-600 text-center py-3">Consultando StarPOS…</p>
      )}

      {!cargando && error && (
        <div className="rounded-xl bg-amber-50 border-2 border-amber-300 p-2.5">
          <p className="text-xs font-black text-amber-900">No se pudo consultar StarPOS</p>
          <p className="text-[11px] font-semibold text-amber-800 mt-0.5 break-words">{error}</p>
        </div>
      )}

      {!cargando && !error && info && (
        <div className="rounded-xl bg-slate-50 border-2 border-slate-200 p-2.5 space-y-1">
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">
            Este código en StarPOS es
          </p>
          <p className="text-base font-black text-slate-900 leading-tight break-words">{info.name}</p>
          <p className="text-sm font-bold text-slate-700">
            {info.price != null ? money(info.price) : 'sin precio en el catálogo'}
            {' · '}
            {info.stock != null ? `${info.stock} u.` : 'sin registro de stock'}
          </p>
        </div>
      )}

      {!cargando && !error && !info && (
        <div className="rounded-xl bg-amber-50 border-2 border-amber-300 p-2.5">
          <p className="text-xs font-black text-amber-900">Este código no está en StarPOS</p>
          <p className="text-[11px] font-semibold text-amber-800 mt-0.5">
            El sync no le va a traer precio ni stock.
          </p>
        </div>
      )}

      {!cargando && dif.difiere && (
        <div className="rounded-xl bg-red-50 border-2 border-red-400 p-2.5">
          <p className="text-xs font-black text-red-700">Precio muy distinto: puede ser otro producto</p>
          <p className="text-[11px] font-bold text-red-600 mt-0.5">
            En la app {money(precioApp as number)} · en StarPOS {money(info?.price as number)}
            {dif.pct != null ? ` (${Math.round(dif.pct * 100)}% de diferencia)` : ''}
          </p>
        </div>
      )}

      {!cargando && yaLoTiene && (
        <div className="rounded-xl bg-red-50 border-2 border-red-400 p-2.5">
          <p className="text-xs font-black text-red-700">Ese código ya está en uso</p>
          <p className="text-[11px] font-bold text-red-600 mt-0.5 break-words">
            Lo tiene "{yaLoTiene.name}".
          </p>
        </div>
      )}

      <p className="text-sm font-black text-slate-900 text-center">
        ¿Es este producto{nombreApp ? ` para "${nombreApp}"` : ''}?
      </p>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onVolver}
          disabled={guardando}
          className="flex-1 min-h-[44px] text-sm font-black rounded-xl bg-slate-200 text-slate-800 disabled:opacity-40"
        >
          No, volver a escanear
          <span className="block text-[9px] font-bold text-slate-500">Esc</span>
        </button>
        <button
          ref={botonRef}
          type="button"
          onClick={onConfirmar}
          disabled={cargando || guardando}
          className="flex-1 min-h-[44px] text-sm font-black rounded-xl bg-emerald-600 text-white disabled:opacity-40"
        >
          {guardando ? 'Guardando…' : 'Sí, guardar'}
          {!guardando && <span className="block text-[9px] font-bold text-emerald-200">Enter</span>}
        </button>
      </div>
    </div>
  );
};
