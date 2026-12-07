import 'express-async-errors';
import express from 'express';
import path from 'path';
import fs from 'fs';
import morgan from 'morgan';
import { securityHeaders } from './middleware/security';
import { buildCorsMiddleware } from './middleware/cors';
import { globalLimiter } from './middleware/rateLimit';
import { errorHandler } from './middleware/errorHandler';
import healthRouter from './routes/health';
import importsRouter from './routes/imports';
import fifoRouter from './routes/fifo';
import fifoLotsDetailRouter from './routes/fifo/fifoLotsDetail';
import fifoSalesDetailRouter from './routes/fifo/fifoSalesDetail';
import pricesRouter from './routes/prices';
import pricesClosesRouter from './routes/pricesCloses';
import alertasRouter from './routes/alertas';
import pnlRouter from './routes/pnl';
import historialVistasRouter from './routes/historial/vistas';
import historialEstadisticasRouter from './routes/historial/estadisticas';
import historialSaldosRouter from './routes/historial/saldos';
import transactionDetailRouter from './routes/transactions/transactionDetail';
import transactionRestoreRouter from './routes/transactions/transactionRestore';
import saldosWalletRouter from './routes/transactions/saldosWallet';
import conversionRestosRouter from './routes/transactions/conversionRestos';
import assetIconsRouter from './routes/assetIcons';
import catalogRouter from './routes/catalog';
import settingsRouter from './routes/settings';
import transactionsRouter from './routes/transactions';
import fiscalRouter from './routes/fiscal';
import walletsRouter from './routes/wallets';

const app = express();

app.use(securityHeaders);
app.use(buildCorsMiddleware());

// Logging (structured, sin datos sensibles)
app.use(morgan('combined'));

app.use(globalLimiter);

// Las copias de seguridad (#453) viajan enteras en el cuerpo: unos 2,6 MB
// cifrados por cada 3.000 filas, así que su ruta admite más.
app.use('/api/settings/backup', express.json({ limit: '100mb' }));
app.use(express.json({ limit: '10mb' }));

app.use('/health', healthRouter);
app.use('/api/imports', importsRouter);
app.use('/api/fifo', fifoRouter);
app.use('/api/prices', pricesRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/transactions', transactionsRouter);
app.use('/api/fiscal', fiscalRouter);
app.use('/api/wallets', walletsRouter);
app.use('/api/v1/pnl', pnlRouter);
app.use('/api/v1/historial/vistas', historialVistasRouter);
app.use('/api/v1/historial/estadisticas', historialEstadisticasRouter);
app.use('/api/v1/historial/saldos', historialSaldosRouter);
app.use('/api/v1/saldos-wallet', saldosWalletRouter);
app.use('/api/v1/transactions', transactionDetailRouter);
app.use('/api/v1/transactions', transactionRestoreRouter);
app.use('/api/v1/transactions', conversionRestosRouter);
app.use('/api/v1/fifo', fifoLotsDetailRouter);
app.use('/api/v1/fifo', fifoSalesDetailRouter);
app.use('/api/v1/prices', pricesClosesRouter);
app.use('/api/v1/alertas', alertasRouter);
app.use('/api/assets', assetIconsRouter);

// ── Frontend estático (solo en modo Electron) ──────────────────────────────
// El frontend se sirve desde el mismo origen que el backend (127.0.0.1:3001),
// eliminando CORS completamente. El catch-all envía index.html para React Router.
if (process.env.ELECTRON_MODE === 'true') {
  const frontendDist = path.join(__dirname, '..', '..', 'frontend', 'dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }
}

// Error handler — nunca filtra detalles internos al cliente (ver middleware/errorHandler.ts)
app.use(errorHandler);

export default app;
