import { describe, it, expect } from 'vitest';
import type { Product, Order, OrderItem, Combo } from '../types';

describe('Types — validación de interfaces', () => {
  it('Product tiene campos requeridos', () => {
    const product: Product = {
      id: 1,
      cat: 'gaseosas',
      name: 'Coca-Cola 500ml',
      brand: 'Coca-Cola',
      price: 1500,
      orig: 1500,
      desc: 'Gaseosa cola 500ml',
      inStock: true,
      featured: false,
      neww: false,
      image: 'https://example.com/coca.jpg',
    };
    expect(product.id).toBe(1);
    expect(product.name).toBeTruthy();
    expect(product.price).toBeGreaterThan(0);
  });

  it('Order tiene campos de estado válidos', () => {
    const validStatuses: Order['status'][] = [
      'pending_confirmation', 'pendiente', 'confirmado',
      'en_preparacion', 'en_camino', 'listo', 'entregado', 'cancelado'
    ];
    expect(validStatuses).toHaveLength(8);
  });

  it('OrderItem tiene estructura correcta', () => {
    const item: OrderItem = { id: 1, name: 'Test', qty: 2, price: 100 };
    expect(item.qty).toBeGreaterThan(0);
    expect(item.price).toBeGreaterThan(0);
  });

  it('Order con cupón tiene campos opcionales', () => {
    const order: Partial<Order> = {
      couponCode: 'DESCUENTO10',
      couponPercent: 10,
      couponDiscountAmount: 150,
    };
    expect(order.couponCode).toBe('DESCUENTO10');
    expect(order.couponPercent).toBe(10);
  });
});
