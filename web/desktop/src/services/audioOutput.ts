// web/desktop/src/services/audioOutput.ts — read-only Windows audio device name query for Audio Pipeline
import { execFile } from 'node:child_process';

let cachedDeviceName: string | null = null;
let cachedAt = 0;
const CACHE_TTL_MS = 15_000;

function queryWindowsAudioDevices(): Promise<string> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve('System Audio Output');
      return;
    }
    const script =
      "$devs = Get-CimInstance Win32_SoundDevice -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' -and $_.Name } | Select-Object -ExpandProperty Name; " +
      'if ($devs) { $devs -join "`n" }';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 3_000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve('Windows Default Audio');
          return;
        }
        const names = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (names.length === 0) {
          resolve('Windows Default Audio');
          return;
        }
        // Prefer primary hardware/headset endpoints over virtual/display-only bridges
        const preferred =
          names.find((n) => /realtek|conexant|cirrus|focusrite|fiio|topping|usb|bluetooth|headphone|speaker|high definition audio/i.test(n) && !/nvidia|amd|virtual|steam/i.test(n)) ??
          names.find((n) => !/virtual|steam/i.test(n)) ??
          names[0]!;
        resolve(preferred);
      },
    );
  });
}

export async function getWindowsAudioOutputInfo(): Promise<{ deviceName: string }> {
  if (cachedDeviceName && Date.now() - cachedAt < CACHE_TTL_MS) {
    return { deviceName: cachedDeviceName };
  }
  const deviceName = await queryWindowsAudioDevices();
  cachedDeviceName = deviceName;
  cachedAt = Date.now();
  return { deviceName };
}
