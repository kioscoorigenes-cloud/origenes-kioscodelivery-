import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import { BarcodeCapture } from './BarcodeCapture';

/**
 * Modo continuo para cargar códigos de barras de a uno, pensado para el celular
 * o para la PC con la pistola USB: muestra un producto por vez, el campo queda
 * enfocado siempre y al guardar pasa solo al siguiente.
 *
 * Escribe UNICAMENTE el campo barcode (ver assertSoloBarcode).
 */
export interface ItemEscaneo {
  id: string;
  name: string;
  price: number;
  /** Lo deja el sync de stock. Si falta, se trata como oculto. */
  inStock?: boolean;
}

const BARCODE_RE = /^\d{8,14}$/;
const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR');

/**
 * Orden de la cola: primero los que además están bloqueados por precio (match
 * por nombre, que es lo que el código de barras viene a resolver), después los
 * que se están mostrando en la tienda, y al final los ocultos.
 * Dentro de cada grupo, alfabético.
 */
export function ordenarCola(items: ItemEscaneo[], prioritarios: Set<string>): ItemEscaneo[] {
  const grupo = (p: ItemEscaneo) => (prioritarios.has(p.id) ? 0 : p.inStock === true ? 1 : 2);
  return [...items].sort(
    (a, b) => grupo(a) - grupo(b) || String(a.name || '').localeCompare(String(b.name || ''), 'es')
  );
}

/** Garantiza que nunca se escriba otra cosa que el código de barras. */
function assertSoloBarcode(payload: Record<string, unknown>): void {
  const extra = Object.keys(payload).filter(k => k !== 'barcode');
  if (extra.length > 0) {
    throw new Error(`ABORTADO: el payload incluye campos no permitidos: ${extra.join(', ')}`);
  }
}

export const EscaneoRapido: React.FC<{
  items: ItemEscaneo[];
  prioritarios: Set<string>;
  onSalir: (cargados: number) => void;
  /** Avisa cada código guardado, para que la lista de atrás quede al día. */
  onGuardado?: (id: string, code: string) => void;
}> = ({ items, prioritarios, onSalir, onGuardado }) => {
  // La cola se congela al abrir: si se reordenara sola mientras Germán escanea,
  // le cambiaría el producto de adelante de los ojos.
  const cola = useMemo(() => ordenarCola(items, prioritarios), []); // eslint-disable-line react-hooks/exhaustive-deps

  const [idx, setIdx] = useState(0);
  const [codigo, setCodigo] = useState('');
  const [cargados, setCargados] = useState(0);
  const [estado, setEstado] = useState<'esperando' | 'guardando' | 'ok' | 'error'>('esperando');
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [camara, setCamara] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const actual = cola[idx];
  const terminado = idx >= cola.length;

  // El campo tiene que quedar enfocado siempre: es lo que hace que la pistola
  // funcione sin tocar nada. Mientras la cámara está abierta no se lo peleamos.
  useEffect(() => {
    if (!terminado && !camara && estado !== 'ok') inputRef.current?.focus();
  }, [idx, camara, estado, terminado]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const avanzar = () => {
    setCodigo('');
    setMensaje(null);
    setEstado('esperando');
    setCamara(false);
    setIdx(i => i + 1);
  };

  const guardar = async (code: string) => {
    if (!actual || estado === 'guardando' || estado === 'ok') return;
    const limpio = code.trim();
    if (!BARCODE_RE.test(limpio)) {
      setEstado('error');
      setMensaje('El código tiene que ser de 8 a 14 dígitos.');
      return;
    }

    setEstado('guardando');
    setMensaje(null);
    try {
      // Un código repetido rompe el cruce con StarPOS: los dos productos
      // pelearían por el mismo precio y el mismo stock.
      const dup = await getDocs(query(collection(db, 'products'), where('barcode', '==', limpio)));
      const otro = dup.docs.find(d => d.id !== actual.id);
      if (otro) {
        const nombreOtro = (otro.data() as any)?.name || otro.id;
        setEstado('error');
        setMensaje(`Ese código ya es de "${nombreOtro}". No se guardó.`);
        setCodigo('');
        return;
      }

      const payload: Record<string, unknown> = { barcode: limpio };
      assertSoloBarcode(payload);
      await updateDoc(doc(db, 'products', actual.id), payload);

      onGuardado?.(actual.id, limpio);
      setCargados(c => c + 1);
      setEstado('ok');
      setMensaje(limpio);
      timerRef.current = setTimeout(avanzar, 1000);
    } catch (e: any) {
      setEstado('error');
      setMensaje(`No se pudo guardar: ${e.message}`);
    }
  };

  // ── Final de la cola ────────────────────────────────────────
  if (terminado) {
    return (
      <div className="bg-white border-2 border-emerald-200 rounded-2xl p-5 text-center space-y-3">
        <p className="text-3xl">✓</p>
        <p className="text-base font-black text-slate-800">Terminaste la lista</p>
        <p className="text-sm font-bold text-slate-600">
          {cargados === 0
            ? 'No cargaste ningún código.'
            : `Cargaste ${cargados} ${cargados === 1 ? 'código' : 'códigos'}.`}
        </p>
        <button
          type="button"
          onClick={() => onSalir(cargados)}
          className="w-full min-h-[56px] text-base font-black rounded-xl bg-[#1E3A5F] text-white"
        >
          Volver a la lista
        </button>
      </div>
    );
  }

  const esPrioritario = prioritarios.has(actual.id);

  return (
    <div className="bg-white border-2 border-[#1E3A5F] rounded-2xl p-4 space-y-3">
      {/* Progreso */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-black text-slate-500 tabular-nums">
          {idx + 1} de {cola.length}
        </span>
        {cargados > 0 && (
          <span className="text-xs font-black text-emerald-700 tabular-nums">{cargados} cargados</span>
        )}
      </div>
      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div
          className="h-full bg-[#1E3A5F] rounded-full transition-all"
          style={{ width: `${((idx + 1) / cola.length) * 100}%` }}
        />
      </div>

      {/* Producto */}
      <div className="text-center py-2">
        {esPrioritario && (
          <span className="inline-block text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 mb-2 uppercase tracking-wide">
            Precio bloqueado
          </span>
        )}
        <p className="text-xl font-black text-slate-900 leading-tight break-words">
          {actual.name || '(sin nombre)'}
        </p>
        <p className="text-2xl font-black text-[#1E3A5F] mt-1 tabular-nums">{fmt(actual.price)}</p>
      </div>

      {/* Estado */}
      {estado === 'ok' && (
        <p className="text-center text-base font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl py-2.5">
          ✓ {mensaje}
        </p>
      )}
      {estado === 'error' && mensaje && (
        <p className="text-center text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl py-2.5 px-3">
          {mensaje}
        </p>
      )}

      {/* Captura */}
      {estado !== 'ok' && (
        <>
          <input
            ref={inputRef}
            inputMode="numeric"
            autoFocus
            disabled={estado === 'guardando'}
            placeholder="Escaneá o escribí el código"
            aria-label={`Código de barras de ${actual.name}`}
            value={codigo}
            onChange={e => { setCodigo(e.target.value); if (estado === 'error') { setEstado('esperando'); setMensaje(null); } }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); guardar(codigo); } }}
            className="w-full min-h-[56px] px-3 text-lg font-black text-center tabular-nums bg-white border-2 border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-200 focus:border-blue-500 disabled:opacity-50"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={estado === 'guardando'}
              onClick={() => guardar(codigo)}
              className="min-h-[56px] text-base font-black rounded-xl bg-[#1E3A5F] text-white disabled:opacity-50"
            >
              {estado === 'guardando' ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              disabled={estado === 'guardando'}
              onClick={() => setCamara(v => !v)}
              className="min-h-[56px] text-base font-black rounded-xl bg-blue-600 text-white disabled:opacity-50"
            >
              {camara ? 'Cerrar cámara' : '📱 Cámara'}
            </button>
          </div>

          {camara && (
            <BarcodeCapture
              label={`Código de barras de ${actual.name}`}
              onDetected={code => { setCamara(false); guardar(code); }}
              onCancel={() => setCamara(false)}
            />
          )}

          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
            <button
              type="button"
              disabled={estado === 'guardando'}
              onClick={avanzar}
              className="min-h-[56px] text-base font-black rounded-xl border-2 border-slate-300 text-slate-700 disabled:opacity-50"
            >
              Saltar →
            </button>
            <button
              type="button"
              onClick={() => onSalir(cargados)}
              className="min-h-[56px] text-base font-black rounded-xl border-2 border-slate-300 text-slate-700"
            >
              Salir
            </button>
          </div>
        </>
      )}

      <p className="text-[11px] text-slate-500 font-semibold text-center leading-relaxed">
        💡 Con la pistola no hace falta tocar nada: escaneá y se guarda solo.
      </p>
    </div>
  );
};
