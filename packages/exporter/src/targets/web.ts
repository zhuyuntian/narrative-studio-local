/**
 * Web / 云平台目标适配器：
 * - web-static：纯静态包，可直接上传 itch.io / Cloudflare Pages / Vercel / Nginx
 * - web-server：自托管部署包，附带可编辑 config.js、Nginx 与 Docker 模板
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CompiledExport } from '../compile.ts';
import type { ExportOptions, ExportReport } from '../types.ts';
import { createZipFromDir } from '../zip.ts';
import { assemblePlayerWebDir, dirSizeBytes, writeRemoteMediaManifest } from './web-common.ts';

function writeServerTemplates(outDir: string, title: string): void {
  writeFileSync(
    join(outDir, 'nginx.conf.example'),
    [
      'server {',
      '  listen 80;',
      '  server_name _;',
      '  root /usr/share/nginx/html;',
      '  index index.html;',
      '',
      '  location / {',
      '    try_files $uri $uri/ /index.html;',
      '  }',
      '',
      '  location = /config.js {',
      '    add_header Cache-Control "no-cache";',
      '  }',
      '',
      '  location = /bundle.json {',
      '    add_header Cache-Control "no-cache";',
      '  }',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, 'Dockerfile'),
    [
      'FROM nginx:alpine',
      'COPY . /usr/share/nginx/html',
      'COPY nginx.conf.example /etc/nginx/conf.d/default.conf',
      'EXPOSE 80',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, 'docker-compose.yml'),
    [
      'services:',
      '  game:',
      '    build: .',
      '    ports:',
      '      - "8080:80"',
      '    restart: unless-stopped',
      '',
    ].join('\n'),
    'utf8',
  );

  writeFileSync(
    join(outDir, '部署说明.md'),
    [
      `# ${title} · Web 自托管部署说明`,
      '',
      '## 1. Docker 一键启动',
      '',
      '```bash',
      'docker compose up -d --build',
      '```',
      '',
      '启动后访问 `http://服务器IP:8080/`。',
      '',
      '## 2. Nginx / 静态托管',
      '',
      '将本目录所有文件放入站点根目录即可；参考 `nginx.conf.example`。',
      '',
      '## 3. 修改在线素材地址',
      '',
      '直接编辑 `config.js` 中的 `mediaBase`，刷新浏览器即可生效，无需重新打包。',
      '',
    ].join('\n'),
    'utf8',
  );
}

function writeStaticGuide(outDir: string, title: string): void {
  writeFileSync(
    join(outDir, '发布说明.md'),
    [
      `# ${title} · Web 静态包发布说明`,
      '',
      '本目录为纯静态网页游戏包，可直接部署到以下平台：',
      '- **itch.io**：直接上传同级 `.zip` 压缩包，勾选 "This file will be played in the browser"。',
      '- **Cloudflare Pages / Vercel / Netlify / GitHub Pages**：直接拖入或发布本目录。',
      '- **本地预览**：在当前目录运行任意静态服务（如 `npx serve .` 或 `python -m http.server 8080`），浏览器打开即可游玩。',
      '',
      '如需在部署后调整在线素材地址，可直接编辑 `config.js` 中的 `mediaBase`。',
      '',
    ].join('\n'),
    'utf8',
  );
}

export function exportWeb(compiled: CompiledExport, options: ExportOptions): ExportReport {
  const { outDir } = options;

  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  assemblePlayerWebDir(compiled, outDir, options.playerDistDir, options.gameServer, options.projectDir);
  const remoteManifestFile = writeRemoteMediaManifest(compiled, outDir);

  if (options.target === 'web-server') {
    writeServerTemplates(outDir, compiled.exportBundle.meta.name);
  } else {
    writeStaticGuide(outDir, compiled.exportBundle.meta.name);
  }

  const totalBytes = dirSizeBytes(outDir);
  let zipPath: string | undefined;
  if (options.zip) {
    zipPath = `${outDir}.zip`;
    createZipFromDir(outDir, zipPath);
  }

  const remoteFiles = Object.values(compiled.exportBundle.media.entries).filter(
    (e) => e.delivery === 'remote' && e.status !== 'placeholder',
  ).length;

  return {
    target: options.target,
    outDir,
    ...(zipPath ? { zipPath } : {}),
    contentHash: compiled.exportBundle.contentHash,
    title: compiled.exportBundle.meta.name,
    version: compiled.exportBundle.meta.version,
    mediaMode: compiled.exportBundle.media.mode,
    bundledFiles: compiled.filesToBundle.length,
    remoteFiles,
    ...(remoteManifestFile ? { remoteManifestFile } : {}),
    placeholderAssets: compiled.placeholderAssets,
    missingFiles: compiled.missingFiles,
    totalBytes,
    warnings: compiled.warnings,
  };
}
