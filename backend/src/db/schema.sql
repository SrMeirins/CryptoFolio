-- ============================================================
-- CryptoFolio — Schema PostgreSQL
-- Estado completo para instalaciones nuevas. El historial de migraciones
-- 002-024 (pre-lanzamiento, sin instancias externas reales) está squasheado
-- aquí por completo — ver db/migrations/README.md para el detalle y la
-- convención de migraciones futuras sobre bases de datos ya desplegadas.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- ENUMS
-- ============================================================

-- INTERNAL_TRANSFER, CONVERT_IN y CONVERT_OUT NO están aquí: eran remanentes
-- de un diseño anterior (antes de que la transferencia interna se unificara
-- en TRANSFER_INTERNAL) nunca escritos por ningún parser ni ruta del backend
-- (verificado por grep en todo src/) — retirados de instalaciones nuevas.
CREATE TYPE operation_type AS ENUM (
  'BUY', 'SELL',
  'BUY_FIAT', 'BUY_CRYPTO',
  'SELL_FIAT', 'SELL_CRYPTO',
  'DEPOSIT_FIAT', 'DEPOSIT_CRYPTO',
  'WITHDRAW_FIAT',
  'WITHDRAW',
  'FEE', 'FEE_NETWORK', 'FEE_EXCHANGE',
  'TRANSFER_INTERNAL',
  'STAKING_LOCK', 'STAKING_UNLOCK', 'LAUNCHPOOL_LOCK', 'LAUNCHPOOL_UNLOCK',
  'STAKING_REWARD', 'MINING_REWARD',
  'LENDING_INTEREST', 'LENDING_INTEREST_LOCKED', 'CASHBACK',
  'AIRDROP', 'FORK',
  'GIFT_SENT', 'LOST',
  'MARGIN_BORROW', 'MARGIN_REPAY',
  'IGNORED'
);

-- NO_COMPUTABLE (#708): pérdida que no computa (art. 33.5 LIRPF): la de una
-- donación o la de una pérdida (LOST) sin «pérdida justificada».
CREATE TYPE fiscal_event_type AS ENUM (
  'GAIN',
  'LOSS',
  'NONE',
  'NO_COMPUTABLE'
);

CREATE TYPE wallet_kind AS ENUM (
  'exchange',
  'hardware',
  'software',
  'bank'
);

-- ============================================================
-- DOMINIOS
-- ============================================================

-- Cantidad/importe (EUR o cripto) que nunca puede ser negativo — precisión
-- 38,18 para evitar errores de redondeo en cripto. Centraliza el patrón
-- `NUMERIC(38, 18) CHECK (col >= 0)` repetido antes en 12+ columnas. Como
-- cualquier CHECK de columna, no rechaza NULL (solo rechaza FALSE) — las
-- columnas nullable siguen aceptando NULL sin necesitar `col IS NULL OR ...`.
-- No usar en columnas que sí pueden ser negativas de forma legítima
-- (ej. raw_transactions.change, fifo_lot_consumptions.gain_loss_eur).
CREATE DOMAIN eur_amount AS NUMERIC(38, 18) CHECK (VALUE >= 0);

-- ============================================================
-- TABLA: networks
-- ============================================================
CREATE TABLE networks (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name             TEXT NOT NULL UNIQUE,
  native_asset     TEXT NOT NULL,
  explorer_url     TEXT,
  explorer_tx_url  TEXT,
  is_predefined    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO networks (name, native_asset, explorer_url, explorer_tx_url, is_predefined) VALUES
  ('XRP Ledger', 'XRP',  'https://livenet.xrpl.org/accounts/{address}',              'https://livenet.xrpl.org/transactions/{tx_hash}',        TRUE),
  ('Ethereum',   'ETH',  'https://etherscan.io/address/{address}',                   'https://etherscan.io/tx/{tx_hash}',                       TRUE),
  ('Solana',     'SOL',  'https://explorer.solana.com/address/{address}',             'https://explorer.solana.com/tx/{tx_hash}',                TRUE),
  ('BNB Chain',  'BNB',  'https://bscscan.com/address/{address}',                    'https://bscscan.com/tx/{tx_hash}',                        TRUE),
  ('Cardano',    'ADA',  'https://cardanoscan.io/address/{address}',                 'https://cardanoscan.io/tx/{tx_hash}',                     TRUE),
  ('HBAR',       'HBAR', 'https://hashscan.io/mainnet/account/{address}',            'https://hashscan.io/mainnet/transaction/{tx_hash}',       TRUE),
  ('Stellar',    'XLM',  'https://stellar.expert/explorer/public/account/{address}', 'https://stellar.expert/explorer/public/tx/{tx_hash}',    TRUE),
  ('Polkadot Asset Hub', 'DOT',  'https://assethub-polkadot.subscan.io/account/{address}',           'https://assethub-polkadot.subscan.io/extrinsic/{tx_hash}',       TRUE),
  ('Bitcoin',            'BTC',  'https://blockstream.info/address/{address}',                        'https://blockstream.info/tx/{tx_hash}',                          TRUE),
  ('Avalanche',          'AVAX', 'https://snowtrace.io/address/{address}',                            'https://snowtrace.io/tx/{tx_hash}',                              TRUE),
  ('Tron',               'TRX',  'https://tronscan.org/#/address/{address}',                          'https://tronscan.org/#/transaction/{tx_hash}',                   TRUE);

-- ============================================================
-- TABLA: network_assets
-- ============================================================
CREATE TABLE network_assets (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  network_id       UUID NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  asset            TEXT NOT NULL,
  contract_address TEXT,
  is_predefined    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(network_id, asset)
);

INSERT INTO network_assets (network_id, asset, contract_address, is_predefined)
SELECT id, 'LINK', '0x514910771AF9Ca656af840dff83E8264EcF986CA', TRUE FROM networks WHERE name = 'Ethereum';
INSERT INTO network_assets (network_id, asset, contract_address, is_predefined)
SELECT id, 'USDC', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', TRUE FROM networks WHERE name = 'Ethereum';
INSERT INTO network_assets (network_id, asset, contract_address, is_predefined)
SELECT id, 'ONDO', '0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3', TRUE FROM networks WHERE name = 'Ethereum';
INSERT INTO network_assets (network_id, asset, contract_address, is_predefined)
SELECT id, 'WIF',  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', TRUE FROM networks WHERE name = 'Solana';
INSERT INTO network_assets (network_id, asset, contract_address, is_predefined)
SELECT id, 'PYTH', 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', TRUE FROM networks WHERE name = 'Solana';

-- ============================================================
-- TABLA: wallets
CREATE TABLE wallets (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name         TEXT NOT NULL UNIQUE,
  type         wallet_kind NOT NULL,
  is_system    BOOLEAN NOT NULL DEFAULT FALSE,
  is_default   BOOLEAN NOT NULL DEFAULT FALSE,
  color        TEXT NOT NULL DEFAULT '#6366f1',
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Wallet de sistema para activos retirados a wallets externas no rastreadas
INSERT INTO wallets (name, type, is_system, is_default, color, notes)
VALUES ('Wallets externas', 'software', TRUE, FALSE, '#6b7280',
  'Activos retirados a wallets no registradas en esta app (MetaMask, otros exchanges, etc.)');

-- Sub-cuentas de Binance (no borrables). Una por cada tipo de cuenta del CSV
-- exportado, todas con el amarillo de Binance (#525).
INSERT INTO wallets (name, type, is_system, is_default, color) VALUES
  ('Binance Spot',             'exchange', TRUE, TRUE,  '#F0B90B'),
  ('Binance Funding',          'exchange', TRUE, FALSE, '#F0B90B'),
  ('Binance Cross Margin',     'exchange', TRUE, FALSE, '#F0B90B'),
  ('Binance Isolated Margin',  'exchange', TRUE, FALSE, '#F0B90B'),
  ('Binance Strategy',         'exchange', TRUE, FALSE, '#F0B90B'),
  ('Binance Staking',          'exchange', TRUE, FALSE, '#F0B90B');

-- Bitvavo: cuenta única, sin sub-cuentas (a diferencia de Binance).
INSERT INTO wallets (name, type, is_system, is_default, color) VALUES
  ('Bitvavo', 'exchange', TRUE, FALSE, '#273A75');

-- Nombres únicos sin distinguir mayúsculas ni espacios de los extremos (#722):
-- «AUD Ledger» y «aud ledger » serían casi idénticas en los selectores.
CREATE UNIQUE INDEX wallets_nombre_sin_caja ON wallets (lower(btrim(name)));

-- Wallets renombradas por repetir el nombre de otra con distinta caja (#722),
-- al actualizar (migración 039) o al restaurar una copia antigua. Se avisan en
-- la campana mientras la wallet siga llamándose nombre_nuevo.
CREATE TABLE wallets_renombradas (
  wallet_id       UUID PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  nombre_anterior TEXT NOT NULL,
  nombre_nuevo    TEXT NOT NULL,
  renombrada_en   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Custodia de las wallets de exchange (#545): lo que indica el usuario desde
-- una fecha (NULL: desde siempre). Sin filas, regla automática o prudencia.
CREATE TABLE wallet_custodia (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wallet_id      UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  desde          DATE,
  en_espana      BOOLEAN NOT NULL,
  entidad_nombre TEXT CHECK (entidad_nombre IS NULL OR char_length(btrim(entidad_nombre)) BETWEEN 1 AND 120),
  entidad_nif    TEXT CHECK (entidad_nif IS NULL OR char_length(entidad_nif) <= 32),
  entidad_pais   CHAR(2) CHECK (entidad_pais IS NULL OR entidad_pais ~ '^[A-Z]{2}$'),
  entidad_web    TEXT CHECK (entidad_web IS NULL OR char_length(entidad_web) <= 200),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT wallet_custodia_pais_coherente CHECK (entidad_pais IS NULL OR (entidad_pais = 'ES') = en_espana)
);
CREATE UNIQUE INDEX wallet_custodia_desde_key ON wallet_custodia(wallet_id, desde) WHERE desde IS NOT NULL;
CREATE UNIQUE INDEX wallet_custodia_siempre_key ON wallet_custodia(wallet_id) WHERE desde IS NULL;

-- Plan de ventas de fin de año (#546): un plan por ejercicio; precio_eur NULL usa el precio en vivo.
CREATE TABLE plan_ventas (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  ejercicio  INTEGER NOT NULL CHECK (ejercicio BETWEEN 2009 AND 2100),
  orden      INTEGER NOT NULL CHECK (orden >= 0),
  asset      TEXT NOT NULL CHECK (asset ~ '^[A-Z0-9]{1,20}$'),
  wallet_id  UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  cantidad   NUMERIC(38, 18) NOT NULL CHECK (cantidad > 0),
  precio_eur NUMERIC(38, 10) CHECK (precio_eur IS NULL OR precio_eur > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT plan_ventas_orden_key UNIQUE (ejercicio, orden)
);

-- ============================================================
-- TABLA: wallet_addresses
-- ============================================================
CREATE TABLE wallet_addresses (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wallet_id           UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  network_id          UUID REFERENCES networks(id) ON DELETE RESTRICT,
  custom_network      TEXT,
  custom_explorer_url TEXT,
  address             TEXT,
  last_sync_at        TIMESTAMPTZ,
  last_known_balance  NUMERIC(38, 18),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_wallet_addresses_wallet  ON wallet_addresses(wallet_id);
CREATE INDEX idx_wallet_addresses_network ON wallet_addresses(network_id);

-- ============================================================
-- TABLA: network_api_keys
-- ============================================================
CREATE TABLE network_api_keys (
  network_id         UUID PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE,
  api_key_encrypted  BYTEA NOT NULL,
  api_key_iv         BYTEA NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- ============================================================
-- TABLA: claves_servicio
-- ============================================================
-- Claves de API de servicios que no son una red (versión 1.0): hoy, CoinGecko.
-- Cifradas igual que network_api_keys (AES-256-GCM con la clave maestra
-- WALLET_SYNC_ENCRYPTION_KEY). `plan` elige servidor y cabecera de CoinGecko.
CREATE TABLE claves_servicio (
  servicio           TEXT PRIMARY KEY CHECK (servicio IN ('coingecko')),
  api_key_encrypted  BYTEA NOT NULL,
  api_key_iv         BYTEA NOT NULL,
  plan               TEXT NOT NULL DEFAULT 'demo' CHECK (plan IN ('demo', 'pro')),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- ============================================================
-- TABLA: balance_sync_log
-- ============================================================
CREATE TABLE balance_sync_log (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  wallet_address_id  UUID NOT NULL REFERENCES wallet_addresses(id) ON DELETE CASCADE,
  asset              TEXT NOT NULL,
  checked_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  onchain_balance    NUMERIC,
  expected_balance   NUMERIC,
  discrepancy_pct    NUMERIC,
  status             TEXT NOT NULL CHECK (status IN ('ok', 'discrepancy', 'error')),
  -- Motivo del fallo de verificación (#336), para explicar qué hacer.
  error              TEXT CHECK (char_length(error) <= 500)
);

CREATE INDEX idx_balance_sync_log_wallet_address ON balance_sync_log(wallet_address_id, checked_at DESC);

-- ============================================================
-- TABLA: csv_imports
-- ============================================================
CREATE TABLE csv_imports (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  filename      TEXT NOT NULL,
  file_hash     TEXT NOT NULL UNIQUE,
  imported_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  row_count     INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  exchange      TEXT NOT NULL DEFAULT 'binance' CHECK (exchange IN ('binance', 'bitvavo')),
  notes         TEXT,
  -- Zona horaria del CSV en horas respecto de UTC (#599): Binance no la indica.
  desfase_horas SMALLINT NOT NULL DEFAULT 0 CONSTRAINT chk_csv_imports_desfase_horas CHECK (desfase_horas BETWEEN -12 AND 14),
  -- Importación complementaria de retiradas de Binance (#548): no crea operaciones;
  -- el periodo es el rango de fechas de su historial.
  tipo          TEXT NOT NULL DEFAULT 'transacciones' CONSTRAINT chk_csv_imports_tipo CHECK (tipo IN ('transacciones', 'retiradas')),
  periodo_desde DATE,
  periodo_hasta DATE,
  CONSTRAINT chk_csv_imports_periodo CHECK (periodo_hasta IS NULL OR periodo_desde IS NULL OR periodo_hasta >= periodo_desde)
);

-- Revisiones de cobertura (#328): huecos o tramo pendiente marcados como «no operé».
CREATE TABLE cobertura_revisiones (
  id           UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  exchange     TEXT        NOT NULL CHECK (exchange IN ('binance', 'bitvavo')),
  tipo         TEXT        NOT NULL CHECK (tipo IN ('hueco', 'pendiente')),
  desde        DATE        NOT NULL,
  hasta        DATE        NOT NULL CHECK (hasta >= desde),
  revisado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_cobertura_revisiones_exchange ON cobertura_revisiones(exchange);

-- ============================================================
-- TABLA: raw_transactions
-- ============================================================
CREATE TABLE raw_transactions (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  import_id      UUID NOT NULL REFERENCES csv_imports(id) ON DELETE CASCADE,
  user_id        TEXT NOT NULL,
  time           TIMESTAMPTZ NOT NULL,
  account        TEXT NOT NULL,
  operation      TEXT NOT NULL,
  coin           TEXT NOT NULL,
  change         NUMERIC(38, 18) NOT NULL,
  remark         TEXT,
  row_hash       TEXT NOT NULL,
  transaction_id UUID,
  -- Fila tal como venía en el CSV, sin «User ID» (#374); NULL en las antiguas.
  original_row   JSONB,
  UNIQUE(row_hash),
  CONSTRAINT chk_raw_transactions_original_row
    CHECK (original_row IS NULL OR (jsonb_typeof(original_row) = 'object' AND NOT original_row ? 'User ID'))
);

CREATE INDEX idx_raw_transactions_time   ON raw_transactions(time);
CREATE INDEX idx_raw_transactions_import ON raw_transactions(import_id);
CREATE INDEX idx_raw_transactions_tx     ON raw_transactions(transaction_id);
-- FK añadida tras crear `transactions` (más abajo en este archivo), no puede
-- ser inline aquí porque `transactions` todavía no existe en este punto.

-- ============================================================
-- TABLA: transactions
-- wallet_id referencia la tabla wallets (sin enum hardcodeado)
-- destination_wallet_id: wallet destino para WITHDRAW/TRANSFER
-- destination_pending: true cuando el destino aún no se ha asignado
-- ============================================================
CREATE TABLE transactions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  import_id             UUID REFERENCES csv_imports(id) ON DELETE SET NULL,
  operation_type        operation_type NOT NULL,
  timestamp             TIMESTAMPTZ NOT NULL,
  asset                 TEXT NOT NULL,
  amount                eur_amount NOT NULL,
  amount_net            eur_amount NOT NULL,
  cost_asset            TEXT,
  cost_amount           eur_amount,
  price_per_unit        eur_amount,
  fee_asset             TEXT,
  fee_amount            eur_amount,
  fee_eur               eur_amount,
  wallet_id             UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  account               TEXT,
  notes                 TEXT,
  manually_added        BOOLEAN NOT NULL DEFAULT FALSE,
  destination_wallet_id UUID REFERENCES wallets(id) ON DELETE RESTRICT,
  destination_pending   BOOLEAN NOT NULL DEFAULT FALSE,
  linked_tx_id          UUID REFERENCES transactions(id) ON DELETE SET NULL,
  -- Destino on-chain de un retiro (#320): dirección, red y hash, si el CSV los trae.
  counterparty_address    TEXT CHECK (char_length(counterparty_address) <= 128),
  counterparty_network_id UUID REFERENCES networks(id) ON DELETE SET NULL,
  tx_hash                 TEXT CHECK (char_length(tx_hash) <= 128),
  -- Importada editada (#378): campos tal como se importaron; NULL = no modificada.
  original_import         JSONB,
  -- Comisión ya incluida en el coste por el exchange (#415); solo informativa.
  included_fee_asset      TEXT,
  included_fee_amount     NUMERIC(38, 18),
  -- Pérdida (LOST) justificada (#708): solo así computa como pérdida patrimonial.
  perdida_justificada     BOOLEAN NOT NULL DEFAULT FALSE,
  -- Depósito de cripto externo importado (#721): coste de adquisición por revisar.
  deposito_externo        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_transactions_timestamp ON transactions(timestamp);
CREATE INDEX idx_transactions_asset     ON transactions(asset);
CREATE INDEX idx_transactions_type      ON transactions(operation_type);
CREATE INDEX idx_transactions_wallet    ON transactions(wallet_id);
CREATE INDEX idx_transactions_dest      ON transactions(destination_wallet_id);
CREATE INDEX idx_transactions_editadas  ON transactions(timestamp) WHERE original_import IS NOT NULL;
-- Búsquedas por activo sin distinguir mayúsculas y por importación (#684).
CREATE INDEX idx_transactions_asset_upper      ON transactions(UPPER(asset));
CREATE INDEX idx_transactions_cost_asset_upper ON transactions(UPPER(cost_asset));
CREATE INDEX idx_transactions_fee_asset_upper  ON transactions(UPPER(fee_asset));
CREATE INDEX idx_transactions_import           ON transactions(import_id);
CREATE INDEX idx_transactions_deposito_externo ON transactions(timestamp) WHERE deposito_externo AND operation_type = 'DEPOSIT_CRYPTO' AND price_per_unit IS NULL;
-- Clave foránea de las comisiones enlazadas (#736): ON DELETE SET NULL la recorre al borrar.
CREATE INDEX idx_transactions_linked          ON transactions(linked_tx_id) WHERE linked_tx_id IS NOT NULL;
ALTER TABLE transactions ADD CONSTRAINT chk_transactions_included_fee CHECK (
  (included_fee_asset IS NULL) = (included_fee_amount IS NULL)
  AND (included_fee_amount IS NULL OR included_fee_amount > 0)
  AND (included_fee_asset IS NULL OR char_length(included_fee_asset) <= 32)
);
ALTER TABLE transactions ADD CONSTRAINT chk_transactions_original_import
  CHECK (original_import IS NULL OR (jsonb_typeof(original_import) = 'object' AND NOT manually_added));

-- FK pendiente desde raw_transactions (creada antes que esta tabla más arriba)
ALTER TABLE raw_transactions
  ADD CONSTRAINT raw_transactions_transaction_id_fkey
  FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL;

-- ============================================================
-- TABLA: fifo_lots
-- wallet_id referencia la tabla wallets
-- ============================================================
CREATE TABLE fifo_lots (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  asset               TEXT NOT NULL,
  quantity_original   eur_amount NOT NULL,
  -- El rango [0, quantity_original] no lo cubre el dominio (solo ve su propio
  -- valor, no puede comparar con otra columna) — queda como CHECK de tabla.
  quantity_remaining  eur_amount NOT NULL,
  cost_basis_eur      eur_amount NOT NULL,
  price_per_unit_eur  eur_amount NOT NULL,
  fee_eur             eur_amount NOT NULL DEFAULT 0,
  -- Tipo USD por EUR (vía USDT) de la fecha de apertura (#174). El coste en USD
  -- de un lote es cost_basis_eur × usd_per_eur: como el coste se consume en
  -- proporción, la relación se mantiene durante toda la vida del lote. NULL si
  -- no hubo tipo disponible para esa fecha.
  usd_per_eur         NUMERIC(38, 18),
  open_transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  opened_at           TIMESTAMPTZ NOT NULL,
  closed_at           TIMESTAMPTZ,
  is_closed           BOOLEAN NOT NULL DEFAULT FALSE,
  wallet_id           UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  -- clock_timestamp() (no NOW()) — runFifoEngine corre en una única transacción,
  -- y NOW() devolvería el mismo valor fijo para todos los lotes de una ejecución.
  -- Se usa como desempate en getOpenLots cuando dos lotes comparten opened_at.
  created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT chk_fifo_lots_remaining_le_original CHECK (quantity_remaining <= quantity_original),
  -- Mismo umbral que FIFO_DUST_EPSILON del motor: un lote cerrado no puede
  -- tener remanente relevante.
  CONSTRAINT chk_fifo_lots_closed_no_remaining CHECK (NOT is_closed OR quantity_remaining <= 0.000001),
  CONSTRAINT chk_fifo_lots_usd_per_eur_pos CHECK (usd_per_eur IS NULL OR usd_per_eur > 0),
  -- Lote del que viene un traslado entre wallets (#544), para seguir unas unidades.
  origin_lot_id       UUID REFERENCES fifo_lots(id) ON DELETE SET NULL,
  -- Lote propio, con coste 0, de la parte de una transmisión sin lotes (#709,
  -- opción prudente). Nace cerrado: no es una compra.
  por_deficit         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_fifo_lots_asset      ON fifo_lots(asset);
CREATE INDEX idx_fifo_lots_asset_open ON fifo_lots(asset, is_closed, opened_at);
CREATE INDEX idx_fifo_lots_wallet     ON fifo_lots(wallet_id);
-- Clave foránea ON DELETE RESTRICT (#736): sin índice, borrar una transacción recorre la tabla.
CREATE INDEX idx_fifo_lots_open_tx    ON fifo_lots(open_transaction_id);

-- ============================================================
-- TABLA: fifo_lot_consumptions
-- ============================================================
CREATE TABLE fifo_lot_consumptions (
  id                       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lot_id                   UUID NOT NULL REFERENCES fifo_lots(id) ON DELETE RESTRICT,
  consuming_transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  quantity_consumed        eur_amount NOT NULL,
  cost_basis_consumed_eur  eur_amount NOT NULL,
  proceeds_eur             eur_amount NOT NULL,
  -- gain_loss_eur SÍ puede ser negativo (una pérdida) — se queda fuera del
  -- dominio eur_amount a propósito.
  gain_loss_eur            NUMERIC(38, 18) NOT NULL,
  fiscal_event_type        fiscal_event_type NOT NULL,
  consumed_at              TIMESTAMPTZ NOT NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Cómo se valoró la transmisión (#599): con el precio del momento, por «el
  -- mayor» de los dos lados de una permuta, o con el precio del día como respaldo.
  valoracion               TEXT CHECK (valoracion IN ('momento', 'mayor', 'diario')),
  -- Valores de los dos lados de la permuta en el momento, para explicar «el mayor».
  valor_entregado_eur      NUMERIC(38, 18),
  valor_recibido_eur       NUMERIC(38, 18)
);

CREATE INDEX idx_consumptions_lot         ON fifo_lot_consumptions(lot_id);
CREATE INDEX idx_fifo_lots_origin ON fifo_lots(origin_lot_id) WHERE origin_lot_id IS NOT NULL;
CREATE INDEX idx_consumptions_transaction ON fifo_lot_consumptions(consuming_transaction_id);
CREATE INDEX idx_consumptions_date        ON fifo_lot_consumptions(consumed_at);

-- Déficits del motor FIFO (#380): operaciones que pidieron más de lo que había
-- en lotes. Se vacía y se rehace en cada ejecución del motor.
CREATE TABLE fifo_shortfalls (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  asset          TEXT NOT NULL CHECK (char_length(asset) <= 32),
  wallet_id      UUID NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  requested      NUMERIC(38, 18) NOT NULL CHECK (requested > 0),
  missing        NUMERIC(38, 18) NOT NULL CHECK (missing > 0 AND missing <= requested),
  -- Efecto en Fiscal (#709): 'ninguno' (traspaso o pérdida), 'sin_computar' (la
  -- ganancia no incluye la parte sin lote) o 'coste_cero' (opción prudente).
  efecto_fiscal  TEXT NOT NULL DEFAULT 'ninguno' CHECK (efecto_fiscal IN ('ninguno', 'sin_computar', 'coste_cero')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fifo_shortfalls_tx    ON fifo_shortfalls(transaction_id);
CREATE INDEX idx_fifo_shortfalls_asset ON fifo_shortfalls(asset);

-- Operaciones valoradas sin precio (#706): sin precio de mercado de un activo,
-- valoradas a 0 €. Se vacía y se rehace en cada ejecución del motor.
CREATE TABLE fifo_sin_precio (
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  -- El mismo límite que la entrada de la API (MAX_LENGTH_SHORT): un activo
  -- más largo rompería el recálculo entero.
  asset          TEXT NOT NULL CHECK (char_length(asset) <= 100),
  PRIMARY KEY (transaction_id, asset)
);

-- ============================================================
-- TABLA: price_cache
-- ============================================================
CREATE TABLE price_cache (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  asset      TEXT NOT NULL,
  price_eur  NUMERIC(38, 18) NOT NULL,
  source     TEXT NOT NULL DEFAULT 'binance',
  price_date DATE,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(asset, price_date)
);

CREATE INDEX idx_price_cache_asset ON price_cache(asset, price_date DESC);

-- Precio del momento de una operación (#599): por activo y minuto UTC. Fuente:
-- vela de 1 minuto, de 1 hora o precio del día como respaldo.
CREATE TABLE price_momento (
  asset      TEXT NOT NULL CHECK (char_length(asset) <= 32),
  momento    TIMESTAMPTZ NOT NULL,
  price_eur  NUMERIC(38, 18) NOT NULL CHECK (price_eur > 0),
  fuente     TEXT NOT NULL CHECK (fuente IN ('1m', '1h', '1d')),
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (asset, momento)
);

-- ============================================================
-- TABLA: price_close_daily: cierre diario a las 00:00 locales de cada zona
-- (#164, #389). Antes price_close_madrid (migraciones 001 y 015).
-- ============================================================
CREATE TABLE price_close_daily (
  asset       TEXT NOT NULL,
  timezone    TEXT NOT NULL,                 -- zona IANA del día local (#389)
  close_date  DATE NOT NULL,                 -- día local cuyo cierre representa
  price_eur   NUMERIC(38, 18) NOT NULL,      -- -1 = sin precio en ninguna fuente
  source      TEXT NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT price_close_daily_pkey PRIMARY KEY (asset, timezone, close_date),
  CONSTRAINT chk_price_close_daily_source CHECK (source IN ('binance_1h', 'coingecko_daily', 'coinpaprika_daily', 'okx_1d', 'none')),
  CONSTRAINT chk_price_close_daily_price CHECK (price_eur > 0 OR (price_eur = -1 AND source = 'none')),
  CONSTRAINT chk_price_close_daily_timezone CHECK (char_length(timezone) BETWEEN 1 AND 64)
);

-- ============================================================
-- TABLA: asset_icons (#201)
-- Logos de los activos descargados por el backend y servidos desde el propio
-- origen; 'missing' = sin logo disponible (se reintenta más adelante).
-- ============================================================
-- Tramos IRPF por ejercicio (#452): solo los tipos cambiados a mano; cada
-- ejercicio parte de la escala oficial del ahorro de su año (escalasAhorro.ts).
CREATE TABLE irpf_escalas (
  ejercicio   INTEGER PRIMARY KEY CHECK (ejercicio BETWEEN 2000 AND 2100),
  tipos       NUMERIC(5, 2)[] NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_irpf_escalas_tipos CHECK (
    cardinality(tipos) BETWEEN 1 AND 10
    AND 0 < ALL(tipos) AND 100 >= ALL(tipos)
  )
);

-- Copias previas a una restauración (#453): el estado anterior, para volver atrás.
CREATE TABLE backup_snapshots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  schema      INTEGER NOT NULL,
  counts      JSONB NOT NULL,
  data        JSONB NOT NULL,
  -- Qué la generó (#864); NULL en las anteriores a la migración 042.
  origen      TEXT CONSTRAINT backup_snapshots_origen_check CHECK (origen IS NULL OR origen IN ('restauracion', 'zona-horaria', 'borrado'))
);

CREATE TABLE asset_icons (
  symbol        TEXT PRIMARY KEY,
  status        TEXT NOT NULL,
  content_type  TEXT,
  data          BYTEA,
  fetched_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- De dónde salió el logo (#449): CoinGecko, el paquete local o una bandera.
  source        TEXT,
  CONSTRAINT chk_asset_icons_status CHECK (status IN ('ok', 'missing')),
  CONSTRAINT chk_asset_icons_source CHECK (source IS NULL OR source IN ('coingecko', 'local', 'flag')),
  CONSTRAINT chk_asset_icons_content CHECK (
    (status = 'ok' AND data IS NOT NULL AND octet_length(data) <= 262144
       AND content_type IN ('image/png', 'image/jpeg', 'image/webp'))
    OR (status = 'missing' AND data IS NULL AND content_type IS NULL)
  )
);

-- ============================================================
-- TABLA: asset_metadata
-- ============================================================
CREATE TABLE asset_metadata (
  symbol             TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  coingecko_id       TEXT,
  is_stablecoin      BOOLEAN NOT NULL DEFAULT FALSE,
  decimals           INTEGER NOT NULL DEFAULT 8,
  binance_eur_pair   TEXT,
  binance_usdt_pair  TEXT,
  binance_btc_pair   TEXT,
  binance_eth_pair   TEXT,
  price_source       TEXT DEFAULT 'unknown',
  auto_detected      BOOLEAN DEFAULT FALSE,
  last_price_check   TIMESTAMPTZ,
  -- Pares quitados a mano en Ajustes ('eur', 'usdt', 'btc', 'eth'): el
  -- relleno automático de pares no los vuelve a añadir (#277).
  disabled_pairs     TEXT[] NOT NULL DEFAULT '{}',
  -- Id de CoinPaprika (#337): fuente de respaldo; se busca una sola vez por activo.
  coinpaprika_id     TEXT CHECK (char_length(coinpaprika_id) <= 100),
  -- Id de CoinGecko solo para el logo (#449), aparte de coingecko_id (precios):
  -- resuelto por símbolo («auto») o fijado a mano en Ajustes («manual»).
  icon_coingecko_id  TEXT,
  icon_id_source     TEXT,
  CONSTRAINT chk_asset_metadata_icon_id CHECK (
    (icon_coingecko_id IS NULL) = (icon_id_source IS NULL)
    AND (icon_coingecko_id IS NULL OR icon_coingecko_id ~ '^[a-z0-9][a-z0-9-]{0,99}$')
    AND (icon_id_source IS NULL OR icon_id_source IN ('auto', 'manual'))
  )
);

INSERT INTO asset_metadata (symbol, name, coingecko_id, is_stablecoin, binance_eur_pair, price_source) VALUES
  ('BTC',  'Bitcoin',      'bitcoin',          FALSE, 'BTCEUR',  'eur_direct'),
  ('ETH',  'Ethereum',     'ethereum',         FALSE, 'ETHEUR',  'eur_direct'),
  ('XRP',  'XRP',          'ripple',           FALSE, 'XRPEUR',  'eur_direct'),
  ('ADA',  'Cardano',      'cardano',          FALSE, 'ADAEUR',  'eur_direct'),
  ('DOT',  'Polkadot',     'polkadot',         FALSE, 'DOTEUR',  'eur_direct'),
  ('LINK', 'Chainlink',    'chainlink',        FALSE, 'LINKEUR', 'eur_direct'),
  ('XLM',  'Stellar',      'stellar',          FALSE, 'XLMEUR',  'eur_direct'),
  ('BNB',  'BNB',          'binancecoin',      FALSE, 'BNBEUR',  'eur_direct'),
  ('SOL',  'Solana',       'solana',           FALSE, 'SOLEUR',  'eur_direct');

INSERT INTO asset_metadata (symbol, name, coingecko_id, is_stablecoin, binance_usdt_pair, price_source) VALUES
  ('HBAR', 'Hedera',       'hedera-hashgraph', FALSE, 'HBARUSDT', 'usdt_proxy'),
  ('WIF',  'dogwifhat',    'dogwifcoin',       FALSE, 'WIFUSDT',  'usdt_proxy'),
  ('PYTH', 'Pyth Network', 'pyth-network',     FALSE, 'PYTHUSDT', 'usdt_proxy'),
  ('ONDO', 'Ondo Finance', 'ondo-finance',     FALSE, 'ONDOUSDT', 'usdt_proxy'),
  ('USDC', 'USD Coin',     'usd-coin',         TRUE,  'USDCUSDT', 'usdt_proxy'),
  -- LUNC = Terra Luna CLASSIC (no la nueva LUNA 2.0). Binance la relistó como
  -- LUNCUSDT (~ago 2022) y mantiene histórico diario para las fechas de este
  -- catálogo. Antes se sembraba como 'coingecko' con id 'terra-luna' (que es la
  -- nueva LUNA 2.0, precio ~1000x superior) → precio erróneo/sin dato.
  ('LUNC', 'Terra Classic', NULL,               FALSE, 'LUNCUSDT', 'usdt_proxy');

INSERT INTO asset_metadata (symbol, name, coingecko_id, is_stablecoin, price_source) VALUES
  ('EUR',  'Euro',   NULL,          TRUE,  'fiat'),
  ('USDT', 'Tether', NULL,          TRUE,  'fiat');

INSERT INTO asset_metadata (symbol, name, coingecko_id, is_stablecoin, binance_eth_pair, price_source) VALUES
  ('BETH', 'Binance ETH Staking', NULL, FALSE, 'BETHETH', 'eth_proxy');

-- ============================================================
-- TABLA: fiscal_declaraciones — Renta y Modelo 721 presentados (#311, migración 008)
-- y ejercicio revisado (#542, migración 021)
-- ============================================================
CREATE TABLE IF NOT EXISTS fiscal_declaraciones (
  ejercicio     INTEGER     NOT NULL CHECK (ejercicio BETWEEN 2009 AND 2100),
  tipo          TEXT        NOT NULL CONSTRAINT fiscal_declaraciones_tipo_check CHECK (tipo IN ('renta', 'modelo721', 'revision')),
  declarado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  cifras        JSONB       NOT NULL CHECK (jsonb_typeof(cifras) = 'object'),
  PRIMARY KEY (ejercicio, tipo)
);

-- ============================================================
-- VISTAS
-- ============================================================
-- v_portfolio_current (portfolio actual agregado desde fifo_lots) existió
-- aquí pero se confirmó sin ningún uso en todo el backend (grep en src/) —
-- eliminada. El cálculo de portfolio real vive en otro sitio (routes/fifo.ts).

CREATE OR REPLACE VIEW v_fiscal_year AS
SELECT
  -- Año fiscal en hora de Madrid (#295, migración 007).
  EXTRACT(YEAR FROM consumed_at AT TIME ZONE 'Europe/Madrid')::INTEGER AS fiscal_year,
  SUM(gain_loss_eur) AS total_gain_loss_eur,
  SUM(CASE WHEN gain_loss_eur > 0 THEN gain_loss_eur ELSE 0 END) AS total_gains_eur,
  SUM(CASE WHEN gain_loss_eur < 0 THEN gain_loss_eur ELSE 0 END) AS total_losses_eur,
  COUNT(*) AS num_operations
FROM fifo_lot_consumptions
WHERE fiscal_event_type IN ('GAIN', 'LOSS')
GROUP BY fiscal_year
ORDER BY fiscal_year;

-- ============================================================
-- TABLA: app_config
-- Configuración global de la aplicación (clave-valor)
-- ============================================================
CREATE TABLE app_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_config (key, value) VALUES
  ('fiscal_method',        'fifo'),
  ('modelo721_threshold',  '50000'),
  ('fiscal_country',       'ES');

-- ============================================================
-- TRIGGERS
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transactions_updated_at
  BEFORE UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- TRIGGER: impide borrar una wallet de sistema incluso por acceso directo
-- ============================================================
CREATE OR REPLACE FUNCTION prevent_system_wallet_delete() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.is_system THEN
    RAISE EXCEPTION 'No se puede borrar la wallet de sistema "%": es_system=TRUE', OLD.name;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_system_wallet_delete
  BEFORE DELETE ON wallets
  FOR EACH ROW
  EXECUTE FUNCTION prevent_system_wallet_delete();

-- ============================================================
-- TABLA: alertas (#519): de precio (un activo por encima o por debajo de un
-- precio, una vez o cada vez) y de cartera (cambio del valor en 24 h).
-- ============================================================
CREATE TABLE alertas (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tipo              TEXT NOT NULL CHECK (tipo IN ('precio', 'cartera')),
  activo            TEXT REFERENCES asset_metadata(symbol) ON DELETE CASCADE,
  sentido           TEXT CHECK (sentido IN ('por_encima', 'por_debajo')),
  precio            NUMERIC(38, 10) CHECK (precio IS NULL OR precio > 0),
  moneda            TEXT NOT NULL DEFAULT 'EUR' CHECK (moneda IN ('EUR', 'USD')),
  repeticion        TEXT NOT NULL DEFAULT 'una_vez' CHECK (repeticion IN ('una_vez', 'cada_vez')),
  umbral_pct        NUMERIC(10, 4) CHECK (umbral_pct IS NULL OR (umbral_pct > 0 AND umbral_pct <= 1000)),
  activa            BOOLEAN NOT NULL DEFAULT TRUE,
  armada            BOOLEAN NOT NULL DEFAULT TRUE,
  ultimo_disparo_at TIMESTAMPTZ,
  ultimo_valor      NUMERIC(38, 10),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT alertas_campos_tipo CHECK (
    (tipo = 'precio' AND activo IS NOT NULL AND sentido IS NOT NULL AND precio IS NOT NULL AND umbral_pct IS NULL)
    OR (tipo = 'cartera' AND activo IS NULL AND sentido IS NULL AND precio IS NULL AND umbral_pct IS NOT NULL)
  )
);
CREATE UNIQUE INDEX alertas_una_cartera ON alertas (tipo) WHERE tipo = 'cartera';
CREATE INDEX alertas_activo_idx ON alertas (activo) WHERE activo IS NOT NULL;

-- ============================================================
-- Versión de las transacciones (#738): un valor opaco que cambia en cada
-- escritura, para validar cachés de servidor. Ver migración 044 (orden de
-- bloqueos: el del motor FIFO antes de escribir en transactions).
-- ============================================================
CREATE TABLE versiones_datos (
  nombre  TEXT PRIMARY KEY,
  version TEXT NOT NULL DEFAULT gen_random_uuid()::text
);
INSERT INTO versiones_datos (nombre) VALUES ('transacciones');

CREATE FUNCTION marcar_version_transacciones() RETURNS trigger AS $$
BEGIN
  IF current_setting('cryptofolio.sin_version', true) = 'on' THEN RETURN NULL; END IF;
  UPDATE versiones_datos SET version = gen_random_uuid()::text WHERE nombre = 'transacciones';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_version_transacciones
  AFTER INSERT OR UPDATE OR DELETE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_transacciones();
CREATE TRIGGER trg_version_transacciones_truncate
  AFTER TRUNCATE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_transacciones();

-- Versión de los lotes FIFO (#739): cambia en cada sentencia sobre fifo_lots o
-- fifo_lot_consumptions, para validar la caché de eventos de posición del P&L.
-- Ver migración 045.
INSERT INTO versiones_datos (nombre) VALUES ('lotes');

CREATE FUNCTION marcar_version_lotes() RETURNS trigger AS $$
BEGIN
  UPDATE versiones_datos SET version = gen_random_uuid()::text WHERE nombre = 'lotes';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_version_lotes
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON fifo_lots
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_lotes();
CREATE TRIGGER trg_version_consumos
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON fifo_lot_consumptions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_lotes();
