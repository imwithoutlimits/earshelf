import { getSetting, setSetting } from '../db';

const monthKey = () => `usage:ocr:${new Date().toISOString().slice(0, 7)}`;

/** Pages read this month on this device. OCR runs in the browser, so this limit is a courtesy, not enforcement. */
export const ocrUsed = () => getSetting<number>(monthKey(), 0);
export const addOcrUsed = async (n: number) => setSetting(monthKey(), (await ocrUsed()) + n);
