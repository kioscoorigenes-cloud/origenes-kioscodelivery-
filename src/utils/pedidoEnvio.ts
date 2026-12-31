import type { Order } from '../types';

/**
 * Resultado de intentar guardar un pedido en Firestore.
 *
 * Existe porque el checkout era optimista: mostraba "¡Pedido confirmado!" y
 * vaciaba el carrito sin esperar al addDoc. El 31/12/2026 un pedido real (#1010)
 * se dio por confirmado al cliente y nunca llegó al panel. Ahora la tienda
 * espera este resultado antes de confirmar nada.
 */
export type ResultadoPedido =
  | { ok: true; docId: string; order: Order }
  | { ok: false; error: string };

export type PedidoGuardado = { ok: true; docId: string; order: Order };

/**
 * Discrimina el resultado. Hace falta como type guard explícito porque este
 * proyecto compila sin `strictNullChecks`, y sin esa opción TypeScript no
 * estrecha una unión discriminada con `if (!resultado.ok)`.
 */
export function pedidoGuardado(r: ResultadoPedido): r is PedidoGuardado {
  return r.ok === true;
}

/** Mensaje de error que ve el cliente. Nunca el error técnico crudo. */
export const ERROR_PEDIDO_CLIENTE =
  'No pudimos enviar tu pedido, probá de nuevo. Tu carrito quedó guardado.';

/**
 * Envuelve una promesa con un tiempo límite.
 *
 * Firestore puede dejar una escritura colgada sin resolver ni rechazar: si una
 * excepción revienta dentro de un onSnapshot, la cola interna del SDK queda en
 * estado fallado y todo lo que se encole después no corre nunca. Sin un límite,
 * el cliente se queda esperando para siempre.
 *
 * El límite no cancela la operación de fondo (no se puede): solo deja de
 * esperarla. Si el guardado termina más tarde, el pedido igual queda en
 * Firestore; por eso el mensaje al cliente dice "probá de nuevo" y no "no se
 * guardó".
 */
export function conTiempoLimite<T>(
  promesa: Promise<T>,
  ms: number,
  mensaje = 'La operación tardó demasiado.',
): Promise<T> {
  // Un ms no positivo significa "sin límite": es más seguro esperar que
  // rechazar al instante todos los pedidos por una config mal puesta.
  if (!Number.isFinite(ms) || ms <= 0) return promesa;

  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(mensaje)), ms);
    promesa.then(
      (valor) => { clearTimeout(id); resolve(valor); },
      (error) => { clearTimeout(id); reject(error); },
    );
  });
}
