# IprintIt EcoPrint

A fast, offline, zero-bloat **Web Bluetooth Progressive Web App (PWA)** built specifically for the **IprintIt Portable Wireless Phone Printer (Model `AW-68`, Item `7143-68WH`, FCC ID `2BDXD-AW68`)** — designed to make it genuinely useful and dramatically less wasteful.

Instead of ads, cloud accounts, and burning 25–35 mm of blank thermal paper on every tiny print, **EcoPrint** lets you pack notes, 2-column checklists, 2-up/3-up labels, offline QR codes, Code 128 barcodes, and dithered images onto **one tight continuous strip** straight from your browser.

---

## Identified Hardware & Protocol

| Field | Value |
| --- | --- |
| Product | IprintIt Portable Wireless Phone Printer (`7143-68WH`) |
| Manufacturer / Model | Shenzhen Aiwei Electronics Co., LTD · `AW-68` |
| FCC / IC ID | `2BDXD-AW68` / `31696-AW68` |
| Bluetooth SoC | JieLi `JL AC6956C` (Bluetooth 5.3) |
| Printhead | 57 mm roll (6 m standard 57×26 mm) · **200 dpi** · **384 dots / 48.8 mm** printable |
| Battery / Input | 800 mAh · USB-C 5V / 600 mA |
| Stock App / Profile | `Tiny Print` (`com.frogtosea.tinyPrint`) → TiMini-Print `iprintit` / `x5` profile |
| BLE GATT | Service `0xAE30` → Write `0xAE01` (WNR) · Notify `0xAE02` |
| Wire Framing | `51 78 <CMD> 00 <LEN_LE> <PAYLOAD> <CRC8_SMBUS> FF` (optional `12 51 78` toggle) |
| Line Encoding | `0xBF` 1-bit RLE (fallback to `0xA2` raw LSB-first 48-byte rows) |
| Flow Control | `51 78 AE 01 01 00 10 70 FF` (pause) / `51 78 AE 01 01 00 00 00 FF` (resume) |

---

## Features Built to Eliminate Waste

- **Strip Packer Queue:** Combine multiple small labels, notes, lists, and QR cards onto a single cut with dashed scissor lines and pay the tear-bar feed overhead **once** instead of per item.
- **Live Waste Meter & Quick Tear Presets:** Displays packed length (`mm`), single-print baseline (`mm`), exact paper saved (`%` & `mm`), trimmed whitespace rows, and ink fill. One-tap `Tight (~7mm)`, `Balanced (~9mm)`, and `Easy Tear (~15mm)` presets tune tail paper effortlessly.
- **Interactive List / Checklist Editor:** Add, reorder, edit, and check off items inline, insert bold `# SECTION` headers or `---` rules, switch to bulk paste, choose `☐ / ◯ / — / 1.` styles, tap categorized **Quick-Add** chips (`Grocery`, `Errands`, `Packing`, `Desk / Home`), `Clear done`, or toggle **Hide checked** to avoid reprinting completed items.
- **10 Practical Offline Block Types:** Notes, Checklists (1/2-col), Labels (1/2/3-up & 90° cable flags), Pixel-aligned QR codes (URL, Wi-Fi card, vCard), Code 128B Barcodes, **Calendar / Month Grid & Time-Block Agenda**, **2-Column Table / Spec Cards with auto-sum**, **Dividers & calibrated 0–45 mm Metric Ruler**, **Freehand 1-bit Sketch Pad**, and **Local Image Dithering** (Atkinson, Floyd-Steinberg, Bayer, Sharp threshold).
- **11 Built-in Eco Templates + Custom Library:** Save your own reusable strips offline, filter templates by category, and print `1×–5×` copies in one job.
- **Roll Tracker, History, JSON Backup & GATT Inspector:** Tracks remaining meters on your 6 m roll, lifetime paper saved, local reprint history, full JSON backup export/import, live TX/RX hex log, raw hex sender, 18 mm test print, `Dry Run` simulator animation, and PNG / `.bin` export.

---

## Quick Start

```bash
npm install
npm run dev      # http://localhost:5173 (Web Bluetooth works on localhost & HTTPS)
npm test         # Run Vitest unit tests
npm run build    # Typecheck + production bundle in dist/
```

### Deploy Over HTTPS (for Phone Web Bluetooth)

This repository includes `.github/workflows/pages.yml` for GitHub Pages.
Enable **Settings → Pages → Source: GitHub Actions** and push to `main` to get a free HTTPS URL you can open directly in Chrome on Android (and install as an offline PWA) or Bluefy on iOS.

---

## Troubleshooting & Firmware Variants

If your specific `AW-68` unit pairs but behaves unexpectedly, open **Settings → GATT** in the app:
1. Click **Connect AW-68** (enable **Show all BLE devices** if it advertises a non-standard name).
2. Inspect the discovered service/characteristic UUIDs and test the **Tiny test print (18mm)**.
3. Try switching **Packet prefix** (`51 78` vs `12 51 78`), **Line encoding** (`RLE` vs `Raw`), **LSB-first**, or **BLE chunk / delay** (`63B / 8ms` or `20B / 15ms`).
4. If the printer exposes no writable BLE GATT characteristic at all, your firmware revision may only print over Bluetooth Classic SPP (RFCOMM); desktop tools such as [TiMini-Print](https://github.com/Dejniel/TiMini-Print) cover Classic SPP fallback.

---

## Attribution & License

Protocol constants (`iprintit` → `x5`, `51 78` framing, CRC-8/SMBUS, RLE encoding, and `0xAE` flow control) were referenced from the open-source [Dejniel/TiMini-Print](https://github.com/Dejniel/TiMini-Print) project (Apache-2.0).

MIT License — see source code.
