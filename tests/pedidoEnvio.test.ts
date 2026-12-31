import { describe, it, expect, vi } from 'vitest';
import {
  conTiempoLimite,
  pedidoGuardado,
  ERROR_PEDIDO_CLIENTE,
  type ResultadoPedido,
} from '../src/utils/pedidoEnvio';
import type { Order } from '../src/types';

const pedidoDemo = (): Order => ({
  id: 1010,
  timestamp: '2026-12-31T14:26:00.000Z',
  items: [{ id: 1, name: 'Coca 2,25', qty: 1, price: 3500 }],
  subtotal: 28700,
  delivery: 'envio',
  shipping: 3200,
  total: 31900,
  status: 'pendiente',
  customerName: 'PRUEBA - no preparar',
  customerPhone: '92901000000',
} as Order);

describe('conTiempoLimite', () => {
  it('deja pasar el valor si la promesa resuelve a tiempo', async () => {
    await expect(conTiempoLimite(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
  });

  it('propaga el rechazo original sin tocarlo', async () => {
    const err = new Error('permission-denied');
    await expect(conTiempoLimite(Promise.reject(err), 1000)).rejects.toThrow('permission-denied');
  });

  it('rechaza con el mensaje dado cuando la promesa nunca resuelve', async () => {
    vi.useFakeTimers();
    try {
      // Esto es exactamente lo que pasó el 31/12: addDoc quedó colgado, sin
      // resolver ni rechazar, porque la cola interna del SDK estaba rota.
      const colgada = new Promise<string>(() => { /* nunca resuelve */ });
      const p = conTiempoLimite(colgada, 20000, 'Firestore no respondió.');
      const assertion = expect(p).rejects.toThrow('Firestore no respondió.');
      await vi.advanceTimersByTimeAsync(20000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('no espera de más: con la promesa resuelta no deja timers colgando', async () => {
    vi.useFakeTimers();
    try {
      await conTiempoLimite(Promise.resolve(1), 20000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un límite no positivo significa "sin límite"', async () => {
    await expect(conTiempoLimite(Promise.resolve('x'), 0)).resolves.toBe('x');
    await expect(conTiempoLimite(Promise.resolve('x'), -5)).resolves.toBe('x');
    await expect(conTiempoLimite(Promise.resolve('x'), NaN)).resolves.toBe('x');
  });
});

describe('pedidoGuardado', () => {
  it('distingue el pedido guardado del que falló', () => {
    const bien: ResultadoPedido = { ok: true, docId: 'abc123', order: pedidoDemo() };
    const mal: ResultadoPedido = { ok: false, error: 'permission-denied' };
    expect(pedidoGuardado(bien)).toBe(true);
    expect(pedidoGuardado(mal)).toBe(false);
  });

  it('el pedido guardado trae docId: sin él el seguimiento queda huérfano', () => {
    const r: ResultadoPedido = { ok: true, docId: 'abc123', order: pedidoDemo() };
    if (!pedidoGuardado(r)) throw new Error('debería estar guardado');
    expect(r.docId).toBe('abc123');
    expect(r.order.total).toBe(31900);
  });

  it('el mensaje al cliente no filtra el error técnico y avisa que el carrito sigue', () => {
    expect(ERROR_PEDIDO_CLIENTE).toContain('probá de nuevo');
    expect(ERROR_PEDIDO_CLIENTE.toLowerCase()).toContain('carrito');
    expect(ERROR_PEDIDO_CLIENTE).not.toMatch(/firestore|permission|addDoc/i);
  });
});
