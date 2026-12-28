import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarcodeCapture } from './BarcodeCapture';
import { ConfirmarCodigoStarPOS } from './ConfirmarCodigoStarPOS';
import { authedFetch } from '../utils/authedFetch';

/**
 * Modo continuo para cargar códigos de barras de a uno, pensado para el celular
 * o para la PC con la pistola USB: muestra un producto por vez, el campo queda
 * enfocado siempre y al guardar pasa solo al siguiente.
 *
 * Guarda a través de /api/starpos/verificar-gondola/asignar, que escribe solo
 * barcode, price, stockQty e inStock (ver assertCamposAsignacion en el
 * servicio) y respeta los candados manuales. Nunca toca fotos ni nombres.
 */
export interface CandidatoEscaneo {
  name: string;
  price: number;
  barcode: string;
  mismoPrecio?: boolean;
  mismoNombre?: boolean;
  /** Unidades en CurrentStock. undefined = el código no figura en el stock. */
  stock?: number;
}

export interface ItemEscaneo {
  id: string;
  name: string;
  price: number;
  /** Lo deja el sync de stock. Si falta, se trata como oculto. */
  inStock?: boolean;
  /** Ficha para reconocer el producto en la mano: estos no tienen nombre completo. */
  image?: string;
  cat?: string;
  brand?: string;
  desc?: string;
  /** Artículos de StarPOS que podrían ser este producto, calculados en el sync. */
  candidatos?: CandidatoEscaneo[];
}

const BARCODE_RE = /^\d{8,14}$/;
const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR');

/** Milisegundos sin teclas tras los cuales un código completo se guarda solo. */
export const ESPERA_AUTOGUARDADO_MS = 300;

/**
 * Hasta acá llega una pistola. Un humano tipeando no baja de ~150 ms por tecla,
 * así que este umbral separa "lo escaneó" de "lo está escribiendo".
 */
export const MAX_GAP_PISTOLA_MS = 120;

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

/**
 * Decide si un valor tipeado tiene que guardarse solo, sin que el lector mande
 * Enter. Muchos lectores USB y casi todos los Bluetooth vienen configurados sin
 * sufijo, así que esperar el Enter deja al operador apretando "Guardar" 200
 * veces.
 *
 * El riesgo de guardar solo es cortar un código a la mitad: un EAN-13 pasa por
 * 8 dígitos antes de llegar a 13, y en ese momento ya cumple el formato. Por eso
 * no alcanza con mirar el valor, hay que mirar la velocidad. Si las teclas
 * entraron a ritmo de pistola se guarda; si alguien lo está escribiendo a mano,
 * se espera el Enter o el botón.
 *
 * Se usa la mediana y no el máximo para que un único tirón (el navegador
 * ocupado, el teclado virtual) no descarte un escaneo legítimo.
 *
 * Función pura, sin timers: el componente le pasa los intervalos ya medidos.
 *
 * @param valor  lo que hay en el campo
 * @param gapsMs intervalos en ms entre teclas consecutivas; vacío si entró de una
 */
export function decidirAutoGuardado(
  valor: string,
  gapsMs: number[],
  maxGap = MAX_GAP_PISTOLA_MS
): boolean {
  if (!puedeGuardar(valor)) return false;
  // Sin intervalos: vino pegado de una (pistola que emite el string completo,
  // cámara o pegar). No hay nada que delate a un humano, se acepta.
  if (gapsMs.length === 0) return true;
  const ordenados = [...gapsMs].sort((a, b) => a - b);
  const mediana = ordenados[Math.floor(ordenados.length / 2)];
  return mediana <= maxGap;
}

/**
 * Formato mínimo para guardar. Es lo único que se exige cuando el lector SÍ
 * manda Enter: ahí la intención es explícita y no hace falta medir el ritmo.
 */
export function puedeGuardar(valor: string): boolean {
  return BARCODE_RE.test(String(valor || '').trim());
}

/** Lo que el campo viene acumulando: el valor y cuándo entró cada tecla. */
export interface EstadoTipeo {
  valor: string;
  tiempos: number[];
}

export const TIPEO_VACIO: EstadoTipeo = { valor: '', tiempos: [] };

/**
 * Procesa una tecla del campo de código. Separada del componente para poder
 * simular una ráfaga de pistola en los tests sin montar React ni usar timers.
 *
 * Devuelve el estado nuevo y si corresponde programar el autoguardado. El
 * componente reinicia la espera de 300 ms en cada tecla, así un EAN-13 no se
 * guarda al pasar por el octavo dígito.
 */
export function alEntrarTexto(
  prev: EstadoTipeo,
  valor: string,
  ahora: number,
  maxGap = MAX_GAP_PISTOLA_MS
): { estado: EstadoTipeo; autoGuardar: boolean } {
  // Vaciar el campo corta la racha: lo que venga después es una entrada nueva.
  const tiempos = valor === '' ? [] : [...prev.tiempos, ahora].slice(-20);
  const gaps: number[] = [];
  for (let i = 1; i < tiempos.length; i++) gaps.push(tiempos[i] - tiempos[i - 1]);
  return { estado: { valor, tiempos }, autoGuardar: decidirAutoGuardado(valor, gaps, maxGap) };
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
  // En el celular el teclado virtual tapa media pantalla y no hace falta para
  // un lector Bluetooth/OTG, que escribe como si fuera un teclado físico.
  const [modoLector, setModoLector] = useState(false);
  const [sinFoto, setSinFoto] = useState(false);
  // Código leído que todavía no se escribió: primero se muestra qué es ese
  // código en StarPOS y el operador confirma. Con la pistola, Enter confirma.
  const [porConfirmar, setPorConfirmar] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Valor + momentos de cada tecla, para medir el ritmo y detectar la pistola.
  const tipeoRef = useRef<EstadoTipeo>(TIPEO_VACIO);

  const actual = cola[idx];
  const terminado = idx >= cola.length;

  const enfocar = () => { if (!camara) inputRef.current?.focus(); };

  // El campo tiene que quedar enfocado siempre: es lo que hace que la pistola
  // funcione sin tocar nada. Mientras la cámara está abierta no se lo peleamos.
  useEffect(() => {
    if (!terminado && !camara && estado !== 'ok') inputRef.current?.focus();
  }, [idx, camara, estado, terminado, modoLector]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (autoRef.current) clearTimeout(autoRef.current);
  }, []);

  const limpiarAuto = () => {
    if (autoRef.current) { clearTimeout(autoRef.current); autoRef.current = null; }
  };

  const avanzar = () => {
    limpiarAuto();
    tipeoRef.current = TIPEO_VACIO;
    setCodigo('');
    setMensaje(null);
    setEstado('esperando');
    setCamara(false);
    setSinFoto(false);
    setPorConfirmar(null);
    setIdx(i => i + 1);
    // Tras saltar o avanzar, el foco vuelve al campo sin tocar nada.
    setTimeout(enfocar, 0);
  };

  /**
   * Paso previo a escribir: se le pregunta a StarPOS qué es ese código y el
   * operador confirma contra el producto que tiene en la mano. Sin esto un
   * código mal leído queda pegado y después arrastra precio y stock ajenos.
   */
  const pedirConfirmacion = (code: string) => {
    if (!actual || estado === 'guardando' || estado === 'ok') return;
    limpiarAuto();
    const limpio = code.trim();
    if (!BARCODE_RE.test(limpio)) {
      setEstado('error');
      setMensaje('El código tiene que ser de 8 a 14 dígitos.');
      return;
    }
    setEstado('esperando');
    setMensaje(null);
    setCamara(false);
    setPorConfirmar(limpio);
  };

  const volverAEscanear = () => {
    setPorConfirmar(null);
    setCodigo('');
    tipeoRef.current = TIPEO_VACIO;
    setTimeout(enfocar, 0);
  };

  const guardar = async (code: string) => {
    if (!actual || estado === 'guardando' || estado === 'ok') return;
    limpiarAuto();
    const limpio = code.trim();
    if (!BARCODE_RE.test(limpio)) {
      setEstado('error');
      setMensaje('El código tiene que ser de 8 a 14 dígitos.');
      return;
    }

    setEstado('guardando');
    setMensaje(null);
    try {
      // Pasa por el servidor: allá están el catálogo y CurrentStock para
      // dejarle precio y stock en el momento, el chequeo de código repetido
      // contra Firestore (dos productos con el mismo código se pelean el
      // precio en cada sync) y el respeto por los candados manuales.
      const r = await authedFetch('/api/starpos/verificar-gondola/asignar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: actual.id, barcode: limpio }),
      });
      const d = await r.json();
      if (!d.success) {
        setEstado('error');
        setMensaje(d.error || 'No se pudo guardar.');
        setCodigo('');
        setPorConfirmar(null);
        tipeoRef.current = TIPEO_VACIO;
        return;
      }

      const partes: string[] = [];
      if (typeof d.cambios?.price === 'number') partes.push(fmt(d.cambios.price));
      else if (d.precioManual) partes.push('precio a mano');
      if (typeof d.cambios?.stockQty === 'number') partes.push(`${d.cambios.stockQty} u.`);
      else if (d.stockManual) partes.push('stock a mano');

      onGuardado?.(actual.id, limpio);
      setPorConfirmar(null);
      setCargados(c => c + 1);
      setEstado('ok');
      setMensaje(partes.length > 0 ? `${limpio} · ${partes.join(' · ')}` : limpio);
      timerRef.current = setTimeout(avanzar, 1200);
    } catch (e: any) {
      setEstado('error');
      setMensaje(`No se pudo guardar: ${e.message}`);
    }
  };

  const alTipear = (valor: string) => {
    setCodigo(valor);
    if (estado === 'error') { setEstado('esperando'); setMensaje(null); }

    const { estado: nuevo, autoGuardar } = alEntrarTexto(tipeoRef.current, valor, Date.now());
    tipeoRef.current = nuevo;

    limpiarAuto();
    if (autoGuardar) {
      // Cada tecla nueva reinicia la espera: así un EAN-13 no se guarda cuando
      // pasa por el octavo dígito.
      autoRef.current = setTimeout(() => { pedirConfirmacion(valor); }, ESPERA_AUTOGUARDADO_MS);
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
  const candidatos = actual.candidatos ?? [];
  const ficha = [actual.cat, actual.brand].filter(Boolean).join(' · ');

  return (
    <div
      className="bg-white border-2 border-[#1E3A5F] rounded-2xl p-4 space-y-3"
      onPointerDown={e => {
        // Tocar cualquier parte que no sea un control devuelve el foco al campo,
        // para que la pistola siga funcionando sin volver a tocar nada.
        if (!(e.target as HTMLElement).closest('button, input, video, a')) enfocar();
      }}
    >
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

      {/* Producto: la foto y la ficha son lo único que permite reconocerlo */}
      <div className="text-center py-1 space-y-2">
        {esPrioritario && (
          <span className="inline-block text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 uppercase tracking-wide">
            Precio bloqueado
          </span>
        )}
        {actual.image && !sinFoto && (
          <img
            src={actual.image}
            alt={actual.name}
            onError={() => setSinFoto(true)}
            className="mx-auto h-40 w-40 object-contain rounded-xl bg-slate-50 border border-slate-200"
          />
        )}
        <p className="text-xl font-black text-slate-900 leading-tight break-words">
          {actual.name || '(sin nombre)'}
        </p>
        {ficha && (
          <p className="text-[11px] font-black text-slate-500 uppercase tracking-wide">{ficha}</p>
        )}
        {actual.desc && (
          <p className="text-xs font-semibold text-slate-600 leading-relaxed px-2">{actual.desc}</p>
        )}
        <p className="text-3xl font-black text-[#1E3A5F] tabular-nums">{fmt(actual.price)}</p>
      </div>

      {/* Lo que leyó la pistola, grande y antes de guardar: si leyó mal se ve. */}
      {estado !== 'ok' && !porConfirmar && codigo.length > 0 && (
        <div className="text-center bg-slate-900 rounded-xl py-3 px-2">
          <p className="text-3xl font-black text-white tracking-[0.15em] tabular-nums break-all leading-tight">
            {codigo}
          </p>
          <p className={`text-[11px] font-black mt-1 uppercase tracking-wide ${
            puedeGuardar(codigo) ? 'text-emerald-400' : 'text-slate-400'
          }`}>
            {codigo.trim().length} {codigo.trim().length === 1 ? 'dígito' : 'dígitos'}
            {puedeGuardar(codigo) ? ' · listo' : ' · faltan 8 a 14'}
          </p>
        </div>
      )}

      {/* Confirmación: qué es ese código en StarPOS antes de escribirlo. */}
      {porConfirmar && estado !== 'ok' && (
        <ConfirmarCodigoStarPOS
          barcode={porConfirmar}
          precioApp={actual.price}
          nombreApp={actual.name}
          destinoId={actual.id}
          guardando={estado === 'guardando'}
          onConfirmar={() => guardar(porConfirmar)}
          onVolver={volverAEscanear}
        />
      )}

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
      {estado !== 'ok' && !porConfirmar && (
        <>
          <input
            ref={inputRef}
            inputMode={modoLector ? 'none' : 'numeric'}
            autoFocus
            disabled={estado === 'guardando'}
            placeholder="Escaneá o escribí el código"
            aria-label={`Código de barras de ${actual.name}`}
            value={codigo}
            onChange={e => alTipear(e.target.value)}
            onBlur={() => { if (!camara) setTimeout(enfocar, 0); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); limpiarAuto(); pedirConfirmacion(codigo); } }}
            className="w-full min-h-[56px] px-3 text-lg font-black text-center tabular-nums bg-white border-2 border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-200 focus:border-blue-500 disabled:opacity-50"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={estado === 'guardando'}
              onClick={() => pedirConfirmacion(codigo)}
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

          <button
            type="button"
            onClick={() => { setModoLector(v => !v); setTimeout(enfocar, 0); }}
            aria-pressed={modoLector}
            className={`w-full min-h-[48px] text-sm font-black rounded-xl border-2 ${
              modoLector
                ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                : 'bg-white border-slate-300 text-slate-700'
            }`}
          >
            {modoLector ? '🔫 Modo lector activado (sin teclado)' : '🔫 Modo lector (oculta el teclado)'}
          </button>

          {camara && (
            <BarcodeCapture
              label={`Código de barras de ${actual.name}`}
              onDetected={code => { setCamara(false); setTimeout(enfocar, 0); pedirConfirmacion(code); }}
              onCancel={() => { setCamara(false); setTimeout(enfocar, 0); }}
            />
          )}

          {/* Candidatos de StarPOS: el nombre completo que la app no tiene */}
          {candidatos.length > 0 && (
            <section className="space-y-1.5 pt-1 border-t border-slate-100">
              <p className="text-[11px] font-black text-slate-700 uppercase tracking-wide pt-2">
                Posibles productos en StarPOS
              </p>
              <p className="text-[10px] text-slate-500 font-semibold leading-relaxed">
                Coinciden por precio o por nombre. Si reconocés el producto, usá su código sin escanear.
              </p>
              <ul className="space-y-1.5">
                {candidatos.map(c => (
                  <li
                    key={c.barcode}
                    className="border border-slate-200 rounded-xl p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800 leading-tight break-words">{c.name}</p>
                      <p className="text-[10px] font-semibold text-slate-500 tabular-nums">
                        {fmt(c.price)} · {typeof c.stock === 'number' ? `${c.stock} u.` : 'sin stock'} · {c.barcode}
                      </p>
                      <div className="flex gap-1 mt-1 flex-wrap">
                        {c.mismoPrecio && (
                          <span className="text-[9px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-1.5 py-0.5 uppercase">
                            mismo precio
                          </span>
                        )}
                        {c.mismoNombre && (
                          <span className="text-[9px] font-black text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-1.5 py-0.5 uppercase">
                            nombre
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={estado === 'guardando'}
                      onClick={() => pedirConfirmacion(c.barcode)}
                      className="min-h-[44px] px-3 text-[11px] font-black rounded-lg bg-[#1E3A5F] text-white shrink-0 disabled:opacity-50"
                    >
                      Usar este código
                    </button>
                  </li>
                ))}
              </ul>
            </section>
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
        💡 Con la pistola no hace falta tocar nada: escaneá y se guarda solo, con Enter o sin Enter.
      </p>
    </div>
  );
};
