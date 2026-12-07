import { useCallback } from 'react';
import { encode, receiptDoc, shiftDoc, testDoc } from '../../shared/escpos.js';
import { usePrint } from '../components/ui';
import { useAuth, useToast } from '../context';
import Receipt from '../components/Receipt';
import { ShiftReport } from '../components/ShiftReport';

/*
 * Each device chooses how it prints (saved in this browser):
 *   bluetooth – connect directly to a Bluetooth LE printer (Chrome/Edge on Android, Windows, Mac)
 *   rawbt     – hand the receipt to the RawBT app (Android; supports classic Bluetooth printers)
 *   browser   – the browser's print dialog (printers with an installed driver)
 */
const PREFS_KEY = 'saripos_printer';

export function getPrefs(settings) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { /* ignore */ }
  void settings;
  const prefs = { method: 'browser', paper: 58, auto_print: false, drawer: false, ...saved };
  if (prefs.method === 'server') prefs.method = 'browser'; // removed: there is no in-store server any more
  return prefs;
}
export const savePrefs = (p) => localStorage.setItem(PREFS_KEY, JSON.stringify(p));

/* ---------- Web Bluetooth (BLE) ---------- */
// Service UUIDs used by common Chinese 58/80mm thermal printers.
const BLE_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];
const ble = { device: null, char: null };
export const bleSupported = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;
export const bleName = () => ble.device?.name || localStorage.getItem('saripos_ble_name') || null;
export const bleConnected = () => !!ble.device?.gatt?.connected && !!ble.char;

async function findWritable(server) {
  for (const svc of await server.getPrimaryServices()) {
    for (const ch of await svc.getCharacteristics()) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) return ch;
    }
  }
  throw new Error('This printer has no writable Bluetooth LE channel. Use the RawBT app or the browser print dialog instead.');
}

async function attach(device) {
  ble.device = device;
  const server = await device.gatt.connect();
  ble.char = await findWritable(server);
  localStorage.setItem('saripos_ble_id', device.id);
  localStorage.setItem('saripos_ble_name', device.name || 'Bluetooth printer');
  return device.name;
}

/** Ask the user to pick a printer (must be called from a click). */
export async function bleConnect() {
  if (!bleSupported()) throw new Error('This browser cannot use Bluetooth. Use Chrome or Edge, or the RawBT app or the browser print dialog.');
  const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
  return attach(device);
}

async function bleEnsure() {
  if (bleConnected()) return;
  if (ble.device) return attach(ble.device);
  // Reconnect to a printer this site was allowed to use before (Chrome keeps the permission).
  const id = localStorage.getItem('saripos_ble_id');
  const known = id && navigator.bluetooth?.getDevices ? (await navigator.bluetooth.getDevices()).find((d) => d.id === id) : null;
  if (known) return attach(known);
  throw Object.assign(new Error('Bluetooth printer is not connected. Tap “Connect printer” in Printer setup.'), { reconnect: true });
}

async function bleWrite(bytes) {
  await bleEnsure();
  const write = (chunk) => (ble.char.properties.writeWithoutResponse ? ble.char.writeValueWithoutResponse(chunk) : ble.char.writeValueWithResponse(chunk));
  let size = 180;
  for (let i = 0; i < bytes.length;) {
    const chunk = bytes.slice(i, i + size);
    try {
      await write(chunk);
      i += chunk.length;
      await new Promise((r) => setTimeout(r, 20)); // cheap printers have tiny buffers
    } catch (e) {
      if (size > 20) { size = 20; continue; } // retry with the minimum BLE packet size
      throw e;
    }
  }
}

/* ---------- RawBT (Android app) ---------- */
function rawbt(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  window.location.href = `intent:base64,${btoa(bin)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}

/* ---------- Public API ---------- */
async function sendBytes(prefs, bytes) {
  if (prefs.method === 'bluetooth') return bleWrite(bytes);
  if (prefs.method === 'rawbt') return rawbt(bytes);
  throw new Error('Unsupported print method');
}

/**
 * Hook used by pages: printReceipt(sale, { auto }), printShift(shift), printTest(), kickDrawer().
 * Render `portal` somewhere in the page (needed for the browser print dialog).
 */
export function usePrinter() {
  const { settings } = useAuth();
  const toast = useToast();
  const [browserPrint, portal] = usePrint();

  const run = useCallback(async (job) => {
    const prefs = getPrefs(settings);
    try {
      if (prefs.method === 'browser') return job.browser ? browserPrint(job.browser()) : undefined;
      return await sendBytes(prefs, job.bytes(prefs));
    } catch (e) {
      toast(`Printing failed: ${e.message}`, 'error');
      throw e;
    }
  }, [settings, browserPrint, toast]);

  const printReceipt = useCallback((sale) => {
    const prefs = getPrefs(settings);
    const drawer = prefs.drawer && sale.kind === 'sale' && String(sale.payment_type).toLowerCase() === 'cash';
    return run({
      browser: () => <Receipt sale={sale} settings={settings} />,
      bytes: (p) => encode(receiptDoc(sale, settings), { paper: p.paper, drawer }),
    });
  }, [run, settings]);

  const printShift = useCallback((shift) => run({
    browser: () => <ShiftReport shift={shift} settings={settings} />,
    bytes: (p) => encode(shiftDoc(shift, settings), { paper: p.paper }),
  }), [run, settings]);

  const printTest = useCallback(() => run({
    browser: () => <pre style={{ fontFamily: 'monospace' }}>{`${settings.store_name}\nPrinter test\n${new Date().toLocaleString()}`}</pre>,
    bytes: (p) => encode(testDoc(settings, p.paper), { paper: p.paper }),
  }), [run, settings]);

  const kickDrawer = useCallback(() => run({
    bytes: () => Uint8Array.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa]),
  }), [run]);

  return { printReceipt, printShift, printTest, kickDrawer, portal, prefs: getPrefs(settings) };
}
