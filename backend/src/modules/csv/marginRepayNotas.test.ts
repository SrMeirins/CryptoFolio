import { describe, expect, it } from 'vitest';
import { parseBinanceCsv } from './parser';

// La nota de una devolución de margen no dice que no tenga impacto fiscal:
// el exceso sobre el principal son intereses, una transmisión (#705).
const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';

describe('parseBinanceCsv: nota de las devoluciones de margen (#705)', () => {
  it.each([
    ['Margin Repayment', 'Cross Margin'],
    ['Isolated Margin Repayment', 'Isolated Margin'],
    ['Cross Margin Liquidation - Repayment', 'Cross Margin'],
  ])('%s: el principal sin impacto fiscal y el exceso como intereses', async (op, cuenta) => {
    const result = await parseBinanceCsv([HEADER, `123,2024-01-01 10:00:00,${cuenta},${op},BTC,-0.5,`].join('\n'));
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].operationType).toBe('MARGIN_REPAY');
    expect(result.transactions[0].notes).toContain('el principal no tiene impacto fiscal; el exceso son intereses');
    expect(result.transactions[0].notes).not.toContain('(sin impacto fiscal)');
  });
});
