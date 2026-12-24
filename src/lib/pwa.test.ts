// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const publicDir = path.join(root, 'public');

function pngSize(file: string): { width: number; height: number } {
  const bytes = fs.readFileSync(file);
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('mobile / PWA shell', () => {
  it('ships a valid installable web manifest with existing icons', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8'),
    ) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.name).toContain('星弦');
    expect(manifest.short_name).toBe('星弦');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of manifest.icons) {
      const file = path.join(publicDir, icon.src.replace(/^\.\//, ''));
      expect(fs.existsSync(file), icon.src).toBe(true);
    }
    expect(pngSize(path.join(publicDir, 'icons/icon-192.png'))).toEqual({ width: 192, height: 192 });
    expect(pngSize(path.join(publicDir, 'icons/icon-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(path.join(publicDir, 'icons/icon-maskable-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(path.join(publicDir, 'icons/apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
  });

  it('declares mobile viewport/safe-area metadata and links the manifest', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('apple-mobile-web-app-capable');
  });

  it('registers the service worker in production only and precaches the shell', () => {
    const main = fs.readFileSync(path.join(root, 'src/main.tsx'), 'utf8');
    expect(main).toContain('import.meta.env.PROD');
    expect(main).toContain("navigator.serviceWorker.register");
    expect(main).toContain("new URL('sw.js', document.baseURI)");
    const sw = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    expect(sw).toContain('starlight-shell-');
    expect(sw).toContain("addEventListener('fetch'");
    expect(sw).toContain('request.mode === \'navigate\'');
    expect(sw).toContain('assets/');
    expect(sw).toContain('sounds/');
  });

  it('binds dev and preview servers for phone access on the local network', () => {
    const vite = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
    expect(vite).toContain("host: '0.0.0.0'");
    expect(vite).toContain('port: 5173');
    expect(vite).toContain('port: 4173');
  });
});
