import { useEffect, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  CONFIG_ENVIO_DEFAULT,
  calcularEnvio,
  ejemploEnvio,
  leerConfigEnvio,
  type ConfigEnvio as Cfg,
} from '../utils/envio';

/**
 * El taxímetro del envío, en settings/delivery (el mismo documento que la hora
 * de corte, que es público de lectura porque la tienda lo necesita).
 *
 * Se edita en un borrador y se guarda al tocar el botón: con onChange directo a
 * Firestore, borrar un dígito para escribir otro dejaba un valor en 0 que los
 * clientes veían por un segundo.
 */
const CAMPOS: { clave: keyof Cfg; label: string; ayuda: string; sufijo: string; paso: number }[] = [
  { clave: 'precioBase', label: 'Precio base', ayuda: 'Lo que cuesta el envío dentro de los primeros km', sufijo: '$', paso: 100 },
  { clave: 'kmBase', label: 'Km incluidos en la base', ayuda: 'Hasta esta distancia se paga sólo la base', sufijo: 'km', paso: 0.5 },
  { clave: 'pasoMetros', label: 'Tamaño del tramo', ayuda: 'Después de la base se cobra por cada tramo empezado', sufijo: 'm', paso: 50 },
  { clave: 'precioPorPaso', label: 'Precio por tramo', ayuda: 'Lo que suma cada tramo empezado', sufijo: '$', paso: 50 },
  { clave: 'umbralDescuento', label: 'Compra mínima para el descuento', ayuda: 'Subtotal de productos a partir del cual el envío tiene descuento', sufijo: '$', paso: 1000 },
  { clave: 'descuentoEnvioPct', label: 'Descuento del envío', ayuda: 'Porcentaje que se descuenta del envío (base + metros)', sufijo: '%', paso: 5 },
];

export function ConfigEnvioCard({ configEnvio, onToast }: { configEnvio: Cfg; onToast?: (m: string) => void }) {
  const [borrador, setBorrador] = useState<Record<keyof Cfg, string>>(() => textos(configEnvio));
  const [guardando, setGuardando] = useState(false);

  // Si otro admin lo cambia, se refresca mientras no se esté editando.
  useEffect(() => { setBorrador(textos(configEnvio)); }, [configEnvio]);

  const cfgBorrador = leerConfigEnvio(
    Object.fromEntries(Object.entries(borrador).map(([k, v]) => [k, v === '' ? null : Number(v)]))
  );
  const hayCambios = (Object.keys(cfgBorrador) as (keyof Cfg)[]).some(k => cfgBorrador[k] !== configEnvio[k]);

  const guardar = async () => {
    setGuardando(true);
    try {
      await setDoc(doc(db, 'settings', 'delivery'), { ...cfgBorrador }, { merge: true });
      onToast?.('Costo de envío actualizado. Los clientes lo ven en el acto.');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      onToast?.(`No se pudo guardar: ${msg}`);
    } finally {
      setGuardando(false);
    }
  };

  // Tres ejemplos para ver el efecto del cambio sin tener que hacer un pedido.
  const ejemplos = [
    { subtotal: 25000, km: 2 },
    { subtotal: 8000, km: 0.8 },
    { subtotal: 8000, km: 2.3 },
  ];

  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200/70 shadow-sm flex flex-col gap-3">
      <div>
        <h4 className="font-extrabold text-xs text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
          💸 Costo del envío (taxímetro)
        </h4>
        <p className="text-[11px] text-slate-500 leading-relaxed mt-1">
          Una base cubre los primeros km; de ahí en más se cobra por cada tramo empezado.
          Si el pedido supera la compra mínima, el envío lleva descuento.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {CAMPOS.map(c => (
          <div key={String(c.clave)}>
            <label
              htmlFor={`envio-${String(c.clave)}`}
              className="block text-[10px] font-black text-slate-500 uppercase tracking-wider mb-1"
            >
              {c.label} <span className="text-slate-400 font-bold">({c.sufijo})</span>
            </label>
            <input
              id={`envio-${String(c.clave)}`}
              type="number"
              min="0"
              step={c.paso}
              value={borrador[c.clave]}
              onChange={e => setBorrador(prev => ({ ...prev, [c.clave]: e.target.value }))}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold focus:outline-none focus:border-blue-500 font-sans"
            />
            <p className="text-[9.5px] text-slate-400 font-semibold mt-0.5 leading-tight">{c.ayuda}</p>
          </div>
        ))}
      </div>

      {/* Ejemplo en vivo: se recalcula con lo que hay escrito, antes de guardar. */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
        <span className="text-[9.5px] font-black text-slate-400 uppercase tracking-widest block">
          Con estos valores
        </span>
        {ejemplos.map((e, i) => (
          <p key={i} className="text-[11px] font-bold text-slate-700 leading-relaxed">
            • {ejemploEnvio(e.subtotal, e.km, cfgBorrador)}
          </p>
        ))}
        {calcularEnvio(2, 25000, cfgBorrador).total === 0 && (
          <p className="text-[10px] font-black text-amber-700">
            ⚠️ Con estos valores el envío sale gratis. Revisá el precio base y el descuento.
          </p>
        )}
      </div>

      <button
        type="button"
        disabled={!hayCambios || guardando}
        onClick={guardar}
        className="min-h-[40px] text-[11px] font-black rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all"
      >
        {guardando ? 'Guardando…' : hayCambios ? 'Guardar el costo de envío' : 'Sin cambios para guardar'}
      </button>
    </div>
  );
}

function textos(c: Cfg): Record<keyof Cfg, string> {
  const base = c || CONFIG_ENVIO_DEFAULT;
  return {
    precioBase: String(base.precioBase),
    kmBase: String(base.kmBase),
    pasoMetros: String(base.pasoMetros),
    precioPorPaso: String(base.precioPorPaso),
    umbralDescuento: String(base.umbralDescuento),
    descuentoEnvioPct: String(base.descuentoEnvioPct),
  };
}
