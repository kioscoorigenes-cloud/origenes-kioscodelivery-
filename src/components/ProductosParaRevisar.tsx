import React, { useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import { BarcodeCapture } from './BarcodeCapture';
import { CampoCodigoBarras } from './CampoCodigoBarras';
import { EscaneoRapido } from './EscaneoRapido';
import { ConteoRapido } from './ConteoRapido';
import { ConfirmarCodigoStarPOS } from './ConfirmarCodigoStarPOS';
import { authedFetch } from '../utils/authedFetch';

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
interface Candidato {
  name: string;
  price: number;
  barcode: string;
  mismoPrecio?: boolean;
  mismoNombre?: boolean;
  /** Unidades en CurrentStock. undefined = el código no figura en el stock. */
  stock?: number;
}
interface SinBarcode {
  id: string;
  name: string;
  price: number;
  inStock?: boolean;
  image?: string;
  cat?: string;
  brand?: string;
  desc?: string;
  candidatos?: Candidato[];
}
interface DuplicadoStock { name: string; barcode: string; units: number; descartado?: boolean }
interface StockNegativo {
  id?: string;
  name: string;
  barcode: string;
  units: number;
  image?: string;
  duplicados?: DuplicadoStock[];
}

/** Producto con stock negativo en StarPOS que ya se contó desde la app. */
interface Contado {
  id: string;
  name: string;
  barcode: string;
  unitsStarpos: number;
  contado: number;
  vendidasDesdeConteo: number;
  stockDespues: number;
  fecha: string;
}

interface Revision {
  actualizadoEn?: string;
  sinBarcode?: SinBarcode[];
  sinBarcodeTotal?: number;
  stockNegativo?: StockNegativo[];
  stockNegativoTotal?: number;
  contados?: Contado[];
  contadosTotal?: number;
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
  const [escaneando, setEscaneando] = useState(false);
  // Reemplazo de código en los de stock negativo: pide confirmación porque
  // pisa el código que el producto ya tenía.
  const [confirmando, setConfirmando] = useState<string | null>(null);
  // Código escaneado o elegido que todavía no se escribió: primero se muestra
  // qué es ese código en StarPOS y el operador confirma.
  const [porConfirmar, setPorConfirmar] = useState<{ p: SinBarcode; code: string } | null>(null);
  const [reemplazados, setReemplazados] = useState<Record<string, string>>({});
  // Descartes aplicados en esta pantalla, para que la sugerencia desaparezca sin
  // esperar a que vuelva el documento de revision. clave: "idProducto:codigo".
  const [descartesLocales, setDescartesLocales] = useState<Record<string, boolean>>({});
  const [viendoDescartadas, setViendoDescartadas] = useState<Record<string, boolean>>({});
  const [descartando, setDescartando] = useState<string | null>(null);
  // Conteo desde la app para los de stock negativo: el modo con pistola/camara
  // y el conteo suelto de un producto de la lista.
  const [contandoRapido, setContandoRapido] = useState(false);
  /** id del producto cuyo campo "¿cuantos hay?" esta abierto. */
  const [contando, setContando] = useState<string | null>(null);
  const [cantidadConteo, setCantidadConteo] = useState('');
  const [guardandoConteo, setGuardandoConteo] = useState(false);
  /** Conteos guardados en esta pantalla, para marcarlos sin esperar al sync. */
  const [conteosLocales, setConteosLocales] = useState<Record<string, number>>({});

  /** Guarda el conteo de un producto de la lista de negativos. */
  const guardarConteo = async (n: StockNegativo) => {
    if (!n.id) return;
    // Un campo vacio NO es 0: apagaria el producto sin querer.
    if (cantidadConteo.trim() === '') {
      onToast?.('Poné cuántas unidades hay.');
      return;
    }
    const cantidad = Number(cantidadConteo);
    if (!Number.isFinite(cantidad) || cantidad < 0) {
      onToast?.('La cantidad tiene que ser 0 o más.');
      return;
    }
    setGuardandoConteo(true);
    try {
      const r = await authedFetch('/api/starpos/conteo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: n.id, cantidad: Math.floor(cantidad) }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.error || 'No se pudo guardar el conteo.');
      setConteosLocales(c => ({ ...c, [n.id as string]: d.cantidad }));
      setContando(null);
      setCantidadConteo('');
      onToast?.(
        d.inStock
          ? `✓ ${n.name}: ${d.cantidad} u. — ya se muestra en la tienda.`
          : `✓ ${n.name}: ${d.cantidad} u. — queda oculto, no alcanza para ofrecerlo.`
      );
    } catch (e: unknown) {
      onToast?.(e instanceof Error ? e.message : 'No se pudo guardar el conteo.');
    } finally {
      setGuardandoConteo(false);
    }
  };

  /** "No es este": ese codigo de StarPOS no es el mismo producto. */
  const descartarDuplicado = async (n: StockNegativo, barcode: string, deshacer = false) => {
    if (!n.id) return;
    const clave = `${n.id}:${barcode}`;
    setDescartando(clave);
    try {
      const r = await authedFetch('/api/starpos/duplicados/descartar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: n.id, barcode, deshacer }),
      });
      const d = await r.json();
      if (!d.success) {
        onToast?.(d.error || 'No se pudo guardar el descarte.');
        return;
      }
      setDescartesLocales(prev => ({ ...prev, [clave]: !deshacer }));
      onToast?.(deshacer
        ? `El código ${barcode} vuelve a aparecer como posible duplicado.`
        : `Listo: ${barcode} no se va a sugerir más para "${n.name}".`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      onToast?.(`No se pudo guardar el descarte: ${msg}`);
    } finally {
      setDescartando(null);
    }
  };
  // Productos con el precio bloqueado: son los que más urge codificar, porque el
  // código de barras es justamente lo que destraba su precio.
  const [prioritarios, setPrioritarios] = useState<Set<string>>(new Set());

  useEffect(() => {
    return onSnapshot(
      doc(db, 'settings', 'starpos_revision'),
      snap => { setRev(snap.exists() ? (snap.data() as Revision) : {}); setLoadError(null); },
      err => setLoadError(err.message)
    );
  }, []);

  useEffect(() => {
    return onSnapshot(
      query(collection(db, 'priceFlagged'), where('reviewed', '==', false)),
      snap => setPrioritarios(new Set(snap.docs.map(d => String((d.data() as any)?.productId || d.id)))),
      () => { /* sin flags no hay prioridad: la cola igual funciona */ }
    );
  }, []);

  /**
   * Guarda el código y, en el mismo paso, le trae precio, stock y visibilidad
   * desde StarPOS. Antes esto escribía solo el barcode y había que esperar al
   * sync de la hora siguiente para ver el producto con sus datos.
   *
   * Pasa por el servidor en vez de escribir desde el navegador porque allá
   * están el catálogo y CurrentStock, el chequeo de código repetido contra
   * Firestore y el respeto por manualPriceOverride / manualStockOverride.
   */
  const guardarBarcode = async (p: SinBarcode, code: string) => {
    setBusyId(p.id);
    try {
      const r = await authedFetch('/api/starpos/verificar-gondola/asignar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, barcode: code }),
      });
      const d = await r.json();
      if (!d.success) {
        onToast?.(d.error || 'No se pudo guardar el código.');
        return;
      }

      setGuardados(g => ({ ...g, [p.id]: code }));
      setAbierto(null);
      setPorConfirmar(null);

      const partes: string[] = [];
      if (typeof d.cambios?.price === 'number') partes.push(`precio ${fmt(d.cambios.price)}`);
      else if (d.precioManual) partes.push('precio fijado a mano');
      if (typeof d.cambios?.stockQty === 'number') partes.push(`${d.cambios.stockQty} u.`);
      else if (d.stockManual) partes.push('stock forzado a mano');
      if (d.bajaFuerte) partes.push('⚠️ el precio bajó más de 30%');

      onToast?.(
        partes.length > 0
          ? `"${p.name}" quedó con el código ${code} — ${partes.join(' · ')}`
          : `"${p.name}" quedó con el código ${code}. StarPOS no trae precio ni stock para ese código.`
      );
    } catch (e: any) {
      onToast?.(`No se pudo guardar el código: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  };

  /**
   * Reemplaza el código del producto por el del duplicado que sí tiene stock.
   * Escribe solo el campo barcode, con el mismo chequeo de código repetido que
   * el resto de los caminos de carga.
   */
  const reemplazarBarcode = async (n: StockNegativo, code: string) => {
    if (!n.id) {
      onToast?.('Esta lista es de un sync viejo y no trae el id del producto. Corré el sync de nuevo.');
      return;
    }
    setBusyId(n.id);
    try {
      const dup = await getDocs(query(collection(db, 'products'), where('barcode', '==', code)));
      const otro = dup.docs.find(d => d.id !== n.id);
      if (otro) {
        const nombreOtro = (otro.data() as any)?.name || otro.id;
        onToast?.(`Ese código ya es de "${nombreOtro}". No se guardó.`);
        return;
      }
      await updateDoc(doc(db, 'products', n.id), { barcode: code });
      setReemplazados(r => ({ ...r, [n.id as string]: code }));
      setConfirmando(null);
      onToast?.(`"${n.name}" pasó al código ${code}. El próximo sync le trae precio y stock.`);
    } catch (e: any) {
      onToast?.(`No se pudo cambiar el código: ${e.message}`);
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
  const contados = rev?.contados ?? [];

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

        {sinBarcode.length > 0 && !escaneando && (
          <button
            type="button"
            onClick={() => setEscaneando(true)}
            className="w-full min-h-[48px] text-sm font-black rounded-xl bg-[#1E3A5F] text-white"
          >
            ⚡ Escaneo rápido ({sinBarcode.length})
          </button>
        )}

        {escaneando && (
          <EscaneoRapido
            items={sinBarcode}
            prioritarios={prioritarios}
            onGuardado={(id, code) => setGuardados(g => ({ ...g, [id]: code }))}
            onSalir={cargados => {
              setEscaneando(false);
              onToast?.(
                cargados === 0
                  ? 'Saliste del escaneo rápido sin cargar códigos.'
                  : `Cargaste ${cargados} ${cargados === 1 ? 'código' : 'códigos'}. El próximo sync les trae precio y stock.`
              );
            }}
          />
        )}

        {escaneando ? null : totalSinBarcode === 0 ? (
          <p className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
            ✓ Todos los productos tienen código de barras.
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {sinBarcodeVisibles.map(p => {
                const candidatos = p.candidatos ?? [];
                const confirmandoEste = porConfirmar?.p.id === p.id;
                return (
                <li key={p.id} className="p-2.5 space-y-2">
                  {/* Ficha completa ANTES de escanear: estos productos nunca se
                      renombraron (sin código no hubo con qué cruzarlos), así que
                      se llaman "AGUA" o "CERVEZA". La foto, la categoría, la marca
                      y la descripción son lo único que permite reconocer cuál es
                      el que se tiene en la mano. */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      {p.image ? (
                        <img
                          src={p.image}
                          alt={p.name}
                          className="h-20 w-20 object-contain rounded-lg bg-slate-50 border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="h-20 w-20 rounded-lg bg-slate-50 border border-slate-200 shrink-0 flex items-center justify-center text-[9px] font-bold text-slate-400">
                          sin foto
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-black text-slate-800 leading-tight break-words" title={p.name}>
                          {p.name || '(sin nombre)'}
                        </p>
                        <p className="text-[11px] font-black text-slate-600">{fmt(p.price)}</p>
                        {[p.cat, p.brand].filter(Boolean).length > 0 && (
                          <p className="text-[10px] font-black text-slate-500 uppercase tracking-wide">
                            {[p.cat, p.brand].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {p.desc && (
                          <p className="text-[10.5px] font-semibold text-slate-600 leading-snug">{p.desc}</p>
                        )}
                      </div>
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

                  {/* Confirmación: qué es ese código en StarPOS, antes de escribir. */}
                  {confirmandoEste && porConfirmar && (
                    <ConfirmarCodigoStarPOS
                      barcode={porConfirmar.code}
                      precioApp={p.price}
                      nombreApp={p.name}
                      destinoId={p.id}
                      guardando={busyId === p.id}
                      onConfirmar={() => guardarBarcode(p, porConfirmar.code)}
                      onVolver={() => setPorConfirmar(null)}
                    />
                  )}

                  {/* Candidatos de StarPOS, también antes de escanear. */}
                  {!guardados[p.id] && !confirmandoEste && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-black text-slate-700 uppercase tracking-wide">
                        ¿Es alguno de estos?
                      </p>
                      {candidatos.length === 0 ? (
                        <p className="text-[10.5px] font-semibold text-slate-500">
                          No encontramos un producto parecido en StarPOS.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {candidatos.map(c => (
                            <li
                              key={c.barcode}
                              className="border border-slate-200 rounded-lg p-2 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-[11px] font-black text-slate-800 leading-tight break-words">
                                  {c.name}
                                </p>
                                <p className="text-[9.5px] font-semibold text-slate-500 tabular-nums break-all">
                                  {fmt(c.price)}
                                  {' · '}
                                  {typeof c.stock === 'number' ? `${c.stock} u.` : 'sin stock'}
                                  {' · '}
                                  {c.barcode}
                                  {c.mismoPrecio ? ' · mismo precio' : ''}
                                  {c.mismoNombre ? ' · nombre' : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => setPorConfirmar({ p, code: c.barcode })}
                                className="min-h-[40px] px-2.5 text-[10px] font-black rounded-lg bg-[#1E3A5F] text-white shrink-0 disabled:opacity-50"
                              >
                                Usar este código
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {abierto === p.id && !guardados[p.id] && !confirmandoEste && (
                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <CampoCodigoBarras
                        label={`Código de barras de ${p.name}`}
                        disabled={busyId === p.id}
                        onCodigo={code => setPorConfirmar({ p, code })}
                      />

                      <BarcodeCapture
                        label={`Código de barras de ${p.name}`}
                        onDetected={code => setPorConfirmar({ p, code })}
                        onCancel={() => setAbierto(null)}
                      />
                    </div>
                  )}
                </li>
                );
              })}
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
            Lo definitivo es corregir la cantidad en StarPOS. Mientras tanto se pueden
            contar desde acá para poder venderlos.
          </p>
        </div>

        {/* Conteo desde la app: puente hasta que se corrija el POS. */}
        {(totalNegativos > 0 || contandoRapido) && (
          contandoRapido ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
              <ConteoRapido onToast={onToast} />
              <button
                type="button"
                onClick={() => setContandoRapido(false)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[11px] font-black text-slate-600"
              >
                Cerrar conteo rápido
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setContandoRapido(true)}
              className="w-full min-h-[48px] text-sm font-black rounded-xl bg-slate-800 text-white"
            >
              🧮 Conteo rápido con pistola
            </button>
          )
        )}

        {/* Ya contados: siguen negativos en StarPOS pero ya se pueden vender. */}
        {contados.length > 0 && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 space-y-1.5">
            <p className="text-[10px] font-black text-emerald-800 uppercase tracking-wide">
              Contados en la app ({rev?.contadosTotal ?? contados.length}) — falta corregir en StarPOS
            </p>
            <ul className="space-y-1">
              {contados.map(c => (
                <li key={c.id} className="text-[10.5px] font-semibold text-emerald-900 leading-snug">
                  <span className="font-black">{c.name}</span>: se contaron {c.contado} u.
                  {c.vendidasDesdeConteo > 0 && ` − ${c.vendidasDesdeConteo} vendidas`}
                  {' = '}<span className="font-black tabular-nums">{c.stockDespues} u.</span>
                  <span className="text-emerald-700"> · StarPOS sigue en {c.unitsStarpos}</span>
                  {fechaCorta(c.fecha) && <span className="text-emerald-600"> · {fechaCorta(c.fecha)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {totalNegativos === 0 ? (
          <p className="text-[11px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
            ✓ No hay productos con stock negativo.
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {negativosVisibles.map(n => {
                const todosDups = n.duplicados ?? [];
                // Un candidato esta descartado si lo dice el documento de revision
                // o si se descarto recien en esta pantalla.
                const estaDescartado = (d: DuplicadoStock) => {
                  const clave = `${n.id || n.barcode}:${d.barcode}`;
                  const local = descartesLocales[clave];
                  return local === undefined ? d.descartado === true : local;
                };
                const dups = todosDups.filter(d => !estaDescartado(d));
                const descartadas = todosDups.filter(estaDescartado);
                const verDescartadas = viendoDescartadas[n.id || n.barcode] === true;
                const yaReemplazado = n.id ? reemplazados[n.id] : undefined;
                const conteoLocal = n.id ? conteosLocales[n.id] : undefined;
                return (
                  <li key={n.barcode} className="p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {n.image && (
                          <img
                            src={n.image}
                            alt={n.name}
                            className="h-12 w-12 object-contain rounded-lg bg-slate-50 border border-slate-200 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-black text-slate-800 leading-tight break-words" title={n.name}>
                            {n.name || '(sin nombre)'}
                          </p>
                          <span className="text-[10px] font-semibold text-slate-400 tabular-nums">{n.barcode}</span>
                        </div>
                      </div>
                      <span className="text-[11px] font-black text-red-600 shrink-0 tabular-nums">
                        {n.units} u.
                      </span>
                    </div>

                    {yaReemplazado && (
                      <p className="text-[10.5px] font-black text-emerald-700">
                        ✓ Ahora usa el código {yaReemplazado}
                      </p>
                    )}

                    {/* Conteo desde la app: el numero contado pasa a ser el
                        stock del producto y se puede volver a vender. */}
                    {n.id && (conteoLocal !== undefined ? (
                      <p className="text-[10.5px] font-black text-emerald-700">
                        ✓ Contado en la app: {conteoLocal} u. — falta corregir en StarPOS
                      </p>
                    ) : contando === n.id ? (
                      <div className="flex gap-2 items-center border-t border-slate-100 pt-2">
                        <label htmlFor={`contar-${n.id}`} className="text-[10px] font-black text-slate-700 uppercase tracking-wide shrink-0">
                          ¿Cuántos hay?
                        </label>
                        <input
                          id={`contar-${n.id}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          autoFocus
                          value={cantidadConteo}
                          onChange={e => setCantidadConteo(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter' && !guardandoConteo) guardarConteo(n); }}
                          placeholder="0"
                          className="w-20 rounded-lg border-2 border-slate-300 px-2 py-1.5 text-sm font-black text-slate-900 tabular-nums outline-none focus:border-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => guardarConteo(n)}
                          disabled={guardandoConteo}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-black text-white disabled:opacity-50"
                        >
                          {guardandoConteo ? 'Guardando…' : 'Guardar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setContando(null); setCantidadConteo(''); }}
                          disabled={guardandoConteo}
                          className="text-[11px] font-black text-slate-400"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setContando(n.id as string); setCantidadConteo(''); }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-black text-slate-700"
                      >
                        🧮 Contar
                      </button>
                    ))}

                    {/* Si no queda ningun candidato vigente, el producto sigue en la
                        lista igual: el stock negativo hay que corregirlo en StarPOS. */}
                    {!yaReemplazado && dups.length === 0 && (
                      <p className="text-[10.5px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 leading-relaxed">
                        Sin duplicados: corregir la cantidad en StarPOS
                      </p>
                    )}

                    {!yaReemplazado && dups.length > 0 && (
                      <div className="space-y-1.5 border-t border-slate-100 pt-2">
                        <p className="text-[10px] font-black text-slate-700 uppercase tracking-wide">
                          Posibles duplicados en StarPOS
                        </p>
                        <p className="text-[9.5px] text-slate-500 font-semibold leading-relaxed">
                          Mismo producto cargado con otro código: se vende por uno y se repone por el otro.
                        </p>
                        <ul className="space-y-1.5">
                          {dups.map(d => {
                            const clave = `${n.id || n.barcode}:${d.barcode}`;
                            const pidiendo = confirmando === clave;
                            return (
                              <li key={d.barcode} className="border border-slate-200 rounded-lg p-2 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-black text-slate-800 leading-tight break-words">
                                      {d.name}
                                    </p>
                                    <p className="text-[9.5px] font-semibold text-slate-500 tabular-nums">
                                      {d.barcode}
                                    </p>
                                  </div>
                                  <span className="text-[11px] font-black text-emerald-700 shrink-0 tabular-nums">
                                    {d.units} u.
                                  </span>
                                </div>
                                {pidiendo ? (
                                  <div className="space-y-1.5">
                                    <p className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 leading-relaxed">
                                      "{n.name}" va a pasar de {n.barcode} a {d.barcode}. El próximo sync le trae
                                      el precio y las {d.units} unidades de este código.
                                    </p>
                                    <div className="grid grid-cols-2 gap-1.5">
                                      <button
                                        type="button"
                                        disabled={busyId === n.id}
                                        onClick={() => reemplazarBarcode(n, d.barcode)}
                                        className="min-h-[40px] text-[10px] font-black rounded-lg bg-[#1E3A5F] text-white disabled:opacity-50"
                                      >
                                        Sí, cambiar el código
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmando(null)}
                                        className="min-h-[40px] text-[10px] font-black rounded-lg border-2 border-slate-300 text-slate-700"
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <button
                                      type="button"
                                      disabled={!n.id || busyId === n.id}
                                      onClick={() => setConfirmando(clave)}
                                      className="min-h-[40px] text-[10px] font-black rounded-lg bg-[#1E3A5F] text-white disabled:opacity-40"
                                    >
                                      {n.id ? 'Usar este código' : 'Esperando el próximo sync'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!n.id || descartando === clave}
                                      onClick={() => descartarDuplicado(n, d.barcode)}
                                      title="Este código no es el mismo producto: no sugerirlo más"
                                      className="min-h-[40px] text-[10px] font-black rounded-lg border-2 border-slate-300 text-slate-600 disabled:opacity-40"
                                    >
                                      {descartando === clave ? 'Guardando…' : 'No es este'}
                                    </button>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {!yaReemplazado && descartadas.length > 0 && (
                      <div className="border-t border-slate-100 pt-1.5">
                        <button
                          type="button"
                          onClick={() => setViendoDescartadas(prev => ({
                            ...prev,
                            [n.id || n.barcode]: !verDescartadas,
                          }))}
                          className="text-[9.5px] font-black text-slate-400 hover:text-slate-600 underline underline-offset-2"
                        >
                          {verDescartadas
                            ? 'Ocultar descartadas'
                            : `Ver descartadas (${descartadas.length})`}
                        </button>

                        {verDescartadas && (
                          <ul className="mt-1.5 space-y-1">
                            {descartadas.map(d => {
                              const claveD = `${n.id || n.barcode}:${d.barcode}`;
                              return (
                                <li
                                  key={d.barcode}
                                  className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5"
                                >
                                  <div className="min-w-0">
                                    <p className="text-[10px] font-bold text-slate-500 leading-tight break-words line-through">
                                      {d.name}
                                    </p>
                                    <p className="text-[9px] font-semibold text-slate-400 tabular-nums">
                                      {d.barcode} · {d.units} u.
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={!n.id || descartando === claveD}
                                    onClick={() => descartarDuplicado(n, d.barcode, true)}
                                    className="shrink-0 text-[9.5px] font-black text-[#1E3A5F] underline underline-offset-2 disabled:opacity-40"
                                  >
                                    {descartando === claveD ? 'Guardando…' : 'Volver a mostrar'}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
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
