#!/usr/bin/env node
/**
 * Builds store-ready Chrome and Firefox Manifest V3 ZIP packages into dist/.
 * Zero external dependencies — uses Node's built-in zlib module.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

const INCLUDE_PATHS = [
  "icons",
  "src",
  "LICENSE",
  "NOTICE",
  "PRIVACY.md",
];

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed deterministic timestamp (2026-01-01 00:00:00) for reproducible zips
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name.replace(/\\/g, "/"), "utf8");
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const deflated = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawBuf;
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function collectFiles(relPath, out = []) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return out;
  const stat = fs.statSync(full);
  if (stat.isDirectory()) {
    const children = fs.readdirSync(full).sort();
    for (const child of children) {
      if (child === ".DS_Store") continue;
      collectFiles(path.join(relPath, child), out);
    }
  } else {
    out.push({
      name: relPath.replace(/\\/g, "/"),
      data: fs.readFileSync(full),
    });
  }
  return out;
}

function buildFirefoxManifest(chromeManifest) {
  const firefox = structuredClone(chromeManifest);
  firefox.background = {
    scripts: [chromeManifest.background.service_worker],
  };
  firefox.browser_specific_settings = {
    gecko: {
      id: "yt-declutter@navindu01.github.io",
      strict_min_version: "121.0",
      data_collection_permissions: {
        required: ["none"],
      },
    },
  };
  return firefox;
}

function main() {
  const manifestPath = path.join(ROOT, "manifest.json");
  const chromeManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const version = chromeManifest.version;

  fs.mkdirSync(DIST, { recursive: true });

  const sharedFiles = [];
  for (const p of INCLUDE_PATHS) {
    collectFiles(p, sharedFiles);
  }

  // 1. Chrome / Chromium / Brave / Edge package
  const chromeEntries = [
    { name: "manifest.json", data: Buffer.from(JSON.stringify(chromeManifest, null, 2) + "\n", "utf8") },
    ...sharedFiles,
  ];
  const chromeOut = path.join(DIST, `yt-declutter-chrome-v${version}.zip`);
  fs.writeFileSync(chromeOut, createZipBuffer(chromeEntries));

  // 2. Firefox MV3 package (AMO-ready)
  const firefoxManifest = buildFirefoxManifest(chromeManifest);
  const firefoxEntries = [
    { name: "manifest.json", data: Buffer.from(JSON.stringify(firefoxManifest, null, 2) + "\n", "utf8") },
    ...sharedFiles,
  ];
  const firefoxOut = path.join(DIST, `yt-declutter-firefox-v${version}.zip`);
  fs.writeFileSync(firefoxOut, createZipBuffer(firefoxEntries));

  console.log(`Built ${path.relative(ROOT, chromeOut)} (${fs.statSync(chromeOut).size} bytes)`);
  console.log(`Built ${path.relative(ROOT, firefoxOut)} (${fs.statSync(firefoxOut).size} bytes)`);
}

main();
