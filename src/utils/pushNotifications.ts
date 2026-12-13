/**
 * Push Notifications — PWA
 *
 * Usa la Web Notifications API del browser. No requiere FCM server-side.
 * Se pide permiso al usuario una sola vez y se usa para notificar:
 * - Cambios de estado en pedidos (cliente)
 * - Nuevos pedidos (admin)
 */

/** Verifica si el navegador soporta notificaciones */
export function supportsNotifications(): boolean {
  return 'Notification' in window;
}

/** Verifica si ya tenemos permiso */
export function hasNotificationPermission(): boolean {
  return supportsNotifications() && Notification.permission === 'granted';
}

/** Pide permiso al usuario. Devuelve true si lo concedió. */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!supportsNotifications()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;

  const result = await Notification.requestPermission();
  return result === 'granted';
}

/** Muestra una notificación del browser */
export function showNotification(
  title: string,
  options?: {
    body?: string;
    icon?: string;
    tag?: string;
    /** Acción al hacer click */
    onClick?: () => void;
  }
): void {
  if (!hasNotificationPermission()) return;

  try {
    const notif = new Notification(title, {
      body: options?.body,
      icon: options?.icon || '/origenes_emblem_128.png',
      tag: options?.tag, // Reemplaza notificaciones con mismo tag
      silent: false,
    });

    if (options?.onClick) {
      notif.onclick = () => {
        window.focus();
        options.onClick!();
        notif.close();
      };
    }

    // Auto-cerrar después de 8 segundos
    setTimeout(() => notif.close(), 8000);
  } catch (e) {
    console.warn('No se pudo mostrar notificación:', e);
  }
}

/** Notifica al cliente sobre un cambio de estado en su pedido */
export function notifyOrderStatusChange(
  orderId: number,
  newStatus: string,
  statusLabel: string
): void {
  const messages: Record<string, string> = {
    confirmado: '¡Tu pedido fue confirmado! Lo estamos preparando.',
    en_preparacion: 'Tu pedido está siendo preparado.',
    en_camino: '¡Tu pedido va en camino! 🛵',
    listo: '¡Tu pedido está listo para retirar!',
    entregado: '¡Pedido entregado! Gracias por tu compra.',
    cancelado: 'Tu pedido fue cancelado.',
  };

  showNotification(
    `Pedido #${orderId} — ${statusLabel}`,
    {
      body: messages[newStatus] || `Estado actualizado: ${statusLabel}`,
      tag: `order-${orderId}`,
    }
  );
}

/** Notifica al admin sobre un nuevo pedido */
export function notifyNewOrder(orderId: number, total: number, customerName?: string): void {
  showNotification(
    `🔔 Nuevo pedido #${orderId}`,
    {
      body: `${customerName || 'Cliente'} — $${total.toLocaleString('es-AR')}`,
      tag: `new-order-${orderId}`,
    }
  );
}


/** Notifica al admin sobre productos con stock bajo */
export function notifyLowStock(productNames: string[]): void {
  if (productNames.length === 0) return;
  const count = productNames.length;
  showNotification(
    `⚠️ Stock bajo: ${count} producto${count > 1 ? 's' : ''}`,
    {
      body: productNames.slice(0, 3).join(', ') + (count > 3 ? ` y ${count - 3} más` : ''),
      tag: 'low-stock-alert',
    }
  );
}

/** Notifica a clientes sobre nuevas ofertas */
export function notifyNewOffers(count: number): void {
  if (count === 0) return;
  showNotification(
    `🔥 ¡${count} oferta${count > 1 ? 's' : ''} nueva${count > 1 ? 's' : ''}!`,
    {
      body: 'Entrá y aprovechá los descuentos en Kiosco Orígenes',
      tag: 'new-offers',
    }
  );
}
