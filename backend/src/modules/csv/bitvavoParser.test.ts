import { describe, expect, it } from 'vitest';
import { parseBitvavoCsv } from './bitvavoParser';

// bitvavoParser.ts no tenía ningún test propio hasta ahora. Cubre: la
// conversión UTC con timezone IANA (toUtcDate, incluido verano/invierno),
// las 4 heurísticas de fee-ya-incluido documentadas en el propio código, y
// los 4 tipos de operación reconocidos + el rechazo explícito de tipos
// desconocidos.

const HEADER = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';

function csv(rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

describe('parseBitvavoCsv — toUtcDate (conversión de zona horaria)', () => {
  it('convierte correctamente en horario de verano (CEST, UTC+2)', async () => {
    // 16:23:06 CEST (03-sep) = 14:23:06 UTC
    const rows = ['Europe/Madrid,2026-09-03,16:23:06,deposit,EUR,100,,,,,,,Completed,tx-1,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions[0].timestamp.toISOString()).toBe('2026-09-03T14:23:06.000Z');
  });

  it('convierte correctamente en horario de invierno (CET, UTC+1)', async () => {
    // 10:00:00 CET (15-ene) = 09:00:00 UTC
    const rows = ['Europe/Madrid,2026-01-15,10:00:00,deposit,EUR,100,,,,,,,Completed,tx-2,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions[0].timestamp.toISOString()).toBe('2026-01-15T09:00:00.000Z');
  });

  it('preserva los milisegundos cuando el CSV los incluye', async () => {
    const rows = ['Europe/Madrid,2026-09-03,16:23:06.585,deposit,EUR,100,,,,,,,Completed,tx-3,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions[0].timestamp.toISOString()).toBe('2026-09-03T14:23:06.585Z');
  });

  it('fila con fecha/hora inválida se reporta como error, no bloquea el resto del CSV', async () => {
    const rows = [
      'Europe/Madrid,fecha-invalida,16:23:06,deposit,EUR,100,,,,,,,Completed,tx-bad,',
      'Europe/Madrid,2026-09-03,16:23:06,deposit,EUR,50,,,,,,,Completed,tx-good,',
    ];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.transactions).toHaveLength(1);
  });
});

describe('parseBitvavoCsv — buy (fee ya incluido en Received/Paid Amount)', () => {
  it('fee en la misma moneda que costAsset: no se registra feeAsset/feeAmount aparte (ya incluido)', async () => {
    const rows = ['Europe/Madrid,2026-01-10,10:00:00,buy,SINT,50,EUR,2,EUR,-100.25,EUR,0.25,Completed,tx-buy,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.operationType).toBe('BUY');
    expect(tx.asset).toBe('SINT');
    expect(tx.costAsset).toBe('EUR');
    expect(tx.costAmount).toBeCloseTo(100.25, 6);
    expect(tx.feeAsset).toBeUndefined();
    expect(tx.feeAmount).toBeUndefined();
  });

  it('fee incluida en el coste: se guarda aparte como informativa (#415)', async () => {
    const tx = parseBitvavoCsv(csv(['Europe/Madrid,2026-01-10,10:00:00,buy,SINT,10,EUR,2,EUR,-20.05,EUR,0.05,Completed,tx-sint,'])).transactions[0];
    expect(tx.feeAsset).toBeUndefined();
    expect(tx).toMatchObject({ includedFeeAsset: 'EUR', includedFeeAmount: 0.05, costAmount: 20.05 });
    const otra = parseBitvavoCsv(csv(['Europe/Madrid,2026-01-10,10:00:00,buy,SINT,10,EUR,2,EUR,-20,BNB,0.01,Completed,tx-sint2,'])).transactions[0];
    expect(otra.includedFeeAmount).toBeUndefined();
  });

  it('fee en moneda distinta a costAsset: se registra feeAsset/feeAmount como disposición aparte', async () => {
    const rows = ['Europe/Madrid,2026-01-10,10:00:00,buy,SINT,100,EUR,0.3,EUR,-30,BNB,0.01,Completed,tx-buy2,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.feeAsset).toBe('BNB');
    expect(tx.feeAmount).toBe(0.01);
  });
});

describe('parseBitvavoCsv — deposit', () => {
  it('depósito de fiat (EUR) → DEPOSIT_FIAT, sin needsCostReview', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,deposit,EUR,500,,,,,,,Completed,tx-dep-eur,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.operationType).toBe('DEPOSIT_FIAT');
    expect(tx.needsCostReview).toBeFalsy();
  });

  it('depósito de cripto externo → DEPOSIT_CRYPTO, con needsCostReview', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,deposit,XRP,1000,,,,,,,Completed,tx-dep-xrp,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.operationType).toBe('DEPOSIT_CRYPTO');
    expect(tx.needsCostReview).toBe(true);
  });
});

describe('parseBitvavoCsv — withdrawal', () => {
  it('retiro de fiat → WITHDRAW_FIAT, sin lógica de fee', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,withdrawal,EUR,-200,,,,,,,Completed,tx-wd-eur,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.operationType).toBe('WITHDRAW_FIAT');
    expect(tx.amount).toBe(200);
  });

  it('retiro de cripto con fee en el mismo activo: amount/amountNet descuentan la fee', async () => {
    // amount bruto 103.5, fee 1.5 → neto 102
    const rows = ['Europe/Madrid,2026-01-11,10:00:00,withdrawal,SINT,-103.5,,,,,SINT,1.5,Completed,tx-wd-sint,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.operationType).toBe('WITHDRAW');
    expect(tx.amount).toBeCloseTo(102, 6);
    expect(tx.amountNet).toBeCloseTo(102, 6);
    expect(tx.feeAsset).toBe('SINT');
    expect(tx.feeAmount).toBe(1.5);
  });

  it('retiro de cripto sin fee en el mismo activo: amount sin descuento, sin feeAsset', async () => {
    const rows = ['Europe/Madrid,2026-09-03,17:11:51,withdrawal,XRP,-100,,,,,,,Completed,tx-wd-xrp,'];
    const result = parseBitvavoCsv(csv(rows));
    const tx = result.transactions[0];
    expect(tx.amount).toBe(100);
    expect(tx.feeAsset).toBeUndefined();
  });
});

describe('parseBitvavoCsv — rebate y tipos desconocidos', () => {
  it('rebate → CASHBACK', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,rebate,BNB,0.05,,,,,,,Completed,tx-rebate,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions[0].operationType).toBe('CASHBACK');
  });

  it('tipo desconocido: no genera transacción, se reporta explícito en errors', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,staking,BNB,10,,,,,,,Completed,tx-unknown,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].message).toMatch(/staking/);
  });

  it('fila con status distinto de Completed se ignora, sin error', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,withdrawal,EUR,-50,,,,,,,Canceled,tx-cancel,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.transactions).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });
});

describe('parseBitvavoCsv — rawRows y hash', () => {
  it('expone rawRows emparejadas con el mismo hash que rawRowHashes de la transacción', async () => {
    const rows = ['Europe/Madrid,2026-09-03,10:00:00,deposit,EUR,500,,,,,,,Completed,tx-hash,'];
    const result = parseBitvavoCsv(csv(rows));
    expect(result.rawRows).toHaveLength(1);
    expect(result.rawRows[0].hash).toBe(result.transactions[0].rawRowHashes[0]);
  });

  it('CSV vacío devuelve stats en cero sin lanzar', async () => {
    const result = parseBitvavoCsv(HEADER);
    expect(result.transactions).toHaveLength(0);
    expect(result.rawRows).toEqual([]);
    expect(result.stats.totalRows).toBe(0);
  });
});

// #710: ventas y modo degradado. Datos sintéticos; no hay export real con ventas.
describe('parseBitvavoCsv — sell', () => {
  it('genera una venta con lo cobrado en EUR; la comisión en EUR ya va descontada', () => {
    const tx = parseBitvavoCsv(csv(['Europe/Madrid,2026-03-10,10:00:00,sell,SINT,-10,EUR,3,EUR,29.75,EUR,0.25,Completed,tx-sell,'])).transactions[0];
    expect(tx).toMatchObject({ operationType: 'SELL', asset: 'SINT', amount: 10, costAsset: 'EUR', costAmount: 29.75, includedFeeAsset: 'EUR', includedFeeAmount: 0.25 });
    expect(tx.feeAsset).toBeUndefined();
  });

  it('un importe cobrado negativo se toma en valor absoluto, como en la compra', () => {
    const tx = parseBitvavoCsv(csv(['Europe/Madrid,2026-03-10,10:00:00,sell,SINT,-10,EUR,3,EUR,-29.75,EUR,0.25,Completed,tx-sell,'])).transactions[0];
    expect(tx).toMatchObject({ operationType: 'SELL', costAmount: 29.75 });
  });

  it('comisión en otro activo: se registra aparte', () => {
    const tx = parseBitvavoCsv(csv(['Europe/Madrid,2026-03-10,10:00:00,sell,SINT,-10,EUR,3,EUR,30,OTRO,0.01,Completed,tx-sell,'])).transactions[0];
    expect(tx).toMatchObject({ feeAsset: 'OTRO', feeAmount: 0.01 });
    expect(tx.includedFeeAsset).toBeUndefined();
  });

  it.each([['sin importe cobrado', ''], ['con cobro cero', '0']])('venta %s: se excluye, no se importa con un valor inventado', (_n, cobrado) => {
    const r = parseBitvavoCsv(csv([`Europe/Madrid,2026-03-10,10:00:00,sell,SINT,-10,EUR,3,EUR,${cobrado},EUR,0.25,Completed,tx-sell,`]));
    expect(r.transactions).toHaveLength(0);
    expect(r.excluidas).toEqual([expect.objectContaining({ fila: 2, tipo: 'sell', motivo: 'sin_importe_cobrado' })]);
  });
});

describe('parseBitvavoCsv — modo degradado (#710)', () => {
  it('con ventas y un tipo inventado: importa lo conocido y lista cada fila excluida', () => {
    const r = parseBitvavoCsv(csv([
      'Europe/Madrid,2026-03-10,10:00:00,sell,SINT,-10,EUR,3,EUR,29.75,EUR,0.25,Completed,tx-1,',
      'Europe/Madrid,2026-03-11,11:00:00,inventado,SINT,5,,,,,,,Completed,tx-2,',
      'Europe/Madrid,2026-03-12,12:00:00,deposit,EUR,100,,,,,,,Completed,tx-3,',
      'Europe/Madrid,2026-03-13,13:00:00,inventado,OTRO,2,,,,,,,Completed,tx-4,',
    ]));
    expect(r.transactions.map(t => t.operationType)).toEqual(['SELL', 'DEPOSIT_FIAT']);
    expect(r.excluidas).toEqual([
      { fila: 3, tipo: 'inventado', motivo: 'tipo_desconocido', fecha: '2026-03-11 11:00:00', activo: 'SINT', importe: 5 },
      { fila: 5, tipo: 'inventado', motivo: 'tipo_desconocido', fecha: '2026-03-13 13:00:00', activo: 'OTRO', importe: 2 },
    ]);
    expect(r.errors.map(e => e.message)).toEqual([
      expect.stringMatching(/Fila 3.*«inventado»/),
      expect.stringMatching(/Fila 5.*«inventado»/),
    ]);
    expect(r.stats.ignoredRows).toBe(2);
    expect(r.stats.errorRows).toBe(0); // las excluidas no se cuentan también como errores
  });

  it('un importe no numérico o una fecha inválida excluyen la fila', () => {
    const r = parseBitvavoCsv(csv([
      'Europe/Madrid,2026-03-10,10:00:00,deposit,EUR,no-es,,,,,,,Completed,tx-1,',
      'Europe/Madrid,mala,10:00:00,deposit,EUR,5,,,,,,,Completed,tx-2,',
    ]));
    expect(r.transactions).toHaveLength(0);
    expect(r.excluidas?.map(e => [e.fila, e.motivo])).toEqual([[2, 'importe_invalido'], [3, 'fecha_invalida']]);
    // Sin cantidad legible el mensaje no lleva paréntesis con «?».
    expect(r.errors[0].message).not.toMatch(/\?/);
    expect(r.errors[0].message).toMatch(/^Fila 2: cantidad no válida en una operación «deposit»\. No se importa\.$/);
  });

  it('un tipo desmesurado se recorta', () => {
    const r = parseBitvavoCsv(csv([`Europe/Madrid,2026-03-10,10:00:00,${'x'.repeat(500)},SINT,1,,,,,,,Completed,tx-1,`]));
    expect(r.excluidas?.[0].tipo.length).toBeLessThanOrEqual(40);
  });
});
