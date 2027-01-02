// Extraido de server.ts: los handlers se agruparon por dominio.
import { Router } from "express";
import rateLimit from "express-rate-limit";
import type { Firestore } from "firebase/firestore";
import {
  authenticateStarPOS,
  syncCatalogToStarPOS,
  syncSalesAndDiscountStock,
  syncStockFromStarPOS,
  pullPricesFromStarPOS,
  populateBarcodes,
  fetchCatalogoStarPOS,
  fetchCurrentStock,
  stockPorCodigo,
  verificarCodigoGondola,
  planAsignacionGondola,
  assertCamposAsignacion,
  guardarEstadoPaso,
  descartesDe
} from "../services/starpos";
import type { ArticuloCatalogo, StarPOSStockRow, ProductoAppVerificacion, PasoSync } from "../services/starpos";
// El mismo umbral que usa el sync: si el conteo usara otro, un producto
// contado podria quedar visible con menos unidades de las que el sync permite.
import { LOW_STOCK_THRESHOLD } from "../services/starpos";
import { requireAdmin, getAdminFirestore } from "../services/serverAuth";
import type { AuthedRequest } from "../services/serverAuth";
import { logger } from "../services/logger";

// Rate limiter para endpoints cron — máximo 5 requests por minuto por IP
const cronLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  message: { error: "Demasiadas solicitudes. Intente en un minuto." },
  standardHeaders: true,
  legacyHeaders: false,
});

export function starposRoutes({ firestoreDb }: { firestoreDb: Firestore }): Router {
  const router = Router();

  // ==========================================
  // CAPA DE INTEGRACIÓN CON STARPOS (SECURE PROXIES)
  // ==========================================

  // Check StarPOS Configuration and Connection Status
  router.get("/status", requireAdmin, async (req, res) => {
    const config = {
      userId: process.env.STARPOS_USER_ID || "",
      secret: process.env.STARPOS_SECRET || "",
      serviceUrl: process.env.STARPOS_SERVICE_URL || ""
    };

    const isConfigured = !!config.userId && !!config.secret && !!config.serviceUrl;

    if (!isConfigured) {
      // STAR-04: en producción sin STARPOS_DEMO_MODE explícito, advertir
      const demoAllowed = process.env.NODE_ENV !== 'production' || process.env.STARPOS_DEMO_MODE === 'true';
      return res.status(demoAllowed ? 200 : 503).json({
        configured: false,
        status: demoAllowed ? "SIN_CONFIGURAR" : "NO_DISPONIBLE",
        message: demoAllowed
          ? "No se detectaron las variables de entorno para StarPOS. La sincronización se ejecutará en MODO DEMO SIMULADO."
          : "StarPOS no está configurado y el modo demo no está habilitado en producción.",
        config: {
          userId: "",
          serviceUrl: "Demo Local",
          secretMasked: ""
        }
      });
    }

    try {
      const token = await authenticateStarPOS(true);
      return res.json({
        configured: true,
        status: "CONECTADO",
        message: "¡Conexión establecida con la API local de StarPOS!",
        config: {
          userId: config.userId,
          serviceUrl: config.serviceUrl,
          secretMasked: config.secret.length > 4 ? "***" + config.secret.slice(-4) : "***"
        },
        tokenConfigured: true  // No exponer el token en la respuesta
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.json({
        configured: true,
        status: "ERROR_CONEXION",
        message: `No se pudo conectar al local físico (${config.serviceUrl}): ${msg}. La tienda entrará en modo resiliente de contingencia.`,
        config: {
          userId: config.userId,
          serviceUrl: config.serviceUrl,
          secretMasked: config.secret.length > 4 ? "***" + config.secret.slice(-4) : "***"
        }
      });
    }
  });

  // Technical connection diagnostics endpoint
  router.get("/diagnose", requireAdmin, async (req, res) => {
    const userId = process.env.STARPOS_USER_ID || "";
    const secret = process.env.STARPOS_SECRET || "";
    const serviceUrl = process.env.STARPOS_SERVICE_URL || "";

    if (!userId || !secret || !serviceUrl) {
      return res.json({
        success: false,
        errorType: "CONFIG_MISSING",
        message: "No se puede diagnosticar la conexión: Faltan credenciales o URL de StarPOS en las variables de entorno.",
        infrastructureAdvice: "Por favor, configure STARPOS_USER_ID, STARPOS_SECRET, y STARPOS_SERVICE_URL.",
        logs: [
          "Falla de configuración local.",
          "Verifique variables de entorno."
        ]
      });
    }

    const logs: string[] = [];
    logs.push(`Iniciando diagnóstico técnico de enlace con StarPOS en URL: ${serviceUrl}...`);

    let errorType = "DESCONOCIDO";
    let infrastructureAdvice = "Verifique la configuración de red general.";
    let success = false;
    let details = "";

    try {
      const urlParsed = new URL(serviceUrl);
      const host = urlParsed.hostname;
      const port = urlParsed.port || (urlParsed.protocol === 'https:' ? '443' : '80');
      logs.push(`DNS & Red: Extrayendo Hostname [${host}] y Puerto [${port}]`);

      if (port !== '8090') {
        logs.push(`⚠️ Nota: El puerto configurado es [${port}]. El estándar de la integración física de StarPOS suele ser 8090.`);
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      const authUrl = `${serviceUrl.replace(/\/$/, '')}/v1/Authenticate`;
      logs.push(`Conectando con endpoint de autenticación: ${authUrl}`);

      try {
        const response = await fetch(authUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: userId,
            secret: secret,
            service: "https://starpos.com/api"
          }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (response.ok) {
          let hasToken = false;
          try {
            const body = await response.json();
            hasToken = !!(body && body.payload && body.payload.access_token);
          } catch {
            /* respuesta no-JSON */
          }
          if (hasToken) {
            success = true;
            errorType = "NINGUNO";
            logs.push(`✅ Conexión y autenticación correctas (HTTP ${response.status}, token recibido).`);
            infrastructureAdvice = "¡La conexión de red es correcta y las credenciales fueron aceptadas por StarPOS!";
          } else {
            errorType = "CREDENTIALS_OR_HTTP_ERROR";
            details = `HTTP ${response.status} pero sin token de acceso en la respuesta.`;
            logs.push(`⚠️ StarPOS respondió ${response.status} pero no devolvió token. Revisá STARPOS_USER_ID / STARPOS_SECRET.`);
            infrastructureAdvice = "El servidor respondió pero no autenticó. Verificá que el usuario y el secret sean los correctos.";
          }
        } else {
          errorType = "CREDENTIALS_OR_HTTP_ERROR";
          details = `Código de estado HTTP: ${response.status}`;
          logs.push(`❌ El servidor remoto de StarPOS respondió con un error HTTP ${response.status}.`);
          infrastructureAdvice = "El servidor de StarPOS físico está respondiendo, pero rechazó la autenticación. Verifique que STARPOS_USER_ID y STARPOS_SECRET sean correctos y coincidan con los de la terminal física.";
        }
      } catch (innerErr: unknown) {
        clearTimeout(timeoutId);
        const ie = innerErr instanceof Error ? innerErr : new Error(String(innerErr));
        details = ie.message;

        if (ie.name === 'AbortError' || ie.message?.toLowerCase().includes('timeout')) {
          errorType = "TIMEOUT";
          logs.push(`❌ Límite de tiempo excedido (Timeout). El servidor de StarPOS remoto no respondió en 4000ms.`);
          infrastructureAdvice = `1. Asegúrese de que el servidor local de StarPOS está encendido y ejecutándose en la IP/Puerto indicados (${port}).\n2. Verifique que la red local tenga el puerto ${port} (estándar 8090) liberado y no esté bloqueado por un Firewall de Windows o antivirus.\n3. Confirme que la regla de NAT/Port Forwarding en el Router del comercio esté correctamente mapeando el tráfico externo al puerto de la terminal StarPOS física.`;
        } else if ((ie as NodeJS.ErrnoException).code === 'ENOTFOUND' || ie.message?.toLowerCase().includes('dns') || ie.message?.toLowerCase().includes('getaddrinfo')) {
          errorType = "DNS_ERROR";
          logs.push(`❌ Error de resolución de nombre (DNS). No se pudo resolver el host '${host}'.`);
          infrastructureAdvice = "1. Verifique que la URL de servicio de StarPOS configurada sea válida.\n2. Si utiliza un dominio dinámico (como No-IP o DynDNS), confirme que el cliente de actualización del router esté activo y reportando la IP pública correcta.";
        } else if ((ie as NodeJS.ErrnoException).code === 'ECONNREFUSED' || ie.message?.toLowerCase().includes('refused') || ie.message?.toLowerCase().includes('fetch failed')) {
          errorType = "CONNECTION_REFUSED";
          logs.push(`❌ Conexión rechazada (Connection Refused). El servidor de StarPOS remoto está apagado o el puerto está cerrado.`);
          infrastructureAdvice = `1. Verifique que el servicio del motor de integración StarPOS esté activado en la máquina host local.\n2. Confirme que la regla de cortafuegos (Firewall) permita tráfico entrante en el puerto ${port} (estándar 8090).\n3. Revise si el puerto cambió en el archivo de configuración del sistema de facturación local.`;
        } else {
          errorType = "NETWORK_ERROR";
          logs.push(`❌ Error general de red: ${ie.message}`);
          infrastructureAdvice = `1. Confirme que la conexión de internet del kiosco esté estable.\n2. Verifique la configuración del puerto 8090 en el Router del comercio y compruebe las exclusiones de cortafuegos.`;
        }
      }
    } catch (outerErr: unknown) {
      const oe = outerErr instanceof Error ? outerErr : new Error(String(outerErr));
      details = oe.message;
      errorType = "PARSE_ERROR";
      logs.push(`❌ Error al analizar la URL de configuración: ${oe.message}`);
      infrastructureAdvice = "Verifique que STARPOS_SERVICE_URL sea una dirección web válida completa, incluyendo el protocolo (http:// o https://). Ejemplo: http://190.112.45.10:8090";
    }

    return res.json({
      success,
      errorType,
      message: success ? "Sincronizador operativo" : "Falla en canal de enlace StarPOS",
      details,
      infrastructureAdvice,
      logs
    });
  });

  // Manual catalog synchronization trigger
  router.post("/sync-catalog", requireAdmin, async (req, res) => {
    const { productsList } = req.body;
    if (!productsList || !Array.isArray(productsList)) {
      return res.status(400).json({ error: "Falta la lista de productos 'productsList'" });
    }

    const config = {
      userId: process.env.STARPOS_USER_ID || "",
      secret: process.env.STARPOS_SECRET || "",
      serviceUrl: process.env.STARPOS_SERVICE_URL || ""
    };

    const isConfigured = !!config.userId && !!config.secret && !!config.serviceUrl;

    if (!isConfigured) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return res.json({
        success: true,
        isDemo: true,
        syncedCount: productsList.length,
        logs: [
          "Iniciando sincronización obligatoria de catálogo (MODO DEMO SIMULADO)...",
          "🔑 [Simulado] Autenticación con StarPOS exitosa.",
          "1/8 [Simulado] Creando Impuestos (/v1/Taxes) -> IVA 21%, IVA 10.5%, Exento.",
          "2/8 [Simulado] Creando Listas de Precios (/v1/PriceList) -> Lista General.",
          "3/8 [Simulado] Creando Categorías (/v1/Categories)...",
          `✅ [Simulado] Se crearon las categorías correspondientes en el local.`,
          "4/8 [Simulado] Creando Familias (/v1/Families) -> Familias jerárquicas vinculadas.",
          "5/8 [Simulado] Creando Marcas (/v1/Brands) -> Marcas de góndola mapeadas.",
          "6/8 [Simulado] Creando Catálogo de Productos con sub-colecciones (/Products)...",
          `✅ [Simulado] ${productsList.length} productos con códigos de barra, impuestos, sucursales y precios enviados con éxito.`,
          "7/8 [Simulado] Creando Métodos de Pago (/v1/PaymentMethods) -> Efectivo, Tarjeta, Transferencia.",
          "8/8 [Simulado] Registrando Planes (/v1/Plans) -> Financiación StarPOS registrada.",
          "🎉 ¡[Simulado] La sincronización obligatoria del catálogo en StarPOS se completó con éxito absoluto!"
        ]
      });
    }

    try {
      const report = await syncCatalogToStarPOS(productsList);
      return res.json(report);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).json({
        success: false,
        error: msg || "Error al sincronizar catálogo con StarPOS"
      });
    }
  });

  // Fetch sales and sync stock trigger
  router.post("/sync-sales", requireAdmin, async (req, res) => {
    const { productsList } = req.body;

    const config = {
      userId: process.env.STARPOS_USER_ID || "",
      secret: process.env.STARPOS_SECRET || "",
      serviceUrl: process.env.STARPOS_SERVICE_URL || ""
    };

    const isConfigured = !!config.userId && !!config.secret && !!config.serviceUrl;

    if (!isConfigured) {
      await new Promise(resolve => setTimeout(resolve, 1200));

      const mockReductions = [
        { productName: "Queso Cremoso x100g", sku: "SKU-QUESO-CREMOSO", qty: 2 },
        { productName: "Coca-Cola 500ml", sku: "SKU-COCA-500", qty: 5 },
        { productName: "Alfajor Triple Milka", sku: "SKU-ALFAJOR-TRIPLE", qty: 3 }
      ];

      // NOTA: modo demo NO escribe en Firestore para evitar corromper datos reales.
      console.info("[Demo Sync] Modo simulado — sin escrituras en Firestore.");

      return res.json({
        success: true,
        ticketsFetched: 3,
        closedCashFetched: 1,
        stockReductions: mockReductions,
        logs: [
          "Iniciando importación de ventas de StarPOS (MODO DEMO SIMULADO)...",
          "🔑 [Simulado] Conectado con la API de StarPOS.",
          "Consultando /v1/Tickets...",
          "Recuperados 3 comprobantes de venta pendientes de sincronizar.",
          "Consultando /v1/ClosedCash...",
          "Recuperados 1 cierres de caja del local.",
          "Procesando ticket nro: T001-4921 (Total: $8.500)...",
          "   -> Descontado \"Queso Cremoso x100g\" x2. Nuevo stock: 13",
          "   -> Descontado \"Coca-Cola 500ml\" x5. Nuevo stock: 80",
          "Procesando ticket nro: T001-4922 (Total: $4.500)...",
          "   -> Descontado \"Alfajor Triple Milka\" x3. Nuevo stock: 15",
          "🎉 [Simulado] Importación finalizada con éxito. Stock de la tienda sincronizado con el local físico."
        ]
      });
    }

    try {
      // Leer productos frescos de Firestore si no vienen del frontend
      let products = productsList;
      if (!products || !Array.isArray(products) || products.length === 0) {
        const { getDocs, collection } = await import("firebase/firestore");
        const snap = await getDocs(collection(firestoreDb, 'products'));
        products = [];
        snap.forEach(d => products.push({ id: d.id, ...d.data() }));
      }
      const result = await syncSalesAndDiscountStock(products);
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[StarPOS] sync-sales error:", err);
      return res.status(502).json({
        success: false,
        error: msg || "Error al sincronizar ventas con StarPOS",
        logs: [`❌ ${msg}`]
      });
    }
  });

  // Direct stock synchronization
  router.post("/sync-stock", requireAdmin, async (req, res) => {
    const config = {
      userId: process.env.STARPOS_USER_ID || "",
      secret: process.env.STARPOS_SECRET || "",
      serviceUrl: process.env.STARPOS_SERVICE_URL || ""
    };

    const isConfigured = !!config.userId && !!config.secret && !!config.serviceUrl;

    if (!isConfigured) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      return res.json({
        success: true,
        syncedCount: 5,
        logs: [
          "Iniciando sincronización directa de stock desde StarPOS (MODO DEMO SIMULADO)...",
          "🔑 [Simulado] Conectado con la API de StarPOS.",
          "Consultando /v1/CurrentStock...",
          "Recuperados 5 registros de stock desde StarPOS.",
          "   -> \"Queso Cremoso x100g\" stock actualizado de forma directa a: 15",
          "   -> \"Coca-Cola 500ml\" stock actualizado de forma directa a: 80",
          "   -> \"Alfajor Triple Milka\" stock actualizado de forma directa a: 15",
          "🎉 [Simulado] Sincronización directa de stock finalizada con éxito."
        ]
      });
    }

    try {
      const result = await syncStockFromStarPOS();
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).json({
        success: false,
        error: msg || "Error al sincronizar stock con StarPOS"
      });
    }
  });

  // Sincronizar PRECIOS desde StarPOS → Firestore
  // Usa GET /v1/Products para traer precios y actualizar los productos existentes.
  // Solo toca el campo price, nunca borra fotos ni datos.
  // Estado en memoria del último sync de precios (para polling)
  let lastPriceSync: { running: boolean; result: any; startedAt?: number } = { running: false, result: null };

  // Auto-reset si lleva más de 5 minutos (el proceso crasheó o se colgó)
  const SYNC_TIMEOUT_MS = 5 * 60 * 1000;

  router.post("/pull-prices", requireAdmin, async (_req, res) => {
    // Si ya está corriendo, verificar timeout
    if (lastPriceSync.running) {
      const elapsed = lastPriceSync.startedAt ? Date.now() - lastPriceSync.startedAt : 0;
      if (elapsed > SYNC_TIMEOUT_MS) {
        console.warn(`[StarPOS] Sync stuck por ${Math.round(elapsed/1000)}s — reseteando flag.`);
        lastPriceSync = { running: false, result: { success: false, error: "Sincronización anterior expiró (timeout 5 min). Intentá de nuevo.", logs: ["⚠️ Timeout: la sincronización anterior no terminó en 5 minutos."] } };
      } else {
        return res.json({ success: false, error: "Ya hay una sincronización en curso. Esperá unos segundos.", running: true });
      }
    }

    // Responder inmediatamente y procesar en background
    lastPriceSync = { running: true, result: null, startedAt: Date.now() };
    res.json({ success: true, message: "Sincronización iniciada en background. Consultá /api/starpos/pull-prices-status para ver el resultado.", background: true });

    // Ejecutar en background
    try {
      const result = await pullPricesFromStarPOS();
      lastPriceSync = { running: false, result };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastPriceSync = { running: false, result: { success: false, error: msg, logs: [`❌ Error: ${msg}`] } };
    }
  });

  // Endpoint para consultar el estado/resultado del último sync
  router.get("/pull-prices-status", requireAdmin, async (_req, res) => {
    if (lastPriceSync.running) {
      const elapsed = lastPriceSync.startedAt ? Date.now() - lastPriceSync.startedAt : 0;
      if (elapsed > SYNC_TIMEOUT_MS) {
        // Auto-reset stuck state
        lastPriceSync = { running: false, result: { success: false, error: "Sincronización expiró (timeout 5 min).", logs: ["⚠️ Timeout: la sincronización anterior no terminó en 5 minutos."] } };
      } else {
        return res.json({ running: true, elapsed: Math.round(elapsed / 1000), message: `Sincronización en curso... (${Math.round(elapsed / 1000)}s)` });
      }
    }
    if (lastPriceSync.result) {
      return res.json({ running: false, ...lastPriceSync.result });
    }
    return res.json({ running: false, message: "No hay sincronización reciente." });
  });

  // ==========================================
  // SYNC-NOW: boton para que German/admins sincronicen al instante
  // despues de cargar mercaderia con el lector en StarPOS.
  // Ejecuta ventas + precios en una sola llamada.
  // ==========================================
  router.post("/sync-now", requireAdmin, async (_req, res) => {
    try {
      const adminDb = getAdminFirestore();
      if (!adminDb) {
        return res.status(500).json({ success: false, error: "Firebase admin no disponible" });
      }

      const snap = await adminDb.collection("products").get();
      const products: Record<string, unknown>[] = [];
      snap.forEach(d => products.push({ id: d.id, ...d.data() }));

      const logs: string[] = ["🚀 Sync manual iniciada..."];

      // 1. Ventas y stock
      let salesOk = false;
      try {
        const salesResult = await syncSalesAndDiscountStock(products as any[]);
        salesOk = salesResult.success;
        logs.push(`Ventas: ${salesResult.ticketsFetched} tickets, ${salesResult.stockReductions?.length || 0} reducciones de stock`);
      } catch (e: any) {
        logs.push(`⚠️ Ventas: ${e.message}`);
      }

      // 2. Precios
      let pricesOk = false;
      try {
        const pricesResult = await pullPricesFromStarPOS();
        pricesOk = pricesResult.success;
        logs.push(`Precios: ${pricesResult.updatedCount || 0} actualizados`);
      } catch (e: any) {
        logs.push(`⚠️ Precios: ${e.message}`);
      }

      logs.push(salesOk || pricesOk ? "✅ Sync completada" : "❌ Ambas operaciones fallaron");
      return res.json({ success: salesOk || pricesOk, logs });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err.message });
    }
  });

    // Pull prices con cron-token (para testing sin auth Firebase)
  router.post("/pull-prices-cron", cronLimiter, async (req, res) => {
    const token = req.headers["x-cron-token"];
    const expected = process.env.CRON_SECRET_TOKEN;
    if (!expected || token !== expected) {
      return res.status(401).json({ success: false, error: "Token inválido" });
    }
    try {
      const result = await pullPricesFromStarPOS();
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).json({ success: false, error: msg });
    }
  });

  // ==========================================
  // FIX-PRICES: Corregir precios específicos manualmente
  // Protegido por token secreto. Body: { fixes: [{name: "...", price: 1234}] }
  // ==========================================
  router.post("/fix-prices", cronLimiter, async (req, res) => {
    const token = req.headers["x-cron-token"];
    const expected = process.env.CRON_SECRET_TOKEN;
    if (!expected || token !== expected) {
      return res.status(401).json({ success: false, error: "Token inválido" });
    }
    try {
      const { fixes } = req.body as { fixes: { name: string; price: number }[] };
      if (!fixes || !Array.isArray(fixes) || fixes.length === 0) {
        return res.status(400).json({ success: false, error: "Body debe ser { fixes: [{name, price}] }" });
      }

      // Leer todos los productos de Firestore
      const adminDb = getAdminFirestore();
      if (!adminDb) {
        return res.status(500).json({ success: false, error: "No se pudo inicializar firebase-admin" });
      }
      const snapshot = await adminDb.collection('products').get();
      const products = snapshot.docs.map(d => ({ ...(d.data() as { name?: string; price?: number }), docId: d.id }));

      const results: string[] = [];
      for (const fix of fixes) {
        const match = products.find(p => p.name?.toLowerCase() === fix.name.toLowerCase());
        if (!match) {
          results.push(`❌ "${fix.name}" no encontrado en Firestore`);
          continue;
        }
        if (!match.docId) {
          results.push(`❌ "${fix.name}" encontrado pero sin ID de documento`);
          continue;
        }
        const oldPrice = match.price || 0;
        await adminDb.collection('products').doc(match.docId).set({ price: fix.price }, { merge: true });
        results.push(`✅ "${match.name}": $${oldPrice} → $${fix.price}`);
      }

      return res.json({ success: true, results });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  // ==========================================
  // SYNC POR PASOS (cron)
  // Los tres pasos corrían encadenados dentro de un solo request de /auto-sync,
  // y el de stock iba último: si el request se cortaba o el paso tiraba error,
  // el stock quedaba sin correr y nadie se enteraba (el error se devolvía en la
  // respuesta HTTP que el cron descarta). Ahora cada paso tiene su propio
  // endpoint, loguea con pino y deja su timestamp/error en Firestore.
  // ==========================================

  const cronAutorizado = (req: { headers: Record<string, unknown> }): boolean => {
    const expected = process.env.CRON_SECRET_TOKEN;
    return Boolean(expected) && req.headers["x-cron-token"] === expected;
  };

  const starposConfigurado = (): boolean => Boolean(
    process.env.STARPOS_USER_ID && process.env.STARPOS_SECRET && process.env.STARPOS_SERVICE_URL
  );

  const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

  /** Último log con error, para no guardar un error vacío cuando success es false. */
  const ultimoError = (logs: string[]): string => {
    const malos = logs.filter(l => l.includes("❌") || l.includes("⚠️"));
    return malos.length > 0 ? malos[malos.length - 1] : "El paso terminó sin éxito";
  };

  interface PasoCorrido<T> { result: T; durationMs: number; error: string | null; }

  /** Cronometra, loguea y persiste el resultado de un paso. */
  async function finalizarPaso<T extends { success: boolean; logs: string[] }>(
    paso: PasoSync, result: T, t0: number, error: string | null
  ): Promise<PasoCorrido<T>> {
    const durationMs = Date.now() - t0;
    const ok = result.success && !error;
    const errorFinal = ok ? null : (error || ultimoError(result.logs));
    if (ok) {
      logger.info({ paso, durationMs }, "[StarPOS] paso del sync OK");
    } else {
      logger.error({ paso, durationMs, err: errorFinal }, "[StarPOS] paso del sync falló");
    }
    await guardarEstadoPaso(paso, { ok, error: errorFinal, durationMs });
    return { result, durationMs, error: errorFinal };
  }

  type ResultadoVentas = { success: boolean; ticketsFetched: number; closedCashFetched: number; stockReductions: unknown[]; logs: string[] };
  type ResultadoPrecios = { success: boolean; updatedCount: number; logs: string[]; noMatchNames?: string[] };
  type ResultadoStock = { success: boolean; syncedCount: number; logs: string[]; plan?: { ocultados?: unknown[]; negativos?: unknown[] } };

  async function pasoVentas(): Promise<PasoCorrido<ResultadoVentas>> {
    const t0 = Date.now();
    const result: ResultadoVentas = { success: false, ticketsFetched: 0, closedCashFetched: 0, stockReductions: [], logs: [] };
    let error: string | null = null;
    try {
      const adminDb = getAdminFirestore();
      if (!adminDb) throw new Error("Firebase admin no disponible");
      const snap = await adminDb.collection("products").get();
      const products: Record<string, unknown>[] = [];
      snap.forEach(d => products.push({ id: d.id, ...d.data() }));
      const r = await syncSalesAndDiscountStock(products as never[]);
      Object.assign(result, r);
      if (!r.success) error = ultimoError(r.logs);
    } catch (e: unknown) {
      error = mensajeDe(e);
      result.logs.push(`⚠️ Error al sincronizar ventas/stock: ${error}`);
    }
    return finalizarPaso("Sales", result, t0, error);
  }

  async function pasoPrecios(): Promise<PasoCorrido<ResultadoPrecios>> {
    const t0 = Date.now();
    const result: ResultadoPrecios = { success: false, updatedCount: 0, logs: [] };
    let error: string | null = null;
    try {
      const r = await pullPricesFromStarPOS();
      Object.assign(result, r);
      if (!r.success) error = ultimoError(r.logs);
    } catch (e: unknown) {
      error = mensajeDe(e);
      result.logs.push(`⚠️ Error al sincronizar precios: ${error}`);
    }
    return finalizarPaso("Prices", result, t0, error);
  }

  async function pasoStock(): Promise<PasoCorrido<ResultadoStock>> {
    const t0 = Date.now();
    const result: ResultadoStock = { success: false, syncedCount: 0, logs: [] };
    let error: string | null = null;
    try {
      const r = await syncStockFromStarPOS();
      Object.assign(result, r);
      if (!r.success) error = ultimoError(r.logs);
    } catch (e: unknown) {
      error = mensajeDe(e);
      result.logs.push(`⚠️ Error al sincronizar stock: ${error}`);
    }
    return finalizarPaso("Stock", result, t0, error);
  }

  // 1 de 3: ventas (tickets y cierres de caja)
  router.post("/sync-sales-cron", cronLimiter, async (req, res) => {
    if (!cronAutorizado(req)) return res.status(401).json({ success: false, error: "Token inválido" });
    if (!starposConfigurado()) return res.json({ success: false, error: "StarPOS no configurado" });
    const p = await pasoVentas();
    return res.json({
      success: p.result.success,
      paso: "ventas",
      durationMs: p.durationMs,
      error: p.error,
      timestamp: new Date().toISOString(),
      ticketsFetched: p.result.ticketsFetched,
      closedCashFetched: p.result.closedCashFetched,
      stockReductions: p.result.stockReductions.length,
      logs: p.result.logs
    });
  });

  // 2 de 3: precios desde el catálogo de StarPOS
  router.post("/sync-prices-cron", cronLimiter, async (req, res) => {
    if (!cronAutorizado(req)) return res.status(401).json({ success: false, error: "Token inválido" });
    if (!starposConfigurado()) return res.json({ success: false, error: "StarPOS no configurado" });
    const p = await pasoPrecios();
    return res.json({
      success: p.result.success,
      paso: "precios",
      durationMs: p.durationMs,
      error: p.error,
      timestamp: new Date().toISOString(),
      pricesUpdated: p.result.updatedCount,
      logs: p.result.logs,
      noMatch: p.result.noMatchNames || []
    });
  });

  // 3 de 3: stock desde /v1/CurrentStock. Es el que se venía cayendo.
  router.post("/sync-stock-cron", cronLimiter, async (req, res) => {
    if (!cronAutorizado(req)) return res.status(401).json({ success: false, error: "Token inválido" });
    if (!starposConfigurado()) return res.json({ success: false, error: "StarPOS no configurado" });
    const p = await pasoStock();
    return res.json({
      success: p.result.success,
      paso: "stock",
      durationMs: p.durationMs,
      error: p.error,
      timestamp: new Date().toISOString(),
      stockUpdated: p.result.syncedCount,
      stockOcultados: p.result.plan?.ocultados?.length ?? 0,
      stockNegativos: p.result.plan?.negativos?.length ?? 0,
      logs: p.result.logs
    });
  });

  // ==========================================
  // AUTO-SYNC DIARIO (llamado por cron/scheduled task)
  // Se mantiene por compatibilidad con la tarea programada que ya existe:
  // internamente corre los mismos tres pasos, uno atrás del otro.
  // Tarda entre 2 y 4 minutos, así que conviene migrar a los tres endpoints.
  // ==========================================
  router.post("/auto-sync", cronLimiter, async (req, res) => {
    if (!cronAutorizado(req)) {
      return res.status(401).json({ success: false, error: "Token inválido" });
    }
    if (!starposConfigurado()) {
      return res.json({ success: false, error: "StarPOS no configurado" });
    }

    try {
      const ventas = await pasoVentas();
      const precios = await pasoPrecios();
      // El stock va último a propósito: StarPOS es la fuente de verdad de las
      // unidades, así que pisa lo que hayan dejado los pasos anteriores.
      const stock = await pasoStock();

      const overallSuccess = ventas.result.success || precios.result.success || stock.result.success;

      return res.json({
        success: overallSuccess,
        timestamp: new Date().toISOString(),
        ticketsFetched: ventas.result.ticketsFetched,
        closedCashFetched: ventas.result.closedCashFetched,
        stockReductions: ventas.result.stockReductions.length,
        pricesUpdated: precios.result.updatedCount,
        stockUpdated: stock.result.syncedCount,
        stockOcultados: stock.result.plan?.ocultados?.length ?? 0,
        stockNegativos: stock.result.plan?.negativos?.length ?? 0,
        salesSuccess: ventas.result.success,
        pricesSuccess: precios.result.success,
        stockSuccess: stock.result.success,
        salesDurationMs: ventas.durationMs,
        pricesDurationMs: precios.durationMs,
        stockDurationMs: stock.durationMs,
        salesError: ventas.error,
        pricesError: precios.error,
        stockError: stock.error,
        logs: [...ventas.result.logs, "---", ...precios.result.logs, "---", ...stock.result.logs],
        noMatch: precios.result.noMatchNames || []
      });
    } catch (err: unknown) {
      const msg = mensajeDe(err);
      logger.error({ err: msg }, "[StarPOS] auto-sync error");
      return res.status(502).json({
        success: false,
        error: msg || "Error en auto-sync",
        timestamp: new Date().toISOString()
      });
    }
  });

  // Diagnóstico rápido de conexión StarPOS (protegido por cron token, no requiere Firebase auth)
  router.get("/diagnose-quick", cronLimiter, async (req, res) => {
    const token = req.headers["x-cron-token"];
    const expected = process.env.CRON_SECRET_TOKEN;
    if (!expected || token !== expected) {
      return res.status(401).json({ success: false, error: "Token inválido" });
    }

    const serviceUrl = process.env.STARPOS_SERVICE_URL || "";
    const userId = process.env.STARPOS_USER_ID || "";
    const secret = process.env.STARPOS_SECRET || "";
    const logs: string[] = [];

    logs.push(`URL configurada: ${serviceUrl || "(vacía)"}`);
    logs.push(`User ID: ${userId ? userId.substring(0, 4) + "..." : "(vacío)"}`);
    logs.push(`Secret: ${secret ? "****" : "(vacío)"}`);

    if (!serviceUrl) {
      return res.json({ success: false, logs, error: "STARPOS_SERVICE_URL está vacía" });
    }

    // Extraer hostname para probar múltiples puertos
    let baseHost = "";
    try { const p = new URL(serviceUrl); baseHost = p.hostname; } catch { baseHost = serviceUrl.replace(/^https?:\/\//, '').replace(/:\d+.*/, '').replace(/\/.*/, ''); }

    const urlsToTest = [...new Set([
      serviceUrl.replace(/\/$/, ''),
      `http://${baseHost}:8090`,
      `http://${baseHost}:8080`,
      `http://${baseHost}`,
      `https://${baseHost}`,
      `https://${baseHost}:8443`,
    ])];

    for (const testUrl of urlsToTest) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        const authUrl = `${testUrl}/v1/Authenticate`;
        logs.push(`--- Probando: ${authUrl} ---`);

        const resp = await fetch(authUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: userId, secret, service: "https://starpos.com/api" }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const text = await resp.text();
        logs.push(`✅ HTTP ${resp.status} — ${text.substring(0, 150)}`);

        if (resp.ok) {
          logs.push(`🎯 FUNCIONA en ${testUrl}`);
          try {
            const ctrl2 = new AbortController();
            const t2 = setTimeout(() => ctrl2.abort(), 20000);
            const tkn = JSON.parse(text);
            const bearer = tkn?.token || tkn?.access_token || tkn;
            const prodResp = await fetch(`${testUrl}/v1/Products`, {
              headers: { 'Authorization': `Bearer ${typeof bearer === 'string' ? bearer : JSON.stringify(bearer)}` },
              signal: ctrl2.signal,
            });
            clearTimeout(t2);
            const prodText = await prodResp.text();
            logs.push(`Products: HTTP ${prodResp.status}, ${prodText.length} chars`);
            try {
              const parsed = JSON.parse(prodText);
              const arr = Array.isArray(parsed) ? parsed : (parsed?.Products || parsed?.data || parsed?.payload || parsed?.items || []);
              if (Array.isArray(arr)) {
                const withStock = arr.filter((p: any) => p?.in_stock === true);
                logs.push(`Total: ${arr.length}, con stock: ${withStock.length}`);
              }
            } catch { logs.push("No se pudo parsear Products JSON"); }
          } catch (e2: any) { logs.push(`Products: ${e2.message}`); }
          return res.json({ success: true, workingUrl: testUrl, logs });
        }
      } catch (err: any) {
        const cause = err.cause ? ` (${err.cause.code || ''})` : '';
        logs.push(`❌ ${err.message}${cause}`);
      }
    }
    return res.json({ success: false, logs, error: "Ningún puerto/protocolo funcionó" });
  });

  // Get imported StarPOS tickets for AdminPanel display
  router.get("/sales", requireAdmin, async (req, res) => {
    const adminDb = getAdminFirestore();
    if (!adminDb) {
      console.warn("[StarPOS] Sin FIREBASE_SERVICE_ACCOUNT_JSON: no se pueden leer las ventas importadas.");
      return res.json({ success: true, sales: [], degraded: true });
    }

    try {
      const snap = await adminDb
        .collection("starpos_imported_sales")
        .orderBy("importedAt", "desc")
        .limit(20)
        .get();
      const list: Record<string, unknown>[] = [];
      snap.forEach(docObj => {
        list.push({ id: docObj.id, ...docObj.data() });
      });
      return res.json({ success: true, sales: list });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn("[StarPOS] No se pudo consultar starpos_imported_sales:", msg);
      return res.json({ success: true, sales: [], degraded: true });
    }
  });

  // ==========================================
  // VERIFICAR GÓNDOLA (pistola USB)
  // ==========================================
  //
  // Escanear un producto y contestar en el acto qué es ese código para StarPOS
  // y qué producto de la app lo tiene. Para que sea usable con la pistola hace
  // falta que cada escaneo conteste al instante, pero el catálogo (~11.500
  // códigos) y CurrentStock (~2.700 filas) tardan casi un minuto en bajar.
  // Por eso se cargan una vez y quedan en memoria del proceso un rato.
  //
  // El cache es solo de lectura y se refresca a mano con /preparar. Las
  // escrituras nunca se apoyan en él: el chequeo de código repetido va siempre
  // contra Firestore, porque un cache viejo podría dejar pasar un duplicado.

  const BARCODE_RE = /^\d{8,14}$/;
  const GONDOLA_TTL_MS = 15 * 60 * 1000;

  interface DatosGondola {
    catalogo: ArticuloCatalogo[];
    rows: StarPOSStockRow[];
    productos: ProductoAppVerificacion[];
    cargadoEn: number;
  }

  let cacheGondola: DatosGondola | null = null;
  // Si dos escaneos llegan juntos con el cache frío, comparten la misma carga
  // en vez de pedirle el catálogo dos veces a StarPOS.
  let cargandoGondola: Promise<DatosGondola> | null = null;

  async function leerProductosApp(): Promise<ProductoAppVerificacion[]> {
    const adminDb = getAdminFirestore();
    if (!adminDb) throw new Error("Falta FIREBASE_SERVICE_ACCOUNT_JSON: no se puede leer el catálogo de la app.");
    const snap = await adminDb.collection("products").get();
    const out: ProductoAppVerificacion[] = [];
    snap.forEach(d => {
      const data = d.data() as Record<string, unknown>;
      out.push({
        id: d.id,
        name: typeof data.name === "string" ? data.name : "",
        barcode: typeof data.barcode === "string" ? data.barcode : "",
        price: data.price,
        stockQty: data.stockQty,
        inStock: data.inStock,
        image: data.image,
        manualPriceOverride: data.manualPriceOverride,
        manualStockOverride: data.manualStockOverride,
      });
    });
    return out;
  }

  async function datosGondola(forzar = false): Promise<DatosGondola> {
    if (!forzar && cacheGondola && Date.now() - cacheGondola.cargadoEn < GONDOLA_TTL_MS) {
      return cacheGondola;
    }
    if (cargandoGondola) return cargandoGondola;

    cargandoGondola = (async () => {
      const [catalogo, rows, productos] = await Promise.all([
        fetchCatalogoStarPOS(),
        fetchCurrentStock(500),
        leerProductosApp(),
      ]);
      const datos: DatosGondola = { catalogo, rows, productos, cargadoEn: Date.now() };
      cacheGondola = datos;
      return datos;
    })();

    try {
      return await cargandoGondola;
    } finally {
      cargandoGondola = null;
    }
  }

  /** Refleja en el cache lo que se acaba de escribir, para que el próximo escaneo lo vea. */
  function actualizarCache(id: string, cambios: Record<string, unknown>) {
    if (!cacheGondola) return;
    const p = cacheGondola.productos.find(x => x.id === id);
    if (p) Object.assign(p, cambios);
  }

  // Carga (o recarga) catálogo + stock + productos. Devuelve solo conteos.
  router.post("/verificar-gondola/preparar", requireAdmin, async (_req, res) => {
    try {
      const d = await datosGondola(true);
      return res.json({
        success: true,
        catalogo: d.catalogo.length,
        stock: d.rows.length,
        productos: d.productos.length,
        cargadoEn: new Date(d.cargadoEn).toISOString(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).json({ success: false, error: msg });
    }
  });

  // Un escaneo: qué es el código en StarPOS y qué producto de la app lo tiene.
  router.get("/verificar-gondola", requireAdmin, async (req, res) => {
    const barcode = String(req.query.barcode || "").trim();
    if (!BARCODE_RE.test(barcode)) {
      return res.status(400).json({ success: false, error: "El código tiene que ser de 8 a 14 dígitos." });
    }
    try {
      const d = await datosGondola();
      const r = verificarCodigoGondola(barcode, d.catalogo, d.rows, d.productos);

      // Con ?destino=<id> se informa además si ese producto tiene el precio o
      // el stock fijados a mano, para poder avisarlo antes de confirmar.
      const destinoId = String(req.query.destino || "").trim();
      let destino: { id: string; price: number | null; precioManual: boolean; stockManual: boolean } | null = null;
      if (destinoId) {
        const dp = d.productos.find(x => x.id === destinoId);
        if (dp) {
          destino = {
            id: dp.id,
            price: typeof dp.price === "number" ? dp.price : null,
            precioManual: dp.manualPriceOverride === true,
            stockManual: dp.manualStockOverride === true,
          };
        }
      }

      return res.json({ success: true, cargadoEn: new Date(d.cargadoEn).toISOString(), destino, ...r });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(502).json({ success: false, error: msg });
    }
  });

  // Reasignar el código a un producto de la app y dejarle stock/precio al día.
  router.post("/verificar-gondola/asignar", requireAdmin, async (req, res) => {
    const id = String(req.body?.id || "").trim();
    const barcode = String(req.body?.barcode || "").trim();

    if (!id) return res.status(400).json({ success: false, error: "Falta el producto." });
    if (!BARCODE_RE.test(barcode)) {
      return res.status(400).json({ success: false, error: "El código tiene que ser de 8 a 14 dígitos." });
    }

    const adminDb = getAdminFirestore();
    if (!adminDb) return res.status(503).json({ success: false, error: "Sin credenciales de servidor para escribir." });

    try {
      // Duplicado: siempre contra Firestore, nunca contra el cache.
      const dup = await adminDb.collection("products").where("barcode", "==", barcode).get();
      const otro = dup.docs.find(d => d.id !== id);
      if (otro) {
        const n = (otro.data() as Record<string, unknown>).name;
        return res.status(409).json({
          success: false,
          error: `Ese código ya lo tiene "${typeof n === "string" ? n : otro.id}".`,
        });
      }

      const ref = adminDb.collection("products").doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ success: false, error: "El producto ya no existe." });
      const actual = snap.data() as Record<string, unknown>;

      const d = await datosGondola();
      const art = d.catalogo.find(a => String(a.barcode).trim() === barcode) || null;
      const stocks = stockPorCodigo(d.rows);
      const stock = stocks.has(barcode) ? (stocks.get(barcode) as number) : null;

      const plan = planAsignacionGondola(actual, art, stock, barcode);
      const { cambios, bajaFuerte, precioAnterior, precioNuevo, precioManual, stockManual } = plan;

      // Red de seguridad: nunca escribir fotos, nombres ni descripciones.
      assertCamposAsignacion(cambios);
      await ref.update(cambios);
      actualizarCache(id, cambios);

      const stockFinal = typeof cambios.stockQty === "number" ? (cambios.stockQty as number) : null;
      return res.json({
        success: true,
        id,
        codigoAnterior: typeof actual.barcode === "string" ? actual.barcode : "",
        cambios,
        bajaFuerte,
        precioAnterior,
        precioNuevo,
        precioManual,
        stockManual,
        // El POS puede decir 0 o negativo: ahí no hay mercadería real y
        // conviene apagarlo a mano para que no se venda lo que no hay.
        sugerirApagar: stock === null || stock <= 0,
        stockReal: stock,
        stockFinal,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  // Apagar un producto a mano: no se vende y el sync horario no lo revive.
  router.post("/verificar-gondola/apagar", requireAdmin, async (req, res) => {
    const id = String(req.body?.id || "").trim();
    if (!id) return res.status(400).json({ success: false, error: "Falta el producto." });

    const adminDb = getAdminFirestore();
    if (!adminDb) return res.status(503).json({ success: false, error: "Sin credenciales de servidor para escribir." });

    try {
      const cambios = {
        inStock: false,
        manualStockOverride: true,
        manualStockOverrideAt: new Date().toISOString(),
      };
      await adminDb.collection("products").doc(id).update(cambios);
      actualizarCache(id, cambios);
      return res.json({ success: true, id, cambios });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  /**
   * CONTEO DESDE LA APP — puente para los productos con stock negativo.
   *
   * Un stock negativo en StarPOS significa que se vendio mercaderia que nunca
   * se ingreso al POS: el numero no sirve y el sync no lo escribe, asi que el
   * producto se queda sin stockQty hasta que alguien corrija el POS. Contar las
   * unidades en la gondola y mandarlas por aca destraba la venta mientras tanto.
   *
   * Escribe stockQty, inStock y conteoApp. NO toca manualStockOverride: ese es
   * otro mecanismo (exime al producto del sync para siempre) y pisarlo dejaria
   * el producto fuera del sync aun despues de que StarPOS se corrija.
   */
  router.post("/conteo", requireAdmin, async (req: AuthedRequest, res) => {
    const id = String(req.body?.id || "").trim();
    const cantidadCruda = req.body?.cantidad;

    if (!id) return res.status(400).json({ success: false, error: "Falta el producto." });

    // El numero viaja como number o como string desde un <input>. Un campo
    // vacio NO es 0: seria apagar un producto sin querer.
    const n = typeof cantidadCruda === "number" ? cantidadCruda
      : (typeof cantidadCruda === "string" && cantidadCruda.trim() !== "" ? Number(cantidadCruda) : NaN);
    if (!Number.isFinite(n) || n < 0) {
      return res.status(400).json({ success: false, error: "Poné cuántas unidades hay (0 o más)." });
    }
    if (n > 100000) {
      return res.status(400).json({ success: false, error: "Esa cantidad no parece real." });
    }
    const cantidad = Math.floor(n);

    const adminDb = getAdminFirestore();
    if (!adminDb) return res.status(503).json({ success: false, error: "Sin credenciales de servidor para escribir." });

    try {
      const ref = adminDb.collection("products").doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ success: false, error: "El producto ya no existe." });

      const cambios = {
        stockQty: cantidad,
        inStock: cantidad > LOW_STOCK_THRESHOLD,
        conteoApp: {
          cantidad,
          fecha: new Date().toISOString(),
          admin: req.admin?.email || "",
        },
      };

      // Red de seguridad: este endpoint NO puede tocar nada mas. Sobre todo ni
      // el nombre, ni la foto, ni manualStockOverride.
      const permitidos = new Set(["stockQty", "inStock", "conteoApp"]);
      const extra = Object.keys(cambios).filter(k => !permitidos.has(k));
      if (extra.length > 0) {
        throw new Error(`ABORTADO: el conteo incluye campos no permitidos: ${extra.join(", ")}`);
      }

      await ref.update(cambios);
      actualizarCache(id, { stockQty: cambios.stockQty, inStock: cambios.inStock });

      return res.json({
        success: true,
        id,
        cantidad,
        inStock: cambios.inStock,
        fecha: cambios.conteoApp.fecha,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  // ==========================================
  // DESCARTAR UN DUPLICADO SUGERIDO
  // "No es este": el admin dice que ese codigo de StarPOS NO es el mismo
  // producto. Se guarda en el producto (duplicadosDescartados) para que los
  // syncs siguientes tampoco lo sugieran, y se marca en la lista de revision
  // para que la sugerencia desaparezca ya, sin esperar al proximo sync.
  // NO toca el stock ni ningun otro campo del producto.
  // ==========================================
  router.post("/duplicados/descartar", requireAdmin, async (req, res) => {
    const id = String(req.body?.id || "").trim();
    const barcode = String(req.body?.barcode || "").trim();
    const deshacer = req.body?.deshacer === true;
    if (!id || !barcode) {
      return res.status(400).json({ success: false, error: "Falta el producto o el código." });
    }

    const adminDb = getAdminFirestore();
    if (!adminDb) return res.status(503).json({ success: false, error: "Sin credenciales de servidor para escribir." });

    try {
      const ref = adminDb.collection("products").doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ success: false, error: "El producto no existe." });

      const actuales = descartesDe((snap.data() as Record<string, unknown>)?.duplicadosDescartados);
      const descartados = deshacer
        ? actuales.filter(c => c !== barcode)
        : (actuales.includes(barcode) ? actuales : [...actuales, barcode]);

      // Un solo campo, y nada mas: el stock y el precio no se tocan.
      const cambios = { duplicadosDescartados: descartados };
      const extra = Object.keys(cambios).filter(k => k !== "duplicadosDescartados");
      if (extra.length > 0) {
        throw new Error(`ABORTADO: la escritura incluye campos no permitidos: ${extra.join(", ")}`);
      }
      await ref.update(cambios);

      // Reflejarlo en la lista que lee el panel, asi no reaparece al recargar.
      try {
        const revRef = adminDb.collection("settings").doc("starpos_revision");
        const revSnap = await revRef.get();
        const rev = (revSnap.data() || {}) as { negativos?: Record<string, unknown>[] };
        if (Array.isArray(rev.negativos)) {
          let tocado = false;
          for (const n of rev.negativos) {
            if (String(n?.id || "") !== id) continue;
            const dups = n.duplicados;
            if (!Array.isArray(dups)) continue;
            for (const d of dups as Record<string, unknown>[]) {
              if (String(d?.barcode || "") !== barcode) continue;
              if (deshacer) delete d.descartado;
              else d.descartado = true;
              tocado = true;
            }
            if (tocado) {
              n.duplicadosDescartados = descartados;
            }
          }
          if (tocado) await revRef.set({ negativos: rev.negativos }, { merge: true });
        }
      } catch (e: unknown) {
        // Que falle el reflejo no invalida el descarte: el sync lo va a aplicar.
        const msg = e instanceof Error ? e.message : String(e);
        logger.warn({ id, barcode, err: msg }, "[StarPOS] no se pudo marcar el descarte en starpos_revision");
      }

      return res.json({ success: true, id, barcode, deshecho: deshacer, descartados });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  // Populate barcodes: one-shot para cruzar nombres Firestore↔StarPOS y grabar barcodes
  // Protegido con cron token (mismo que auto-sync)
  router.post("/populate-barcodes", cronLimiter, async (req, res) => {
    const token = req.headers['x-cron-token'];
    const expected = process.env.CRON_SECRET_TOKEN;
    // Sin el !expected, si faltaba la variable cualquiera entraba sin token.
    if (!expected || token !== expected) {
      return res.status(401).json({ error: 'Token inválido' });
    }

    try {
      // Aceptar productos StarPOS en el body (para cuando Railway no puede conectar a StarPOS)
      let externalProducts = undefined;
      const body = req.body;
      if (body) {
        if (Array.isArray(body)) {
          externalProducts = body;
        } else if (body.payload && Array.isArray(body.payload)) {
          externalProducts = body.payload;
        } else if (body.products && Array.isArray(body.products)) {
          externalProducts = body.products;
        }
      }
      const result = await populateBarcodes(externalProducts);
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  return router;
}
