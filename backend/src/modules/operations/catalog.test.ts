import { describe, expect, it } from 'vitest';
import { CATEGORY_META, OPERATION_CATALOG, getOperationsByCategory, getOperationType } from './catalog';
import { DB_OPERATION_TYPES } from '../history/operationGroups';
import { OPS_BASE_GENERAL, OPS_RCM_AHORRO } from '../fiscal/clasificacionRentas';

describe('OPERATION_CATALOG', () => {
  it('el tratamiento fiscal de las rentas en especie coincide con la base que aplica Fiscal (#719)', () => {
    for (const id of OPS_BASE_GENERAL) {
      const op = getOperationType(id);
      expect(op?.fiscalTreatment, id).toBe('GENERAL_INCOME');
      expect(op?.badge, id).toBe('Base general');
      expect(op?.fiscalHelper, id).toContain('ganancia no derivada de transmisión');
      expect(op?.fiscalHelper, id).not.toMatch(/capital mobiliario|actividad económica,/i);
    }
    for (const id of OPS_RCM_AHORRO) {
      expect(getOperationType(id)?.fiscalTreatment, id).toBe('CAPITAL_INCOME');
    }
  });

  it('mantiene los 21 tipos creables y 3 solo editables: margen y subcuentas (#394, #676)', () => {
    expect(OPERATION_CATALOG).toHaveLength(24);
    expect(OPERATION_CATALOG.filter((op) => op.editOnly).map((op) => op.id)).toEqual(['TRANSFER_INTERNAL', 'MARGIN_BORROW', 'MARGIN_REPAY']);
  });

  it('la devolución de margen trata el exceso como intereses a valor de mercado, no como pérdida (#705)', () => {
    const texto = getOperationType('MARGIN_REPAY')?.fiscalHelper ?? '';
    expect(texto).toContain('a su valor de mercado');
    expect(texto).not.toContain('cuenta como pérdida');
  });

  it('todos los ids son tipos de la base de datos, o declaran con cuál se guardan (#676)', () => {
    for (const op of OPERATION_CATALOG) {
      expect(DB_OPERATION_TYPES).toContain(op.savedAs ?? op.id);
    }
  });

  it('el traspaso se guarda como WITHDRAW con origen y destino, como los importadores (#676)', () => {
    const traspaso = getOperationType('TRANSFER');
    expect(traspaso?.savedAs).toBe('WITHDRAW');
    const nombres = traspaso?.fields.map((f) => f.name);
    expect(nombres).toEqual(expect.arrayContaining(['from_wallet', 'to_wallet', 'asset', 'amount', 'fee_amount']));
    expect(traspaso?.fields.find((f) => f.name === 'to_wallet')?.required).toBe(true);
    expect(getOperationType('WITHDRAW')?.fields.find((f) => f.name === 'to_wallet')?.required).toBe(true);
  });

  it('ningún formulario pide datos que no se guardan ni usa el motor (#551)', () => {
    for (const op of OPERATION_CATALOG) {
      expect(op.fields.map((f) => f.name)).not.toContain('exchange');
    }
    // En permutas, ventas a EUR y donaciones el motor valora a mercado: el precio por unidad sobra.
    for (const id of ['BUY_FIAT', 'BUY_CRYPTO', 'SELL_FIAT', 'SELL_CRYPTO', 'GIFT_SENT']) {
      expect(getOperationType(id)?.fields.map((f) => f.name)).not.toContain('price_eur');
    }
  });

  it('no tiene ids duplicados entre las 6 categorias', () => {
    const ids = OPERATION_CATALOG.map((op) => op.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('cada operacion pertenece a una categoria presente en CATEGORY_META', () => {
    for (const op of OPERATION_CATALOG) {
      expect(CATEGORY_META).toHaveProperty(op.category);
    }
  });

  it('cada operacion declara al menos un campo', () => {
    for (const op of OPERATION_CATALOG) {
      expect(op.fields.length).toBeGreaterThan(0);
    }
  });
});

describe('getOperationType', () => {
  it('devuelve la operacion por id exacto', () => {
    expect(getOperationType('BUY_CRYPTO')?.fiscalTreatment).toBe('CAPITAL_GAIN_LOSS');
  });

  it('devuelve undefined para un id inexistente', () => {
    expect(getOperationType('NO_EXISTE')).toBeUndefined();
  });
});

describe('getOperationsByCategory', () => {
  it('filtra correctamente por categoria', () => {
    const disposiciones = getOperationsByCategory('DISPOSITION');
    expect(disposiciones.map((op) => op.id).sort()).toEqual(
      ['GIFT_SENT', 'LOST', 'SELL_CRYPTO', 'SELL_FIAT'].sort()
    );
  });

  it('devuelve array vacio si una categoria no tiene operaciones (no aplica aqui, pero no debe lanzar)', () => {
    expect(() => getOperationsByCategory('FEE')).not.toThrow();
  });

  it('los textos visibles llevan sus tildes (#551)', () => {
    const textos = [
      ...Object.values(CATEGORY_META).flatMap((c) => [c.label, c.description]),
      ...OPERATION_CATALOG.flatMap((op) => [
        op.label, op.description, op.helper, op.fiscalHelper, op.example ?? '', op.badge,
        ...op.fields.flatMap((f) => [f.label, f.hint ?? '', f.placeholder ?? '']),
      ]),
    ].join('\n');
    const sinTilde = /\b(transaccion|automaticamente|historico|recepcion|perdida|descripcion|mineria|donacion|adquisicion|disposicion|comision|interes|envias|espana|calculo|ningun|titulo|economica)\b/i;
    expect(textos.match(sinTilde)?.[0]).toBeUndefined();
  });
});
