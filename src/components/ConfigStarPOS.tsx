import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * Interruptores del sync de StarPOS, en settings/starpos_config.
 *
 * Por ahora uno solo: ocultarNegativos. Un stock negativo en StarPOS es un
 * error de carga del POS (se vendio por un codigo y se repuso por otro), no
 * necesariamente falta de mercaderia, asi que por defecto esos productos siguen
 * a la venta. Cuando el kiosco arregle la carga, con este switch pasan a
 * ocultarse solos en cada sync.
 *
 * El documento NO es settings/starpos: ese guarda las credenciales y es de
 * super-admin. Este es de configuracion y lo maneja cualquier admin.
 */
export function ConfigStarPOS({ onToast }: { onToast?: (m: string) => void }) {
  const [ocultarNegativos, setOcultarNegativos] = useState<boolean | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'starpos_config'),
      snap => {
        const data = snap.data();
        setOcultarNegativos(data?.ocultarNegativos === true);
      },
      () => setOcultarNegativos(false)
    );
    return unsub;
  }, []);

  const cambiar = async (valor: boolean) => {
    setGuardando(true);
    try {
      await setDoc(doc(db, 'settings', 'starpos_config'), { ocultarNegativos: valor }, { merge: true });
      onToast?.(
        valor
          ? 'Desde el próximo sync, los productos con stock negativo en StarPOS se ocultan solos.'
          : 'Los productos con stock negativo vuelven a quedar a la venta.'
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      onToast?.(`No se pudo guardar: ${msg}`);
    } finally {
      setGuardando(false);
    }
  };

  const activo = ocultarNegativos === true;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
      <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider mb-3">
        ⚙️ Configuración del sync
      </h3>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-800">
            Ocultar productos con stock negativo en StarPOS
          </p>
          <p className="text-xs text-slate-500 font-semibold mt-1 leading-relaxed">
            Un stock negativo casi siempre es un error de carga del POS, no que falte mercadería.
            Mientras esté apagado, esos productos siguen a la venta. Los que tengan el stock
            forzado a mano no se tocan nunca.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={activo}
          aria-label="Ocultar productos con stock negativo en StarPOS"
          disabled={ocultarNegativos === null || guardando}
          onClick={() => cambiar(!activo)}
          className={`relative shrink-0 w-14 h-8 rounded-full transition-colors disabled:opacity-50 ${
            activo ? 'bg-emerald-600' : 'bg-slate-300'
          }`}
        >
          <span
            className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow transition-transform ${
              activo ? 'translate-x-7' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      <p className="text-[11px] font-bold text-slate-400 mt-3">
        {ocultarNegativos === null
          ? 'Cargando…'
          : activo
            ? 'Activado: se aplica en el próximo sync de stock.'
            : 'Apagado: los negativos quedan a la venta.'}
      </p>
    </div>
  );
}
