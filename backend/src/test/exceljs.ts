import type ExcelJS from 'exceljs';

// exceljs declara su propio `Buffer` (interfaz sobre ArrayBuffer) que no acepta el
// de Node 20+: los tests lo convierten con `as unknown as ExcelJsBuffer` (#741).
export type ExcelJsBuffer = Parameters<ExcelJS.Xlsx['load']>[0];
