#!/usr/bin/env node
/* 打包 N轨绘 为 Windows x64 便携目录版（dist/N轨绘-win32-x64/N轨绘.exe）。 */
import { packager } from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

const paths = await packager({
  dir: root,
  out,
  name: 'N轨绘',
  executableName: 'N轨绘',
  platform: 'win32',
  arch: 'x64',
  icon: path.join(root, 'assets', 'icon.ico'),
  appCopyright: '版权所有：Yih亦华',
  appVersion: pkg.version,
  buildVersion: pkg.version,
  overwrite: true,
  asar: true,
  prune: true,
  derefSymlinks: false,
  ignore: [
    /^\/node_modules($|\/)/,
    /^\/dist($|\/)/,
    /^\/tools($|\/)/,
    /^\/tests($|\/)/,
    /^\/scripts($|\/)/,
    /^\/docs($|\/)/,
    /^\/_research($|\/)/,
    /^\/\.npmrc$/,
    /^\/pnpm-lock\.yaml$/,
    /^\/package-lock\.json$/,
    /^\/\.git($|\/)/,
    /^\/\.gitignore$/,
    /^\/README\.md$/,
    /^\/__pycache__($|\/)/,
  ],
  win32metadata: {
    CompanyName: 'Yih亦华',
    FileDescription: 'N轨绘 · N 比例铁路沙盘设计器',
    ProductName: 'N轨绘',
    InternalName: 'N轨绘',
    OriginalFilename: 'N轨绘.exe',
    'requested-execution-level': 'asInvoker',
  },
});
for (const p of paths) {
  try {
    fs.writeFileSync(path.join(p, 'portable.txt'), 'N轨绘 便携版：设置与自动保存保存在本目录 data/ 文件夹中。\r\n删除该文件则改用系统用户数据目录。\r\n', 'utf8');
    const readme = path.join(root, 'README.md');
    if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(p, '使用说明.md'));
    const launcher = path.join(root, 'scripts', 'launcher.bat');
    if (fs.existsSync(launcher)) fs.copyFileSync(launcher, path.join(p, '启动N轨绘.bat'));
    for (const doc of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
      const src = path.join(root, doc);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(p, doc));
    }
    const changelog = path.join(root, 'CHANGELOG.md');
    if (fs.existsSync(changelog)) fs.copyFileSync(changelog, path.join(p, 'CHANGELOG.md'));
    const docs = path.join(root, 'docs');
    if (fs.existsSync(docs)) fs.cpSync(docs, path.join(p, 'docs'), { recursive: true });
  } catch (err) {
    console.warn('post-package copy failed:', err.message);
  }
}
console.log('packaged:', paths);
