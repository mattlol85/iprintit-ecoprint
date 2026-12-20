import qrcode from 'qrcode-generator';
import type { QrBlock } from '../types';

function escapeWifiField(val: string): string {
  return val.replace(/([\\;,:"])/g, '\\$1');
}

export function buildQrPayload(block: QrBlock): string {
  if (block.preset === 'wifi') {
    const ssid = escapeWifiField(block.wifiSsid.trim());
    const pass = escapeWifiField(block.wifiPassword);
    const hidden = block.wifiHidden ? 'H:true;' : '';
    if (block.wifiAuth === 'nopass') {
      return `WIFI:T:nopass;S:${ssid};${hidden};`;
    }
    return `WIFI:T:${block.wifiAuth};S:${ssid};P:${pass};${hidden};`;
  }

  if (block.preset === 'vcard') {
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${block.vcardName.trim() || 'Contact'}`,
    ];
    if (block.vcardOrg.trim()) lines.push(`ORG:${block.vcardOrg.trim()}`);
    if (block.vcardPhone.trim()) lines.push(`TEL:${block.vcardPhone.trim()}`);
    if (block.vcardEmail.trim()) lines.push(`EMAIL:${block.vcardEmail.trim()}`);
    lines.push('END:VCARD');
    return lines.join('\n');
  }

  return block.payload.trim() || 'https://github.com/mattlol85/iprintit-ecoprint';
}

export function getQrDefaultCaption(block: QrBlock): string {
  if (block.caption.trim()) return block.caption.trim();
  if (block.preset === 'wifi') {
    const ssid = block.wifiSsid.trim() || 'Network';
    const pass = block.wifiAuth === 'nopass' ? 'Open network' : `PW: ${block.wifiPassword}`;
    return `Wi-Fi: ${ssid}\n${pass}`;
  }
  if (block.preset === 'vcard') {
    return [block.vcardName.trim(), block.vcardPhone.trim(), block.vcardEmail.trim()]
      .filter(Boolean)
      .join('\n');
  }
  return block.payload.trim();
}

/**
 * Render a pixel-aligned 1-bit QR code directly onto a canvas (zero blur!).
 */
export function drawQrToCanvas(
  ctx: CanvasRenderingContext2D,
  payload: string,
  x: number,
  y: number,
  targetSize: number,
  quietZoneModules = 2,
): { renderedSize: number; moduleCount: number; modulePx: number } {
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();

  const moduleCount = qr.getModuleCount();
  const totalModules = moduleCount + quietZoneModules * 2;
  const modulePx = Math.max(2, Math.floor(targetSize / totalModules));
  const renderedSize = totalModules * modulePx;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, renderedSize, renderedSize);

  ctx.fillStyle = '#000000';
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          x + (col + quietZoneModules) * modulePx,
          y + (row + quietZoneModules) * modulePx,
          modulePx,
          modulePx,
        );
      }
    }
  }

  return { renderedSize, moduleCount, modulePx };
}
