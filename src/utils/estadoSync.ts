// Evaluación de la alerta "el sync no está funcionando" del admin.
// Browser-safe a propósito: la usa Storefront.tsx, así que no puede importar
// nada de services/starpos.ts (firebase-admin, fetch con credenciales).
//
// Antes la alerta miraba lastSyncSuccess, que lo escribía el paso de PRECIOS.
// El paso de stock podía estar muerto hace días y el cartel nunca aparecía.
// Ahora mira lastStockOk y además dice qué paso falló.

/** Horas sin un stock OK a partir de las cuales se avisa. */
export const HORAS_ALERTA_SYNC = 2;

/** Lo que guarda cada paso en settings/starpos_sync_state. */
export interface EstadoSyncPasos {
  lastSalesOk?: unknown;
  lastSalesError?: unknown;
  lastPricesOk?: unknown;
  lastPricesError?: unknown;
  lastStockOk?: unknown;
  lastStockError?: unknown;
  /** Campo viejo que escribía el paso de precios. Sirve de fallback. */
  lastSyncSuccess?: unknown;
}

export interface AlertaSync {
  /** Horas desde el último stock OK. null si nunca se registró ninguno. */
  horas: number | null;
  /** Pasos que fallaron en la última corrida, en castellano. */
  pasosConError: string[];
}

const NOMBRES: { campo: keyof EstadoSyncPasos; nombre: string }[] = [
  { campo: 'lastSalesError', nombre: 'ventas' },
  { campo: 'lastPricesError', nombre: 'precios' },
  { campo: 'lastStockError', nombre: 'stock' },
];

/** Devuelve el timestamp en ms, o null si el valor no es una fecha usable. */
function aMilis(valor: unknown): number | null {
  if (typeof valor !== 'string' || valor.trim() === '') return null;
  const ms = new Date(valor).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Decide si hay que mostrar la alerta.
 * Avisa cuando hace más de HORAS_ALERTA_SYNC que no hay un stock OK,
 * o cuando algún paso dejó un error en la última corrida.
 */
export function evaluarAlertaSync(
  estado: EstadoSyncPasos | null | undefined,
  ahora: number = Date.now()
): AlertaSync | null {
  if (!estado) return null;

  const pasosConError = NOMBRES
    .filter(({ campo }) => typeof estado[campo] === 'string' && (estado[campo] as string).trim() !== '')
    .map(({ nombre }) => nombre);

  const referencia = aMilis(estado.lastStockOk) ?? aMilis(estado.lastSyncSuccess);
  const horas = referencia === null ? null : (ahora - referencia) / (1000 * 60 * 60);

  const vencido = horas !== null && horas >= HORAS_ALERTA_SYNC;
  if (!vencido && pasosConError.length === 0) return null;

  return { horas, pasosConError };
}

/** Texto de la alerta, listo para mostrar. */
export function textoAlertaSync(alerta: AlertaSync): string {
  const partes: string[] = [];
  if (alerta.horas !== null && alerta.horas >= HORAS_ALERTA_SYNC) {
    partes.push(`El stock de StarPOS lleva ${Math.floor(alerta.horas)}h sin actualizarse.`);
  } else if (alerta.horas === null) {
    partes.push('Todavía no hay ninguna sincronización de stock registrada.');
  }
  if (alerta.pasosConError.length > 0) {
    const lista = alerta.pasosConError.join(' y ');
    partes.push(`Falló el paso de ${lista}.`);
  }
  partes.push('Los precios y el stock pueden estar desactualizados. Verificá que la PC del kiosco y Tailscale estén encendidos.');
  return partes.join(' ');
}
