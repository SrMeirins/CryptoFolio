# Operaciones soportadas — Binance CSV

Referencia completa de todos los tipos de operación que CryptoFolio reconoce e importa desde el historial CSV de Binance. Cada sección describe qué es la operación, cómo aparece en el CSV, cómo la procesamos internamente, cómo se refleja en el historial y el portfolio, y cuál es su tratamiento fiscal en España (IRPF 2024).

> Este documento cubre solo Binance. Para Bitvavo (modelo mucho más simple, 5 tipos de operación), ver [operaciones-soportadas-bitvavo.md](operaciones-soportadas-bitvavo.md).

---

## Índice

1. [BUY — Compra de criptomoneda](#1-buy--compra-de-criptomoneda)
2. [SELL — Venta de criptomoneda](#2-sell--venta-de-criptomoneda)
3. [FEE_EXCHANGE — Comisión de exchange](#3-fee_exchange--comisión-de-exchange)
4. [STAKING_REWARD — Recompensa de staking](#4-staking_reward--recompensa-de-staking)
5. [LENDING_INTEREST / LENDING_INTEREST_LOCKED — Interés de préstamo/depósito](#5-lending_interest--lending_interest_locked--interés-de-préstamodepósito)
6. [AIRDROP — Distribución gratuita de tokens](#6-airdrop--distribución-gratuita-de-tokens)
7. [CASHBACK — Devolución de comisión o bono](#7-cashback--devolución-de-comisión-o-bono)
8. [STAKING_LOCK / STAKING_UNLOCK — Bloqueo y desbloqueo de staking](#8-staking_lock--staking_unlock--bloqueo-y-desbloqueo-de-staking)
9. [LAUNCHPOOL_LOCK / LAUNCHPOOL_UNLOCK — Bloqueo y desbloqueo de Launchpool](#9-launchpool_lock--launchpool_unlock--bloqueo-y-desbloqueo-de-launchpool)
10. [TRANSFER_INTERNAL — Transferencia interna entre wallets](#10-transfer_internal--transferencia-interna-entre-wallets)
11. [DEPOSIT_FIAT — Ingreso de dinero fiat](#11-deposit_fiat--ingreso-de-dinero-fiat)
12. [WITHDRAW_FIAT — Retiro de dinero fiat](#12-withdraw_fiat--retiro-de-dinero-fiat)
13. [DEPOSIT_CRYPTO — Depósito de criptomoneda desde wallet externa](#13-deposit_crypto--depósito-de-criptomoneda-desde-wallet-externa)
14. [WITHDRAW — Retiro de criptomoneda a wallet externa](#14-withdraw--retiro-de-criptomoneda-a-wallet-externa)
15. [IGNORED — Operaciones reconocidas sin impacto fiscal](#15-ignored--operaciones-reconocidas-sin-impacto-fiscal)

---

## 1. BUY — Compra de criptomoneda

### Qué es

Una compra es cualquier operación en la que adquieres criptomoneda a cambio de euros (fiat) u otra criptomoneda. También cubre conversiones (swaps) entre dos criptos distintas.

### Etiquetas CSV de Binance que generan un BUY

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Transaction Buy` | Spot / Cross Margin / Isolated Margin / Strategy | Compra en el mercado spot. Aparece junto a `Transaction Spend` (la salida de dinero) y opcionalmente `Transaction Fee` (la comisión). |
| `Transaction Spend` | Spot / Cross Margin / Isolated Margin / Strategy | Fila de coste de la compra anterior. Se agrupa automáticamente con `Transaction Buy`. |
| `Transaction Fee` | Spot / Cross Margin / Isolated Margin / Strategy | Fila de comisión de la compra o venta. Se agrupa automáticamente con su operación. |
| `Binance Convert` | Spot / Funding | Swap entre dos activos (EUR↔cripto o cripto↔cripto). Genera una fila de entrada y otra de salida. |
| `Small Assets Exchange BNB` | Spot | Conversión de "dust" (saldos residuales ínfimos) a BNB. |
| `Buy Crypto With Fiat` | Spot | Compra directa con euro bancario. |
| `Buy Crypto With Card` | Spot | Compra con tarjeta de débito/crédito. |
| `Convert Fiat to Crypto OCBS` | Spot | Compra via sistema OCBS de Binance (equivalente a `Buy Crypto With Fiat`). |
| `Transaction Related` | Spot | Patrón antiguo pre-OCBS: el euro entra como depósito al mismo segundo y la compra se registra bajo esta etiqueta. |
| `ETH 2.0 Staking` | Funding | Conversión ETH → BETH al hacer staking en Ethereum 2.0 (ratio 1:1). |
| `ETH 2.0 Staking Withdrawals` | Funding | Conversión BETH → ETH al retirar el stake de Ethereum 2.0 (ratio 1:1). |

### Ejemplo de CSV

**Compra normal EUR → BTC:**

```csv
84158159,24-01-15 10:30:00,Spot,Transaction Buy,BTC,0.00250000,
84158159,24-01-15 10:30:00,Spot,Transaction Spend,EUR,-250.00000000,
84158159,24-01-15 10:30:00,Spot,Transaction Fee,BNB,-0.00015000,
```

**Compra ejecutada por un grid bot en Strategy (USDT → AMP):**

```csv
84158159,24-03-15 12:36:00,Strategy,Transaction Buy,AMP,598,
84158159,24-03-15 12:36:00,Strategy,Transaction Spend,USDT,-5.979402,
84158159,24-03-15 12:36:00,Strategy,Transaction Fee,AMP,-0.598,
```

**Swap cripto → cripto (Binance Convert USDT → SOL):**

```csv
84158159,24-03-20 14:00:00,Spot,Binance Convert,SOL,2.50000000,
84158159,24-03-20 14:00:00,Spot,Binance Convert,USDT,-250.00000000,
```

**ETH 2.0 Staking (ETH → BETH):**

```csv
84158159,21-09-22 21:18:36,Spot,ETH 2.0 Staking,ETH,-0.05000000,
84158159,21-09-22 21:18:36,Spot,ETH 2.0 Staking,BETH,0.05000000,
```

### Cómo lo procesamos

El parser agrupa todas las filas con el mismo timestamp y tipo de operación en un único "grupo". Dentro del grupo identifica:

- La fila positiva → el activo que se recibe (`asset`, `amount`)
- La fila negativa → el coste (`cost_asset`, `cost_amount`)
- La fila de fee (si la hay) → `fee_asset`, `fee_amount`

Para ETH 2.0 Staking, el parser detecta las dos filas (ETH negativo, BETH positivo) y construye un BUY de BETH pagado con ETH.

### En el historial

Aparece como **"Compra"** con el activo recibido en verde. La columna de valor muestra:

- Si se pagó con EUR: el coste en euros directamente.
- Si se pagó con otra cripto: el importe en la cripto pagada (ej. `0,0500 ETH`). No se muestra un valor EUR inventado.
- La línea secundaria `@ X EUR` muestra el precio por unidad al que se compró.

### En FIFO

- Se **abre un lote nuevo** para el activo recibido, con `cost_basis_eur` = lo que se pagó en EUR (o su equivalente si se pagó en cripto, valorado al precio de mercado del momento).
- Si se pagó con otra cripto, se **consumen los lotes FIFO** de esa cripto (disposición patrimonial: puede generar ganancia o pérdida).
- Lo entregado se transmite a su valor de mercado, **sin** sumarle la comisión.
- Si la fee es en el propio activo comprado (en especie), llega menos cantidad por el mismo pago: el coste del lote es lo entregado y la parte de la comisión se guarda aparte para mostrarla como gasto de adquisición.
- Si la fee es en un activo distinto al comprado (ej. BNB), su valor EUR se suma al cost basis del lote abierto y además se consumen los lotes de BNB correspondientes.
- Si la orden pagó comisión en dos monedas (unos fills en el activo y otros en BNB), la segunda queda como comisión enlazada a la compra y también se suma a su coste. Ver el [Apéndice B](#apéndice-b-comisiones-según-el-canal-de-la-permuta).

### Fiscalmente (España — IRPF)

Una compra EUR → cripto **no es un hecho imponible** en sí. Se registra el coste de adquisición del lote para calcular la ganancia o pérdida cuando se venda (art. 14 y 35 LIRPF).

Un swap cripto → cripto **sí es un hecho imponible** (permuta de bienes). La diferencia entre el valor de mercado de la cripto entregada y su coste de adquisición FIFO es una **ganancia o pérdida patrimonial** (art. 33.1 LIRPF), que va a la base del ahorro (Disposición Adicional 37ª, LIRPF).

---

## 2. SELL — Venta de criptomoneda

### Qué es

Una venta es cualquier operación en la que entregas criptomoneda a cambio de euros u otra criptomoneda. Para el caso cripto→cripto, ambas operaciones (la BUY del activo recibido y la SELL del activo entregado) quedan enlazadas en el mismo grupo.

### Etiquetas CSV de Binance que generan un SELL

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Transaction Sold` | Spot / Cross Margin / Isolated Margin / Strategy | Venta en el mercado spot. Fila negativa que representa la salida de cripto. |
| `Transaction Revenue` | Spot / Cross Margin / Isolated Margin / Strategy | Fila de ingreso de la venta (el EUR recibido). Se agrupa con `Transaction Sold`. |
| `Cross Margin Liquidation - Small Assets Takeover` | Cross Margin | Venta forzosa de colateral durante una liquidación. Transmisión patrimonial imponible. |

### Ejemplo de CSV

**Venta BTC → EUR:**

```csv
84158159,24-06-01 16:45:00,Spot,Transaction Sold,BTC,-0.00250000,
84158159,24-06-01 16:45:00,Spot,Transaction Revenue,EUR,287.50000000,
84158159,24-06-01 16:45:00,Spot,Transaction Fee,BNB,-0.00012000,
```

### Cómo lo procesamos

El parser agrupa las filas del mismo timestamp. Identifica:

- La fila negativa de cripto → el activo vendido
- La fila positiva de EUR → el ingreso recibido
- Las filas de fee del mismo instante exacto y la misma cuenta → comisión de la venta (`fee_asset`, `fee_amount`). Si en ese instante hay también una compra, la comisión no se puede atribuir sin ambigüedad y se queda con la compra.
- Si la orden pagó comisión en dos monedas, la del par va en la venta y la otra (normalmente BNB) como comisión enlazada a la venta.

### En el historial

Aparece como **"Venta"** con el activo vendido en rojo. La columna de valor muestra los euros recibidos y el precio por unidad.

### En FIFO

Se **consumen lotes FIFO** del activo vendido en orden cronológico (primero el más antiguo). Para cada lote consumido se calcula:

- `ganancia = valor_venta_eur - comisiones - cost_basis_eur`

Las comisiones de la venta, en cualquier activo (del par, BNB en la propia fila o enlazada), son gasto de transmisión: se restan de lo obtenido. El BNB entregado como comisión es además su propia transmisión, con su ganancia o pérdida. En el detalle del Historial, en Fiscal y en las exportaciones esa fila se rotula «Pago de comisión», tanto en una venta como en una compra.

Si las comisiones valen más que lo obtenido (una venta de polvo o una conversión mínima), lo obtenido neto se registra como 0 y el exceso de comisión cuenta como gasto de esa misma venta: aumenta su pérdida. En Fiscal y en las exportaciones la venta muestra su valor de transmisión bruto y todas sus comisiones como gastos, y el resultado cuadra. Si lo recibido es cripto, su lote entra con coste 0. Se avisa de cada operación afectada con su activo, su fecha y el exceso: en el resumen de la importación, en el resumen y la vista previa de «Nueva operación», en su pantalla final al guardarla y en el recálculo de Ajustes, Datos, Mantenimiento o de Importar, Más opciones. Un exceso menor de medio céntimo se acota igual, pero no se avisa (#704).

La ganancia neta acumulada está visible en el panel de FIFO del portfolio.

### Fiscalmente (España — IRPF)

Cada venta es una **transmisión patrimonial** (art. 33 LIRPF). La ganancia o pérdida se integra en la **base imponible del ahorro**:

- 19% hasta 6.000 €
- 21% de 6.000 € a 50.000 €
- 23% de 50.000 € a 200.000 €
- 27% a partir de 200.000 €

Las pérdidas pueden compensarse con ganancias del mismo año o de los 4 años siguientes (art. 49 LIRPF).

---

## 3. FEE_EXCHANGE — Comisión de exchange

### Qué es

Comisiones que el exchange cobra en un activo que ya posees (normalmente BNB, que Binance descuenta si activas "pagar fees con BNB"). Al pagar una fee con un activo que tienes en cartera, estás haciendo una disposición parcial de ese activo → hecho imponible.

### Etiquetas CSV de Binance que generan un FEE_EXCHANGE

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Transaction Fee` | Spot / Cross Margin / Isolated Margin | Fee de cada fill de una compra o venta, con la misma hora exacta que el fill: se integra en el BUY/SELL. Solo queda como FEE_EXCHANGE la de una segunda moneda (enlazada a su orden) o la que no tiene compraventa en ese instante. |
| `BNB Fee Deduction` | Spot / Isolated Margin | Deducción de fee en BNB como operación independiente. |
| `Margin Fee` | Cross Margin | Interés de margen periódico pagado en cripto. |
| `Isolated Margin Repayment` | Isolated Margin | Devolución de préstamo en margin que consume lotes. |
| `Isolated Margin Liquidation - Fee` | Isolated Margin | Fee cobrada en una liquidación de margin. |
| `Margin Repayment` | Cross Margin | Devolución de préstamo cross margin. |
| `Cross Margin Liquidation - Repayment` | Cross Margin | Repago de deuda tras liquidación. |

### Ejemplo de CSV

```csv
84158159,24-01-15 10:30:00,Spot,Transaction Fee,BNB,-0.00015000,
```

### Cómo lo procesamos

Se consumen los lotes FIFO del activo de la fee (ej. BNB). El valor de esos lotes consumidos se compara con su coste de adquisición para calcular ganancia/pérdida.

Las devoluciones de margen (`Margin Repayment`, `Isolated Margin Repayment` y `Cross Margin Liquidation - Repayment`) se registran como `MARGIN_REPAY`. El principal del préstamo se devuelve sin efecto fiscal. Si se devuelve más de lo prestado, el exceso son intereses pagados en cripto y se tratan igual que un `Margin Fee`: se valoran a precio de mercado en el momento del pago y su ganancia o pérdida es la diferencia con el coste de los lotes consumidos. En Fiscal, el detalle de la operación avisa cuando se valoraron con el precio del día. Si la devolución lleva comisión (solo se puede guardar desde la API), se trata igual: pagarla con cripto, en el mismo activo o en otro, es una transmisión a precio de mercado; en euros no consume lotes. En otro activo, el detalle, Fiscal y el PDF la muestran como «Pago de comisión». En el mismo activo que lo devuelto, sus consumos no se distinguen de los de los intereses (los dos se transmiten a valor de mercado) y se muestran juntos como intereses de margen, también si no hay intereses.

### En el historial

Aparece como **"Fee exchange"** con el activo de la fee en rojo y el importe pagado.

### En FIFO

Se consumen lotes del activo de la fee. Se registra ganancia o pérdida patrimonial por el tramo consumido.

### Fiscalmente (España — IRPF)

Pagar una fee con BNB (u otro cripto) es una **permuta** → ganancia o pérdida patrimonial (art. 33 LIRPF, base del ahorro). La DGT lo ha confirmado en diversas consultas vinculantes (V0999-18, V1604-18).

---

## 4. STAKING_REWARD — Recompensa de staking

### Qué es

Tokens recibidos como recompensa por participar en el mecanismo de consenso Proof of Stake de una red blockchain, o por dejar activos bloqueados en Binance Earn (staking delegado). Son ingresos periódicos, normalmente diarios o semanales.

### Etiquetas CSV de Binance que generan un STAKING_REWARD

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Staking Rewards` | Spot | Recompensa de staking PoS en Binance Earn. |
| `ETH 2.0 Staking Rewards` | Spot | Recompensa periódica de validar bloques en Ethereum 2.0, recibida en BETH. |
| `Launchpool Interest` | Funding | Rendimiento generado por participar en un Launchpool. |
| `BNB Vault Rewards` | Funding | Rendimiento del BNB Vault de Binance. |

### Ejemplo de CSV

```csv
84158159,24-02-10 00:00:00,Spot,Staking Rewards,ADA,2.15000000,
84158159,23-09-23 10:00:00,Spot,ETH 2.0 Staking Rewards,BETH,0.00000580,
```

### Cómo lo procesamos

El parser busca el precio histórico del activo en CoinGecko (o en caché de Binance) para la fecha y hora exacta de la fila. Almacena `price_per_unit` en EUR y calcula el valor total en euros al momento de recepción.

### En el historial

Aparece como **"Staking"** con el importe recibido y el valor en euros al momento de recibir. La línea secundaria muestra `@ X EUR` (el precio por unidad ese día).

### En FIFO

Se abre un lote nuevo con `cost_basis_eur` = valor de mercado en el momento de recepción. Este coste servirá de base para calcular la ganancia o pérdida cuando se venda en el futuro.

Si la recompensa llegó sin precio, el recálculo guarda en la operación el precio de mercado con el que abre el lote, así que el rendimiento declarado y el coste del lote salen del mismo precio. Nunca pisa un precio ya registrado, tampoco un 0: un precio 0 es real (un airdrop sin valor) y solo el precio vacío cuenta como «sin precio». Un rendimiento cobrado en EUR guarda 1 €/ud. Esto vale para todas las rentas en especie: staking, intereses de lending, minería, cashback y airdrops.

Si tampoco hay precio de mercado, el rendimiento no se suma a 0 € en silencio: Fiscal y el PDF lo listan en el aviso de operaciones sin precio, la tabla de rendimientos lo marca «Sin precio» y su precio se indica en Importación, en «Precios pendientes: rendimientos sin precio». Ese panel no bloquea la importación y acepta 0; al guardar se recalcula el FIFO. Al editar la fecha o el activo de un rendimiento, el formulario avisa de que el precio guardado era de los anteriores y ofrece el de mercado del nuevo día, sin cambiarlo solo.

### Fiscalmente (España — IRPF)

Las recompensas de staking se consideran **rendimientos del capital mobiliario** obtenidos por la cesión a terceros de capitales propios (art. 25.2 LIRPF, consulta vinculante DGT V1766-22), integrándose en la **base del ahorro**. Se valoran al precio de mercado en el momento de recepción. Entran en la cuota estimada y en la compensación de pérdidas (hasta el 25 %, art. 49 LIRPF).

> **Nota:** El tratamiento del staking de validador propio (ETH 2.0) está en debate doctrinal. Puede considerarse actividad económica o ganancia patrimonial según el volumen y la frecuencia. Consulta con tu asesor fiscal.

---

## 5. LENDING_INTEREST / LENDING_INTEREST_LOCKED — Interés de préstamo/depósito

### Qué es

Intereses recibidos por prestar liquidez a Binance a través de los productos Simple Earn (antes Savings). En Simple Earn Flexible el capital es rescatable en cualquier momento; en Simple Earn Locked el capital queda bloqueado un plazo fijo a cambio de un interés mayor.

### Etiquetas CSV de Binance que generan un LENDING_INTEREST

| Etiqueta CSV | Cuenta | Tipo interno | Descripción |
| --- | --- | --- | --- |
| `Simple Earn Flexible Interest` | Spot | `LENDING_INTEREST` | Interés diario de Simple Earn Flexible. |
| `Savings Interest` | Funding | `LENDING_INTEREST` | Variante antigua de Simple Earn Flexible. |
| `POS savings interest` | Funding | `LENDING_INTEREST` | Variante POS de savings. |
| `Simple Earn Locked Rewards` | Spot | `LENDING_INTEREST_LOCKED` | Interés de Simple Earn Locked al vencimiento del plazo. |

### Ejemplo de CSV

```csv
84158159,24-03-01 00:00:00,Spot,Simple Earn Flexible Interest,USDT,0.12500000,
84158159,24-03-31 00:00:00,Spot,Simple Earn Locked Rewards,BNB,0.05000000,
```

### Cómo lo procesamos

Igual que `STAKING_REWARD`: se busca el precio histórico en EUR y se abre un lote al coste de mercado en el momento de recepción.

### En el historial

Aparece como **"Interés"** con el activo recibido y el valor en euros en el momento de recepción.

### En FIFO

Se abre un lote nuevo con `cost_basis_eur` = valor de mercado en el momento de recepción.

### Fiscalmente (España — IRPF)

Los intereses de depósito/préstamo de criptomonedas se clasifican como **rendimientos del capital mobiliario** (art. 25.2 LIRPF — intereses y rendimientos de capitales prestados a terceros). Base del ahorro. Mismo tipo impositivo que los intereses bancarios.

---

## 6. AIRDROP — Distribución gratuita de tokens

### Qué es

Tokens recibidos gratis, sin entregar nada a cambio. Puede ser un airdrop de un proyecto nuevo para promocionarse, una distribución por participar en actividades de Binance (Launchpool), una recuperación de activos antiguos (Asset Recovery) o la distribución del nuevo token en un swap de rebranding.

### Etiquetas CSV de Binance que generan un AIRDROP

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Airdrop Assets` | Funding | Airdrop genérico de un proyecto. |
| `Distribution` | Spot | Distribución de tokens por Binance. |
| `Asset Recovery` | Funding | Recuperación de tokens de un proyecto antiguo/migrado. |
| `Launchpool Airdrop - User Claim Distribution` | Spot | Tokens de Launchpool que el usuario reclama manualmente. |
| `Launchpool Airdrop - System Distribution` | Spot | Tokens de Launchpool distribuidos automáticamente por Binance. |
| `Token Swap - Distribution` | Funding | Tokens nuevos recibidos en un swap/rebrand de Binance (ej. LUNA → LUNC). |

### Ejemplo de CSV

```csv
84158159,24-08-29 11:53:20,Spot,Token Swap - Distribution,SLF,45,
84158159,23-06-15 00:00:00,Funding,Launchpool Airdrop - User Claim Distribution,ARKM,120.50000000,
84158159,23-04-01 00:00:00,Funding,Airdrop Assets,ARB,15.00000000,
```

### Cómo lo procesamos

Se busca el precio histórico del activo en CoinGecko para la fecha exacta. Se almacena como `price_per_unit` en EUR y se calcula el valor total recibido en euros.

### En el historial

Aparece como **"Airdrop"** con el token recibido en verde y el valor en euros del momento de recepción.

### En FIFO

Se abre un lote nuevo con `cost_basis_eur` = valor de mercado en el momento de recepción. Este valor se considera el coste de adquisición a efectos fiscales.

### Fiscalmente (España — IRPF)

Los airdrops recibidos sin contraprestación son una **ganancia patrimonial no derivada de transmisión** (art. 33.1 LIRPF), que se integra en la **base general** (arts. 45 y 46 LIRPF; consulta vinculante DGT V1948-21). El valor se fija al precio de mercado en el momento de recepción. La aplicación los muestra aparte, como información, porque su cuota depende del resto de ingresos: no entran en la cuota estimada del ahorro ni se compensan con sus pérdidas.

> **Nota:** Existe debate sobre si los airdrops de Launchpool (obtenidos bloqueando capital, no por azar) podrían clasificarse como rendimientos del capital mobiliario. La posición conservadora (y la más habitual en la práctica) es tratarlos como ganancia patrimonial.
>
> **Minería:** las recompensas de minería (`MINING_REWARD`) siguen el mismo criterio que los airdrops: ganancia patrimonial no derivada de transmisión en la base general, al valor de mercado en la recepción. Si la minería fuese una actividad económica organizada, consúltalo con un asesor fiscal.

---

## 7. CASHBACK — Devolución de comisión o bono

### Qué es

Tokens o importes recibidos como devolución por comisiones pagadas, bonos de referido, recompensas de programas de fidelización de Binance, o cualquier ingreso asimilable a un bono sin transmisión patrimonial.

### Etiquetas CSV de Binance que generan un CASHBACK

| Etiqueta CSV | Cuenta | Descripción |
| --- | --- | --- |
| `Commission History` | Funding | Comisión de referido recibida en el activo que ha operado tu referido. |
| `Commission Rebate` | Funding | Rebate de comisión. |
| `Referral Kickback` | Funding | Bonus de referido recibido en BNB u otro activo. |
| `Cashback Voucher` | Funding | Voucher de cashback por campañas de Binance. |
| `Cash Voucher Distribution` | Funding | Distribución de vouchers en efectivo cripto. |
| `Mission Reward Distribution` | Funding | Premio por completar misiones en Binance. |
| `Crypto Box` | Funding | Token recibido en un "Crypto Box" (sobre sorpresa de Binance). |
| `Strategy Trading Fee Rebate` | Spot | Devolución de fee del grid trading / strategy trading en BNB u otros activos. |

### Ejemplo de CSV

```csv
84158159,24-05-20 09:00:00,Funding,Commission History,DOGE,5.25000000,
84158159,24-04-10 12:00:00,Funding,Cashback Voucher,BNB,0.01500000,
```

### Cómo lo procesamos

Se busca el precio histórico en EUR para la fecha. Para `Strategy Trading Fee Rebate` el parser diferencia: la fila negativa de BNB se procesa como `FEE_EXCHANGE`; las filas positivas del activo rebateado como `CASHBACK`.

### En el historial

Aparece como **"Cashback"** con el activo recibido y su valor en euros al momento de recepción.

### En FIFO

Se abre un lote nuevo al precio de mercado del momento de recepción.

### Fiscalmente (España — IRPF)

Los cashbacks y bonos recibidos de un exchange se tratan como **ganancias patrimoniales no derivadas de transmisión** (art. 33.1 LIRPF), valoradas al precio de mercado en el momento de recepción, que se integran en la **base general** (arts. 45 y 46 LIRPF). No hay consulta vinculante específica: es un criterio prudente de la aplicación, por analogía con los airdrops. Si se trata de una devolución de comisión, podría tratarse como menor coste de la operación; conviene consultarlo con un asesor. Igual que los airdrops, se muestran aparte y no entran en la cuota estimada del ahorro.

---

## 8. STAKING_LOCK / STAKING_UNLOCK — Bloqueo y desbloqueo de staking

### Qué es

Cuando haces staking en Binance Earn, el sistema bloquea tus activos en una cuenta interna separada (el capital no sale de tu propiedad, pero queda inmovilizado). `STAKING_LOCK` registra ese bloqueo y `STAKING_UNLOCK` la recuperación al finalizar el periodo.

Estos dos tipos van **siempre enlazados**: cada UNLOCK tiene un puntero (`linked_tx_id`) al LOCK que lo originó, asignado automáticamente por orden cronológico (FIFO) durante el import.

### Etiquetas CSV de Binance

| Etiqueta CSV | Cuenta | Tipo interno |
| --- | --- | --- |
| `Staking Purchase` | Spot / Funding | `STAKING_LOCK` |
| `Staking Redemption` | Spot / Funding | `STAKING_UNLOCK` |

### Ejemplo de CSV

```csv
84158159,24-01-01 10:00:00,Funding,Staking Purchase,DOT,50.00000000,
84158159,24-04-01 10:00:00,Funding,Staking Redemption,DOT,50.00000000,
```

### Cómo lo procesamos

Al importar un `STAKING_UNLOCK`, el importer busca en la base de datos el `STAKING_LOCK` más antiguo no enlazado del mismo activo y wallet, y almacena su `id` en `linked_tx_id`. Esto permite trazar qué capital se liberó en cada redención.

### En el historial

- `STAKING_LOCK` aparece como **"Staking lock"** (badge ámbar).
- `STAKING_UNLOCK` aparece como **"Staking unlock"** (badge verde).
- En el panel expandido de cada operación se muestra el link a su contraparte (fecha y cantidad del LOCK vinculado al UNLOCK, y viceversa).

### En el portfolio (AssetTable)

Los activos con capital bloqueado aparecen bajo la fila del asset con un sub-badge **"X bloqueado en staking"** en color ámbar. El saldo bloqueado se calcula como `SUM(LOCK) - SUM(UNLOCK)` en tiempo real.

### En FIFO

**No-op**: los lotes permanecen exactamente donde están. El staking lock/unlock es un movimiento contable interno de Binance, no una transmisión patrimonial. El lote abierto en su día sigue siendo el mismo, con el mismo `cost_basis_eur`.

### Fiscalmente (España — IRPF)

El bloqueo para staking **no es un hecho imponible**. No hay transmisión patrimonial: sigues siendo propietario del activo. Solo cuando se reciben las recompensas (→ STAKING_REWARD) se genera renta. El capital en sí tributa cuando finalmente se vende.

---

## 9. LAUNCHPOOL_LOCK / LAUNCHPOOL_UNLOCK — Bloqueo y desbloqueo de Launchpool

### Qué es

En los Launchpools de Binance puedes bloquear un activo (BNB, FDUSD, USDT, u otros) durante un periodo limitado para recibir tokens de un nuevo proyecto como recompensa. Al entrar, tus activos quedan bloqueados (LAUNCHPOOL_LOCK); al salir o al finalizar el evento, se liberan (LAUNCHPOOL_UNLOCK). Las recompensas en tokens del nuevo proyecto se reciben via AIRDROP.

El activo bloqueado puede ser **cualquier token** que Binance permita en cada Launchpool, no solo BNB.

### Etiquetas CSV de Binance

| Etiqueta CSV | Cuenta | Tipo interno |
| --- | --- | --- |
| `Launchpool Subscription` | Spot / Funding | `LAUNCHPOOL_LOCK` |
| `Launchpool Redemption` | Spot / Funding | `LAUNCHPOOL_UNLOCK` |

### Ejemplo de CSV

```csv
84158159,24-06-01 09:00:00,Spot,Launchpool Subscription,BNB,2.00000000,
84158159,24-06-15 09:00:00,Spot,Launchpool Redemption,BNB,2.00000000,
84158159,24-06-02 00:00:00,Spot,Launchpool Airdrop - System Distribution,LISTA,350.00000000,
```

### Cómo lo procesamos

Igual que el staking: el UNLOCK se enlaza al LOCK correspondiente via `linked_tx_id` (FIFO por antigüedad).

### En el historial

- `LAUNCHPOOL_LOCK` aparece como **"Launchpool lock"** (badge violeta).
- `LAUNCHPOOL_UNLOCK` aparece como **"Launchpool unlock"** (badge verde).

### En el portfolio (AssetTable)

Los activos con capital bloqueado en Launchpool aparecen con un sub-badge **"X bloqueado en launchpool"** en color violeta, diferenciado visualmente del staking (ámbar).

### En FIFO

**No-op**: igual que el staking, los lotes permanecen en su wallet original. No hay transmisión.

### Fiscalmente (España — IRPF)

El bloqueo del capital en Launchpool **no es un hecho imponible**. Las recompensas recibidas en el nuevo token (AIRDROP) sí tributan como ganancia patrimonial al precio de mercado en el momento de recepción.

---

## 10. TRANSFER_INTERNAL — Transferencia interna entre wallets

### Qué es

Movimiento de activos entre dos sub-cuentas dentro del mismo exchange (ej. de Spot a Funding, de Spot a Margin, de Spot a Strategy). El activo no sale de tu propiedad, solo cambia de "cajón" dentro de Binance.

### Etiquetas CSV de Binance

| Etiqueta CSV | Cuenta origen | Wallet destino |
| --- | --- | --- |
| `Transfer Between Main and Funding Wallet` | Spot | → Binance Funding |
| `Transfer Between Main and Funding Wallet` | Funding | → Binance Spot |
| `Transfer Between Main Account/Futures and Margin Account` | Spot | → Binance Cross Margin |
| `Transfer Between Main Account/Futures and Margin Account` | Cross Margin | → Binance Spot |
| `Transfer Between Spot and Strategy Account` | Spot | → Binance Strategy |
| `Transfer Between Spot and Strategy Account` | Strategy | → Binance Spot |

### Ejemplo de CSV

```csv
84158159,24-02-01 11:00:00,Spot,Transfer Between Main and Funding Wallet,ETH,-1.50000000,
84158159,24-02-01 11:00:00,Funding,Transfer Between Main and Funding Wallet,ETH,1.50000000,
```

### Cómo lo procesamos

El parser genera **una transacción `TRANSFER_INTERNAL` por cada activo saliente**. La fila negativa marca el origen (wallet que envía) y la positiva el destino; la fila del destino se ignora para no duplicar.

Cuando Binance emite varios activos en la misma transferencia al mismo segundo (ej: al cerrar un grid bot se transfieren simultáneamente el USDT de capital y el token residual no vendido), el parser crea una transacción separada por cada activo.

### En el historial

Aparece como **"Transferencia"** indicando el wallet de origen y el de destino.

### En FIFO

Se mueven los lotes del wallet de origen al wallet de destino, manteniendo íntegramente su `cost_basis_eur` original. No se crea ganancia ni pérdida.

Las transferencias entre sub-cuentas de Binance no cobran comisión. Si se añade una al editar la operación, se trata como en una retirada (sección 14): `amount` es la cantidad neta, la que llega al destino, y la comisión sale aparte de la wallet de origen. En el mismo activo es una transmisión con ganancia o pérdida, salvo que el criterio de Ajustes la sume al coste de lo que llega; en otro activo, siempre es una transmisión de ese activo.

### Fiscalmente (España — IRPF)

Una transferencia interna entre sub-cuentas del mismo exchange **no es un hecho imponible**. El propietario no cambia. La comisión de red, si la hay, sí lo es (ver «En FIFO»).

---

## 11. DEPOSIT_FIAT — Ingreso de dinero fiat

### Qué es

Ingreso de euros (u otra moneda fiat) en tu cuenta de Binance desde una cuenta bancaria. No es una operación de cripto en sí, pero queda registrado en el historial para mantener el tracking completo de flujos.

### Etiquetas CSV de Binance

| Etiqueta CSV | Cuenta |
|--------------|--------|
| `Deposit`    | Spot   |

### Ejemplo de CSV

```csv
84158159,24-01-10 09:00:00,Spot,Deposit,EUR,1000.00000000,
```

### Cómo lo procesamos

Se registra como `DEPOSIT_FIAT`. No se abre ningún lote FIFO (el EUR no es un activo con coste de adquisición rastreable en nuestra lógica).

### En el historial

Aparece como **"Depósito fiat"** con el importe en euros.

### En FIFO

No genera lotes ni consumos. Es un apunte contable.

### Fiscalmente (España — IRPF)

No es un hecho imponible.

---

## 12. WITHDRAW_FIAT — Retiro de dinero fiat

### Qué es

Retiro de euros de tu cuenta Binance a una cuenta bancaria.

### Etiquetas CSV de Binance

| Etiqueta CSV    | Cuenta |
|-----------------|--------|
| `Fiat Withdraw` | Spot   |

### Ejemplo de CSV

```csv
84158159,24-06-30 15:00:00,Spot,Fiat Withdraw,EUR,-500.00000000,
```

### Cómo lo procesamos

Se registra como `WITHDRAW_FIAT`. No hay lote que mover.

### En el historial

Aparece como **"Retiro fiat"** con el importe retirado.

### En FIFO

No genera lotes ni consumos.

### Fiscalmente (España — IRPF)

No es un hecho imponible. El retiro de fiat es la consecuencia de una venta ya registrada; la venta ya tributó en su momento.

---

## 13. DEPOSIT_CRYPTO — Depósito de criptomoneda desde wallet externa

### Qué es

Recepción de cripto en Binance enviada desde una wallet propia externa (ej. MetaMask, Ledger, otro exchange). El activo llega "nuevo" a Binance y hay que abrir un lote con su coste de adquisición original.

### Cómo lo procesamos

Se abre un lote al precio de mercado en la fecha del depósito como valor de referencia. **Importante:** si el activo tenía un coste de adquisición distinto en la wallet de origen, deberías ajustarlo manualmente, ya que el CSV de Binance no incluye ese dato.

Al importarlo queda marcado como depósito externo (#721). Mientras no tenga coste de adquisición, se lista en el aviso de la campana y en Importación, y bloquea la siguiente importación hasta revisarlo. La marca no depende de la nota: editarla o borrarla no lo saca de la revisión, y escribir la frase de la nota en una operación manual no la convierte en depósito pendiente. Los depósitos cripto dados de alta a mano no llevan la marca. Si lo reclasificas a otro tipo, deja de estar pendiente.

### En el historial

Aparece como **"Depósito crypto"**.

### En FIFO

Se abre un lote al precio de mercado del momento del depósito (CoinGecko histórico).

Excepción, el traspaso con sus dos lados registrados (#681): si el depósito es la llegada de una retirada o transferencia interna con destino en esa misma wallet, la salida ya movió los lotes con su coste y su fecha, y el depósito no abre otro. Tampoco cuenta como capital aportado en el P&L (salvo las unidades por las que abra lote por déficit) ni como entrada en el resumen del Historial, y su detalle indica de qué wallet llega. El detalle de la salida muestra la comisión implícita y lo que llegó. El motor los empareja en cada recálculo, uno a uno, y por este orden:

1. Mismo hash de transacción en los dos lados, con el depósito igual o menor que la salida. Si los dos tienen hash y es distinto, nunca se emparejan. Lo que no llega (la salida menos el depósito, sin límite) se trata como comisión de red implícita, además de la comisión ya registrada, que va aparte de la cantidad.
2. Misma cantidad (la que llega, con tolerancia relativa de 1e-6) y llegada entre 1 h antes y 24 h después de la salida.
3. Salida sin comisión registrada y depósito algo menor (hasta un 1 % menos), en la misma ventana, solo si es el único candidato por los dos lados. Es el caso de una retirada de Binance importada sin su historial de retiradas: el CSV da la cantidad bruta y el depósito, la neta. La diferencia se trata como comisión de red de la salida, con su efecto fiscal (o sumada al coste, según el criterio de Ajustes).

Dentro de cada paso se asignan primero los depósitos con un único candidato y después el par más próximo en el tiempo; los empates se deciden por id. Sin hash, dos traspasos con la misma cantidad, activo y wallets en la misma ventana pueden cruzarse: los dos depósitos quedan emparejados y los saldos no cambian, solo qué salida figura como origen de cada llegada.

Casos límite:

- Si a la salida le faltan lotes en la wallet de origen, el déficit se sigue avisando y el depósito abre lote solo por las unidades que no se pudieron mover, a su precio (el revisado o el de mercado), para que el destino no se quede sin saldo.
- El traspaso ocurre en el instante de la salida. Si el depósito figura hasta 1 h antes y en ese hueco se vende en el destino, esa venta queda con déficit: corrige la hora de uno de los dos lados.
- Sin hash, si la diferencia de cantidades supera el 1 %, o la salida ya tiene su comisión y aun así llega menos, no se emparejan: ajusta la cantidad de uno de los dos lados o añade el hash a los dos.
- Si la salida tiene una comisión registrada en otro activo, la comisión implícita se trata aparte como transmisión.

Vínculo y vista previa (#693):

- En el detalle, la llegada enlaza con su salida («Salida del traspaso») y la salida con su llegada («Llegada del traspaso»); la comisión implícita sigue en la frase y las cifras de la salida. En el Historial, la fila lleva una pastilla con la otra wallet: «Llega de X» en la llegada y «Llega a Y» en la salida.
- En la vista previa de importación, un depósito se empareja con las salidas ya guardadas con ese destino y con las transferencias internas del propio lote, con las mismas reglas de arriba. Si se empareja, no pide coste y se lista como «llegada de un traspaso desde X».
- Límite: una retirada nueva del lote cuyo destino se elige después, en la revisión, no puede emparejarse en la vista previa, y su depósito pide coste. Al confirmar sí cuentan los destinos ya elegidos: el depósito emparejado con esa retirada deja de exigir coste.
- La confirmación aplica la misma regla que la vista previa: no exige coste a un depósito emparejado, ni al nuevo ni a uno ya guardado con el coste vacío. Si luego deja de estar emparejado (por ejemplo, se borra la salida), vuelve a pedirse en la siguiente importación.

Generan los dos lados de un mismo traspaso:

- Binance (`Withdraw`) a Bitvavo (`deposit`), o al revés, con el destino de la retirada asignado a esa wallet en la revisión de retiradas.
- Una retirada importada de Binance o Bitvavo y un depósito cripto dado de alta a mano en la wallet destino, o las dos operaciones a mano.
- Las transferencias internas de Binance no: el importador registra solo la salida (`TRANSFER_INTERNAL`) e ignora la entrada.

### Fiscalmente (España — IRPF)

El depósito en sí no es un hecho imponible. El coste de adquisición real a efectos fiscales es el que se pagó originalmente por esos tokens, independientemente de dónde estén custodiados.

---

## 14. WITHDRAW — Retiro de criptomoneda a wallet externa

### Qué es

Envío de cripto desde Binance a una wallet externa propia (Ledger, MetaMask, otro exchange).

### Cómo lo procesamos

Se marca como `WITHDRAW` con `destination_pending: true` si no se puede enlazar con un depósito en otra wallet importada. Los lotes se mueven o se dejan en pending según si el destino está en CryptoTracker.

### En el historial

Aparece como **"Retirada"** con la cantidad enviada; si el destino es otra wallet propia registrada, como **"Traspaso"** (#488).

### En FIFO

Se consumen los lotes del activo retirado. Si el destino es una wallet registrada en CryptoTracker, los lotes se transfieren a esa wallet (igual que TRANSFER_INTERNAL). Si el destino es desconocido, quedan en `destination_pending`.

### Fiscalmente (España — IRPF)

El retiro a una wallet propia **no es un hecho imponible** (no hay cambio de propietario). El retiro a una wallet de terceros podría considerarse donación o venta, dependiendo del contexto.

La comisión de red cobrada en el mismo activo (`fee_asset = asset`) sí es una transmisión: el motor consume esos lotes con ganancia o pérdida, salvo que el criterio de Ajustes la sume al coste de lo que llega. `amount` es la cantidad neta, la que llega al destino.

Los importadores de Binance y Bitvavo y el formulario de «Nueva operación» solo registran la comisión de una retirada en el mismo activo (Bitvavo descarta la cobrada en otra moneda). La API de operaciones sí admite otro activo. Si una retirada la trae, es siempre una transmisión de ese activo: el motor consume sus lotes en la wallet de origen con ganancia o pérdida, con cualquier criterio de Ajustes, igual que en la transferencia interna (#690). Si además se empareja con su depósito por hash y llega menos de lo enviado, la diferencia es una comisión implícita en el activo retirado, que también se transmite.

Límite: mientras la retirada tiene el destino pendiente, el motor no la procesa y su comisión (en el mismo activo o en otro) no consume lotes hasta que se le asigna un destino. Tampoco la consume si el activo retirado es fiat.

### Alta manual

En «Nueva operación» se registra como **Traspaso** (destino: otra wallet tuya registrada) o **Retirada** (destino: otra wallet o «Wallet externa»). Ambos guardan exactamente lo mismo que el importador: `WITHDRAW` con `destination_wallet_id`, `amount` neto y la comisión de red en el mismo activo (ver el apéndice E).

---

## 15. IGNORED — Operaciones reconocidas sin impacto fiscal

### Qué es

Operaciones que Binance incluye en el CSV como asientos contables auxiliares, pero que no representan ningún movimiento patrimonial real. Se reconocen para que el importador no genere un error de "operación desconocida", pero no generan ninguna transacción en CryptoTracker.

### Etiquetas CSV ignoradas

| Etiqueta CSV | Cuenta | Motivo |
| --- | --- | --- |
| `Simple Earn Flexible Subscription` | Funding | El capital se mueve internamente a Earn; no es una venta ni una compra. |
| `Simple Earn Flexible Redemption` | Funding | Vuelta del capital de Earn a Spot; no es una compra. |
| `Simple Earn Locked Subscription` | Funding | Bloqueo en Earn Locked; el capital sigue siendo tuyo. |
| `Simple Earn Locked Redemption` | Funding | Liberación del bloqueo; el capital vuelve a Spot. |
| `Token Swap - Redenomination/Rebranding` | Funding | La salida del token viejo en un rebrand (la entrada del nuevo → AIRDROP). |
| `Dual Investment - Subscribe` | Funding | Suscripción a un producto estructurado de Binance. Pendiente de estudio fiscal completo. |
| `Dual Investment - Settlement` | Funding | Liquidación del producto estructurado. Pendiente de estudio fiscal completo. |
| `Fiat OCBS - Add Fiat and Fees` | Spot | Asiento contable interno del sistema OCBS; la compra ya queda registrada en `Buy Crypto With Card`. |
| `Deposit Fiat OCBS` | Spot | Asiento contable interno del sistema OCBS; redundante con `Convert Fiat to Crypto OCBS`. |

### Cómo lo procesamos

El parser los reconoce y los descarta silenciosamente. Quedan registrados como operaciones "ignoradas" en el log del import para auditoría, pero no se insertan en la tabla de transacciones.

### Fiscalmente (España — IRPF)

Ningún hecho imponible. Son movimientos internos entre cuentas propias o asientos contables auxiliares del exchange.

---

## Apéndice A — Cuenta Strategy (grid bots y bots de trading)

La cuenta **Strategy** es la sub-cuenta que Binance usa para aislar los activos de los bots de grid trading y otros productos de trading algorítmico. El CSV la identifica con `Account = Strategy`.

### Operaciones soportadas en Strategy

| Etiqueta CSV | Tipo interno | Descripción |
| --- | --- | --- |
| `Transaction Buy` | `BUY` | Compra ejecutada automáticamente por el bot (orden de compra del grid). |
| `Transaction Spend` | `BUY` | Coste de la compra del bot (USDT u otro par base). |
| `Transaction Fee` | `BUY` | Comisión de la operación del bot (normalmente en el activo comprado). |
| `Transaction Sold` | `SELL` | Venta ejecutada automáticamente por el bot (orden de venta del grid). |
| `Transaction Revenue` | `SELL` | Ingreso de la venta del bot. |
| `Transfer Between Spot and Strategy Account` | `TRANSFER_INTERNAL` | Capital entrando o saliendo de la sub-cuenta Strategy. |

### Flujo típico de un grid bot

```text
[Abrir bot]
Spot → Strategy: USDT 200 (Transfer Between Spot and Strategy Account)

[El bot opera durante días/semanas]
Strategy: Transaction Buy AMP + Transaction Spend USDT  (compras del grid)
Strategy: Transaction Sold AMP + Transaction Revenue USDT (ventas del grid)
Spot:     Strategy Trading Fee Rebate AMP + BNB          (rebate de fees)

[Cerrar bot]
Strategy → Spot: USDT 212 + AMP 0.40 (dos TRANSFER_INTERNAL simultáneas al mismo segundo)
```

El capital USDT que entra y sale de Strategy se trata como transferencia interna — sin evento fiscal. Las compras y ventas que ejecuta el bot dentro de Strategy sí son hechos imponibles (cada venta genera ganancia o pérdida patrimonial).

### Fiscalmente (España — IRPF)

Cada venta ejecutada por el bot dentro de Strategy es una **transmisión patrimonial** (art. 33 LIRPF), igual que una venta manual en Spot. El hecho de que la operación la haga un bot automático no cambia su naturaleza fiscal.

---

## Apéndice B: Comisiones según el canal de la permuta

Dos permutas del mismo par (por ejemplo, USDT por FTT) pueden mostrar comisiones distintas porque se hicieron por canales distintos. La tabla de Operaciones de Fiscal indica el canal en cada permuta:

| Canal | Etiqueta del CSV | Comisión | Qué se muestra |
| --- | --- | --- | --- |
| Orden | `Transaction Buy` / `Spend` / `Sold` / `Revenue` (Bitvavo: `buy` / `sell`) | Explícita: una línea `Transaction Fee` por cada fill, en el activo de la orden o en BNB | Su importe exacto |
| Convert | `Binance Convert` | Incluida en el tipo de cambio; Binance no la desglosa | Nota sin importe |
| Saldos a BNB | `Small Assets Exchange BNB` | Incluida en el cambio; Binance no la desglosa | Nota sin importe |
| Liquidación | `Cross Margin Liquidation - ...` | La de liquidación figura como comisión aparte | Nota |

Dónde se declara cada comisión (art. 35 LIRPF), una sola vez:

- **Venta** (se entrega el activo y se recibe otro): la comisión es **gasto de transmisión** de esa venta y se resta de lo obtenido.
- **Compra** (se recibe el activo pagando con otro): la comisión es **gasto de adquisición** de lo recibido. Se suma a su coste y se deduce cuando se vende. En la fila de la compra se muestra como información («Comisión X €»), sin restarla de esa fila.
- **Convert y saldos a BNB**: no hay importe aparte. La comisión ya está en el precio: se recibió menos cantidad por lo entregado, y el coste de lo recibido es todo lo entregado.

---

## Apéndice C: Valor de mercado de las transmisiones

El valor de mercado de una transmisión es el del **momento** en que se hace (manual práctico de Renta de la AEAT, «Compra y venta de monedas virtuales»). La aplicación lo obtiene así:

| Orden | Fuente | Precio |
| --- | --- | --- |
| 1 | Vela de 1 minuto de Binance del minuto de la operación; si no tuvo operaciones, la más cercana en 15 minutos | Medio negociado en la vela (volumen en cotización entre volumen) |
| 2 | Vela de 1 hora más cercana | Medio negociado |
| 3 | Precio del día (respaldo) | Cierre del día; la operación queda indicada como «valorada con el precio del día» |

Se usan los pares en USDT, EUR, BTC y ETH, por ese orden. USDT se convierte a EUR con el par EURUSDT del mismo minuto.

Qué se valora así: las permutas, las comisiones pagadas en cripto (en especie, en BNB o enlazadas) y las comisiones de red. Los rendimientos (staking, airdrops, intereses) siguen con el precio del día en que se reciben.

**Permutas** (art. 37.1.h LIRPF: el mayor entre el valor de mercado de lo entregado y el de lo recibido):

- Se valoran por el lado más líquido: EUR y USD; estables (USDT, USDC, FDUSD, BUSD, DAI); BTC, ETH, BNB; el resto. En un exchange los dos lados valen prácticamente lo mismo en el momento de la orden, así que el resultado no depende del lado.
- Si en el momento los dos lados difieren **más de un 3 %** (operación fuera de mercado), se toma el mayor y el detalle de la operación lo indica con los dos valores.
- Con el precio del día no se aplica «el mayor»: la diferencia entre dos precios diarios es la volatilidad del día, no una operación fuera de mercado.

**Sin precio** (#706): si ninguna fuente tiene el precio de un activo, o falló la conexión, el recálculo no se detiene. Esa parte se valora a 0 € (una venta sin contrapartida con transmisión 0, un rendimiento o un lote sintético con coste 0) y la operación queda anotada como valorada sin precio. Una permuta con un solo lado sin precio se valora por el otro y no se anota. Se avisa con el recuento:

- en el recálculo de Ajustes, Datos, Mantenimiento (fila «Sin precio»), en el resumen de la importación y al guardar o previsualizar en «Nueva operación»;
- en Fiscal, con la lista de operaciones afectadas enlazadas a Historial, cuyo detalle dice qué activo se valoró sin precio. Cuenta las del ejercicio y las adquisiciones sin precio cuyas unidades se transmiten ese año, aunque pasaran por otras wallets;
- en la primera página del PDF del ejercicio. La exportación no se bloquea.

El día de cada aviso es el de la zona horaria de la app, como en Fiscal, y el detalle de la transmisión no la marca como valorada en el momento ni con el precio del día. Al recalcular con conexión, o al indicar el precio en la operación, el aviso desaparece.

**Lotes insuficientes** (#709): si una transmisión (venta, permuta, donación, pago de una comisión o intereses de margen) supera las unidades que la wallet tiene registradas, el recálculo no se detiene. Computa la parte con lote y anota lo que falta. Se avisa:

- en Fiscal, con el recuento del ejercicio y la lista de operaciones enlazadas a Historial, cuyo detalle dice cuántas unidades faltan;
- al exportar: en el diálogo, en la primera página del PDF y en la hoja «Aviso» del Excel. El CSV y el fichero de Renta WEB no lo llevan dentro. La exportación no se bloquea;
- en la campana, tras cada recálculo con déficit, también el de un alta manual, con el efecto que ha tenido en las ganancias. Aquí cuentan además los traspasos y las pérdidas, porque el hueco de datos es el mismo. Si se descarta, vuelve a salir cuando cambian el recuento, los activos o ese efecto.

En Fiscal y en las exportaciones solo cuentan las operaciones que pueden dejar ganancia sin declarar: ni los traspasos (salvo su comisión de red, si se trata como transmisión), ni las pérdidas, ni las ventas con una comisión mayor que lo cobrado.

La comisión se reparte sobre todo lo vendido. Si la parte sin lote no computa, la comisión que le toca tampoco aparece en las filas de Fiscal ni en Renta WEB.

Por defecto, la parte sin lote no computa y el resultado puede quedar infravalorado. En Ajustes, sección Fiscal, «Ventas con lotes insuficientes» se puede activar la opción prudente (`fifo_deficit_coste_cero`): esa parte computa como ganancia entera, con coste 0 y su proporción de la comisión. Con ella:

- la parte aparece como «Sin lote», sin fecha de adquisición, en Operaciones, en el detalle, en la vista previa de «Nueva operación» y en la sección de lotes del PDF y del Excel. En el CSV y en Renta WEB sus importes van incluidos, sin esa marca;
- nunca crea una pérdida: si no se cobró nada, o la comisión supera lo cobrado, la parte sin lote sigue sin computar;
- no cambia el saldo ni las unidades de otras wallets, y no cuenta como compra para la regla de recompra.

Al cambiar la opción (o el criterio de la comisión de red) se recalcula el FIFO. Si el recálculo falla, la opción queda guardada y la app avisa de que falta recalcular.

Devoluciones de margen (#847): los intereses son una transmisión y su déficit cuenta como el de una venta, con aviso y con la opción prudente. Lo que falte del principal se anota sin efecto en Fiscal, como un traspaso. La deuda se descuenta aunque la wallet del préstamo no tenga lotes, así que una devolución posterior separa bien principal e intereses. El detalle, la vista previa y el aviso tras guardar dan un solo aviso por activo y dicen cuánto es del principal, sin efecto en Fiscal. Al actualizar, si hay devoluciones de margen, el FIFO se recalcula al arrancar (migración 043).

## Apéndice C bis: Donaciones y pérdidas que no computan

El art. 33.5 LIRPF no deja computar ciertas pérdidas patrimoniales (#708):

- **Donación enviada** (`GIFT_SENT`, letra c: transmisión lucrativa inter vivos). Se valora a mercado como una venta. Si da ganancia, computa; si da pérdida, no.
- **Pérdida o robo** (`LOST`, letra a: pérdidas no justificadas). No computa salvo que se marque como **pérdida justificada** (robo denunciado, exchange insolvente, estafa acreditada). La marca se pone al dar de alta la pérdida (formulario o `perdidaJustificada` en la API) o después, en el detalle de la operación en Fiscal, Operaciones; sin ella, la pérdida no resta. Al catalogar una fila de un CSV con «Aplicar a todas las operaciones del tipo», la marca vale solo para la primera fila: cada pérdida se justifica por separado. Una nota en la operación no basta.

Cómo se ve:

- El motor FIFO decide lote a lote: el consumo con pérdida de esas operaciones se guarda como `NO_COMPUTABLE` (en lugar de `LOSS`). Una pérdida sin justificar no computa entera, también si su lote tenía coste 0; una donación con resultado 0 sigue como ganancia de 0. La comisión de una donación pagada en otro activo es una transmisión aparte y computa.
- Fiscal lista la operación con su resultado y el aviso «Pérdida no computable», pero esa pérdida no entra en las pérdidas, el neto, la compensación de años anteriores ni la cuota. El resumen y la tabla de Operaciones la muestran aparte como «No computable».
- Lo no computable no lleva clave de contraprestación ni cuenta como «clave por revisar»: no se declara.
- El recuento de operaciones de Fiscal las incluye, igual que la tabla de Operaciones.
- Las exportaciones CSV, Excel y PDF las listan aparte, marcadas y fuera de los totales: al final del CSV con «Sí» en la columna «No computable», en las hojas «Operaciones no computables» y «Lotes no computables» del Excel y en tablas propias del PDF. Cada fila conserva su resultado real: (transmisión - gastos) - (adquisición + gastos) = resultado. Una donación con lotes en ganancia y en pérdida da dos filas. El fichero de Renta WEB no las incluye.
- El realizado de Portfolio y el detalle de la operación en Historial son el resultado económico: incluyen estas pérdidas e indican qué parte no computa.

Al actualizar, la migración 037 reclasifica las pérdidas ya calculadas de donaciones y de pérdidas, así que las cifras de ejercicios con esas operaciones cambian. Ninguna pérdida existente queda marcada como justificada, aunque tenga una nota: hay que marcarla a mano.

## Apéndice C ter: Redondeo de las exportaciones

Las exportaciones del ejercicio (CSV, Renta WEB, Excel y PDF) dan las mismas cifras que Fiscal, al céntimo (#716):

- Los totales (ganancias, pérdidas, neto, rendimientos, compensado y base del ahorro) se calculan con los importes sin redondear y se redondean al final, igual que la pantalla.
- Las filas reparten la diferencia de redondeo acumulada: cada columna de resultados suma su total y una fila puede llevar un céntimo más o menos que su importe redondeado por separado.
- Cada fila de transmisión cumple (transmisión - gastos) - (adquisición + gastos) = resultado al céntimo. El céntimo que falte lo absorbe el valor de adquisición, o el de transmisión si la adquisición quedaría negativa (una parte sin lote con coste 0). Un descuadre mayor de 5 céntimos viene de los datos, no del redondeo, y se deja tal cual.
- El redondeo es a la mitad alejándose de cero y simétrico con los negativos: 1,005 da 1,01 y -1,005 da -1,01.

Neto, rendimientos y base se redondean cada uno por su lado, así que la suma de los importes redondeados puede diferir de la base en un céntimo, igual que en la pantalla.

---

## Apéndice D: Zona horaria del CSV de Binance

La columna `Time` del CSV de Binance da la hora **sin indicar su zona horaria**: depende de la que se eligió al exportarlo. Si se lee en una zona equivocada, cada operación queda desplazada varias horas, y con ella su precio de mercado (apéndice C) y, cerca de la medianoche, su día o incluso su ejercicio.

**Al importar**, la aplicación la detecta:

1. Toma hasta 20 órdenes del archivo repartidas en el tiempo (no Convert ni saldos a BNB, que llevan su comisión en el cambio) y saca su precio: lo pagado entre lo recibido.
2. Para cada desfase posible, de UTC-12 a UTC+14, comprueba si ese precio cae dentro de la vela horaria de Binance de esa hora.
3. Entre los tres desfases con más coincidencias, elige el de menor error frente al precio medio negociado por minuto.

Con una coincidencia clara (al menos 5 órdenes comparables, el 70 % coincidiendo y un error medio por debajo del 0,5 %) la revisión de la importación ya muestra las horas en esa zona. En cualquier caso se puede cambiar a mano. Sin conexión, la zona queda en UTC y se elige a mano. La zona elegida se guarda con la importación.

**Importaciones ya hechas**: en Importar, cada importación de Binance tiene la acción «Corregir zona horaria». Muestra la zona detectada y qué cambia (cuántas transacciones se desplazan y cuántas cambian de día o de año), guarda una copia previa, desplaza sus transacciones y filas originales y recalcula el FIFO. Las transacciones con la hora editada a mano se respetan.

---

## Apéndice E: Alta manual en «Nueva operación»

Qué pide cada tipo del diálogo y cómo se guarda (#551, #676, #677). Cada tipo pide solo lo que se guarda y usa el motor FIFO; lo opcional de «Más datos» es la comisión de compras y ventas, el hash y las notas. Todos piden fecha y hora en horas y minutos («Ahora» por defecto). Los campos van en el mismo orden en todos los tipos: activo y cantidad, importe, wallets y fecha.

| Tipo del diálogo | Pide | Se guarda como |
| --- | --- | --- |
| Compra con EUR | activo, cantidad, wallet, EUR pagados (opcional con precio del día, que es el del día UTC como en el motor; obligatorio sin él, y el servidor lo rechaza con 400) | `BUY_FIAT` con `cost_asset = EUR` |
| Compra con criptoactivo | activo recibido y cantidad, activo entregado y cantidad, wallet | `BUY_CRYPTO`; el motor valora la permuta a mercado |
| Venta a EUR | activo con saldo y cantidad, wallet, EUR recibidos (opcional con precio del día; obligatorios sin él) | `SELL_FIAT` |
| Venta a criptoactivo | activo entregado con saldo y cantidad, activo recibido y cantidad, wallet | `SELL_CRYPTO`; valorada a mercado |
| Donación enviada, Pérdida o robo | activo con saldo y cantidad, wallet | `GIFT_SENT` (valor de mercado) o `LOST`; su pérdida no computa (ver el apéndice C bis) |
| Depósito cripto | activo, cantidad, precio por unidad (automático del día), wallet donde se recibe | `DEPOSIT_CRYPTO`; el precio es el coste del lote |
| Traspaso | activo con saldo, cantidad que llega al destino, wallet de origen, wallet de destino (distinta), comisión de red opcional | `WITHDRAW` con `destination_wallet_id` y `fee_asset = asset` |
| Retirada | activo con saldo, cantidad que llega al destino, wallet de origen, destino (otra wallet o «Wallet externa»), comisión de red opcional | `WITHDRAW`; el destino externo es la wallet de sistema «Wallets externas» |
| Depósito EUR, Retirada EUR | importe en EUR, exchange o plataforma | `DEPOSIT_FIAT` o `WITHDRAW_FIAT` con `asset = EUR` |
| Staking, minería, intereses, cashback, airdrop | activo, cantidad, precio por unidad (automático del día), wallet | su tipo; el precio da el valor del ingreso y el coste del lote |
| Fork | activo, cantidad, wallet | `FORK` con coste cero |
| Comisión de red o de exchange | activo de la comisión, cantidad, wallet; para el gas o la comisión que no va con ninguna otra operación (aprobar un contrato, una operación fallida, custodia) | `FEE_NETWORK` o `FEE_EXCHANGE` |

«Transferencia entre subcuentas» (`TRANSFER_INTERNAL`) no se ofrece al crear: la genera el importador y solo se edita. «Ignorar» (`IGNORED`) solo se ofrece al catalogar una fila de un CSV.

**Saldo insuficiente.** Si la cantidad que sale supera el saldo, el aviso aparece junto al campo, pero se puede guardar: puede faltar historial por importar. Con la simulación, el aviso es el del motor en la fecha de la operación; sin ella, el del saldo actual.

**Fecha y activo (#720).** El servidor rechaza con 400, en el alta y en la edición, una fecha anterior al 1 de enero de 2009, un día que no existe (2024-02-31) o una fecha futura: la fecha máxima es el momento actual con 5 minutos de margen sobre el reloj del cliente (decisión del autor; el formulario avisa con el mismo margen) y un activo, de la operación, del coste o de la comisión, que la app no conoce: solo se acepta uno nuevo si se da de alta desde el catálogo de CoinGecko (`activoCatalogo`). La vista previa lo avisa antes de guardar. Las importaciones de CSV no pasan por esta validación.

**Vista previa y guardado.** La vista previa, el alta y la edición validan y escriben la operación con las mismas funciones (`prepararOperacion` y `escribirOperacion`); la vista previa lo hace en una transacción que se deshace. Hay como mucho una simulación en marcha y otra esperando, con un tope total de 15 s (unos 1,5 s con 5.000 operaciones y 6 s con 20.000, medido con un historial sintético).

**Activo nuevo.** El selector de activo busca en los activos que ya conoce la app. Si no aparece, «Buscar en el catálogo de CoinGecko» hace una sola consulta a través del backend (`GET /api/prices/catalogo?q=`, con validación de la entrada, tiempo máximo de 8 s, 10 búsquedas por minuto y caché de 10 minutos) y muestra símbolo, nombre e identificador. Buscar no escribe nada; al guardar la operación, en la misma transacción, el activo se registra en `asset_metadata` con ese identificador (si el símbolo no existía o no tenía identificador; con otro identificador, 409), y su precio del día se consulta por él. La búsqueda y el precio del día tienen cupos por minuto separados y pasan delante de los precios de fondo en la cola de CoinGecko.

---

## Apéndice: Resumen rápido de tipos internos

| Tipo interno | Descripción corta | Abre lote | Consume lotes | Hecho imponible |
| --- | --- | --- | --- | --- |
| `BUY` | Compra EUR→cripto o swap cripto→cripto | ✅ (activo recibido) | ✅ si pagó con cripto | Solo el activo pagado (si era cripto) |
| `SELL` | Venta cripto→EUR | ❌ | ✅ | ✅ Ganancia/pérdida patrimonial |
| `FEE_EXCHANGE` | Fee pagada en cripto | ❌ | ✅ | ✅ Ganancia/pérdida patrimonial |
| `STAKING_REWARD` | Recompensa de staking PoS | ✅ (al precio de mercado) | ❌ | ✅ Rendimiento capital mobiliario (art. 25.4) |
| `LENDING_INTEREST` | Interés de Simple Earn Flexible | ✅ (al precio de mercado) | ❌ | ✅ Rendimiento capital mobiliario (art. 25.2) |
| `LENDING_INTEREST_LOCKED` | Interés de Simple Earn Locked | ✅ (al precio de mercado) | ❌ | ✅ Rendimiento capital mobiliario (art. 25.2) |
| `AIRDROP` | Token recibido gratis | ✅ (al precio de mercado) | ❌ | ✅ Ganancia patrimonial (art. 33.1) |
| `CASHBACK` | Bono / rebate recibido | ✅ (al precio de mercado) | ❌ | ✅ Ganancia patrimonial (art. 33.1) |
| `STAKING_LOCK` | Bloqueo para staking | ❌ | ❌ | ❌ No imponible |
| `STAKING_UNLOCK` | Desbloqueo de staking | ❌ | ❌ | ❌ No imponible |
| `LAUNCHPOOL_LOCK` | Bloqueo en Launchpool | ❌ | ❌ | ❌ No imponible |
| `LAUNCHPOOL_UNLOCK` | Desbloqueo de Launchpool | ❌ | ❌ | ❌ No imponible |
| `TRANSFER_INTERNAL` | Movimiento entre sub-cuentas | ❌ (mueve lotes) | ❌ (mueve lotes) | ❌ No imponible |
| `DEPOSIT_FIAT` | Ingreso fiat en exchange | ❌ | ❌ | ❌ No imponible |
| `WITHDRAW_FIAT` | Retiro fiat a banco | ❌ | ❌ | ❌ No imponible |
| `DEPOSIT_CRYPTO` | Depósito cripto desde wallet externa | ✅ (precio de mercado) | ❌ | ❌ No imponible (transferencia propia) |
| `WITHDRAW` | Retiro cripto a wallet externa | ❌ | ✅ (o mueve lotes) | ❌ si es wallet propia |
| `IGNORED` | Asiento contable auxiliar | ❌ | ❌ | ❌ No imponible |

---

*Última actualización: 2026-11-11. Basado en la legislación española vigente (LIRPF, consultas DGT). Esta documentación no constituye asesoramiento fiscal — consulta con un profesional para tu situación concreta.*
