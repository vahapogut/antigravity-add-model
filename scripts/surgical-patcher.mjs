#!/usr/bin/env node
/**
 * Antigravity add Model — Parcheador Quirúrgico, Idempotente y Compatible con Actualizaciones NSIS
 *
 * Inspirado en el método de antigravity-es:
 *  - Cero backups ni carpetas temporales persistentes dentro de resources/ (evita MAX_PATH en NSIS).
 *  - Preserva byte-a-byte app.asar.unpacked, symlinks y cualquier otro parche (p. ej. antigravity-es).
 *  - No modifica language_server.exe por defecto (respeta firma Authenticode en Windows v2.38+).
 *
 * Uso:
 *   node scripts/surgical-patcher.mjs install   [--target <app.asar>] [--skip-process-check]
 *   node scripts/surgical-patcher.mjs uninstall [--target <app.asar>] [--skip-process-check]
 *   node scripts/surgical-patcher.mjs restore   [--target <app.asar>] [--skip-process-check]
 *   node scripts/surgical-patcher.mjs check     [--target <app.asar>]
 *   node scripts/surgical-patcher.mjs status    [--target <app.asar>]
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchAsarSurgical, readAsarFile } from './asar-surgical.mjs';
import { hasAddModelPatch, planRuntimePatch, stripAddModelPatch } from './runtime-patch.mjs';
import { REQUIRED_BUILD_FILES } from './deploy.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const DEFAULT_APP_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  'Antigravity',
);
const DEFAULT_ASAR_PATH = path.join(DEFAULT_APP_DIR, 'resources', 'app.asar');
const DEFAULT_BACKUPS_DIR = path.join(PROJECT_ROOT, 'backups');
const DEFAULT_DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const USER_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity');

export function parsePatcherArgs(argv) {
  const command = argv[2] || 'status';
  const opts = {
    target: DEFAULT_ASAR_PATH,
    backupsDir: DEFAULT_BACKUPS_DIR,
    distDir: DEFAULT_DIST_DIR,
    skipProcessCheck: false,
    seedDefaults: true,
  };
  for (let i = 3; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) opts.target = path.resolve(argv[++i]);
    else if (arg === '--backup-dir' && argv[i + 1]) opts.backupsDir = path.resolve(argv[++i]);
    else if (arg === '--dist' && argv[i + 1]) opts.distDir = path.resolve(argv[++i]);
    else if (arg === '--skip-process-check') opts.skipProcessCheck = true;
    else if (arg === '--no-seed-defaults') opts.seedDefaults = false;
  }
  return { command, opts };
}

function isAntigravityRunning() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return /Antigravity\.exe/i.test(out);
  } catch {
    return false;
  }
}

export function readAppVersion(asarPath) {
  try {
    const verFile = path.join(path.dirname(asarPath), '..', 'version');
    if (fs.existsSync(verFile)) return fs.readFileSync(verFile, 'utf8').trim();
  } catch {
    // Continuar con package.json
  }
  try {
    const pkg = JSON.parse(readAsarFile(asarPath, 'package.json').toString('utf8'));
    if (pkg?.version) return String(pkg.version);
  } catch {
    // Ignorar
  }
  return 'unknown';
}

export function inspectPatchState(asarPath) {
  try {
    const main = readAsarFile(asarPath, 'dist/main.js').toString('utf8');
    const ls = readAsarFile(asarPath, 'dist/languageServer.js').toString('utf8');
    const preload = readAsarFile(asarPath, 'dist/preload.js').toString('utf8');
    const addModel = hasAddModelPatch(main) && hasAddModelPatch(ls) && hasAddModelPatch(preload);
    const antigravityEs = main.includes('/* AGY-ES-START */') || preload.includes('/* AGY-ES-START */');
    return { addModel, antigravityEs };
  } catch {
    return { addModel: false, antigravityEs: false };
  }
}

function timestampSlug() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function cleanupLegacyResourceResidue(resourcesDir) {
  const removed = [];
  if (!fs.existsSync(resourcesDir)) return removed;
  for (const name of fs.readdirSync(resourcesDir)) {
    if (name === '.antigravity-model-patch' || name.startsWith('.antigravity-patch-')) {
      const target = path.join(resourcesDir, name);
      try {
        const longPath = process.platform === 'win32' && !target.startsWith('\\\\?\\') ? `\\\\?\\${target}` : target;
        fs.rmSync(longPath, { recursive: true, force: true });
        removed.push(name);
      } catch {
        // No bloquear la instalación si otro proceso retiene un residuo antiguo
      }
    }
  }
  return removed;
}

function validateBuildFiles(distDir) {
  for (const rel of REQUIRED_BUILD_FILES) {
    const full = path.join(distDir, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      throw new Error(`Falta el archivo compilado ${full}. Ejecuta "npm run build" primero.`);
    }
  }
}

function checkProxyHealth() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: 50999, path: '/health', timeout: 1500 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve({ ok: res.statusCode === 200, data: JSON.parse(data) });
        } catch {
          resolve({ ok: false });
        }
      });
    });
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false });
    });
  });
}

function countConfiguredModels() {
  const file = path.join(USER_DATA_DIR, 'custom_models.json');
  if (!fs.existsSync(file)) return { exists: false, total: 0, enabled: 0 };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.models) ? parsed.models : [];
    const enabled = list.filter((m) => m && m.enabled !== false).length;
    return { exists: true, total: list.length, enabled };
  } catch {
    return { exists: true, total: -1, enabled: 0 };
  }
}

export function buildDefaultCustomModels() {
  const ollamaUrl = 'http://localhost:11434/v1/chat/completions';
  const opencodeUrl = 'https://opencode.ai/inference/openai/v1/chat/completions';
  const ollamaModels = [
    {
      name: 'models/ollama/gemma4:latest',
      displayName: 'Google: Gemma 4 e4b (Local)',
      externalModelName: 'gemma4:latest',
      description: 'Gemma 4 local en Ollama · 128K contexto · Visión · Razonamiento',
      specialty: 'general',
      contextWindow: 131072,
      maxOutputTokens: 8192,
      supportsVision: true,
      supportsThinking: true,
    },
    {
      name: 'models/ollama/qwen2.5-coder:14b',
      displayName: 'Qwen 2.5 Coder 14B (Local)',
      externalModelName: 'qwen2.5-coder:14b',
      description: 'Qwen 2.5 Coder 14B local en Ollama · 128K contexto · Código y arquitectura',
      specialty: 'codigo',
      contextWindow: 131072,
      maxOutputTokens: 8192,
      supportsVision: false,
      supportsThinking: true,
    },
    {
      name: 'models/ollama/qwen2.5-coder:7b',
      displayName: 'Qwen 2.5 Coder 7B (Local)',
      externalModelName: 'qwen2.5-coder:7b',
      description: 'Qwen 2.5 Coder 7B local en Ollama · 128K contexto · Respuesta rápida',
      specialty: 'rapido',
      contextWindow: 131072,
      maxOutputTokens: 8192,
      supportsVision: false,
      supportsThinking: false,
    },
  ].map((item) => ({
    provider: 'ollama',
    apiUrl: ollamaUrl,
    apiKey: '',
    apiFormat: 'openai',
    allowUnauthorized: false,
    rawUrl: false,
    enabled: true,
    fallbackModels: [],
    encrypted: false,
    ...item,
  }));

  const opencodeDefs = [
    ['big-pickle', 'OpenCode: Big Pickle', 'razonamiento', 200000, 16384, false, true],
    ['deepseek-v4.1-flash-free', 'OpenCode: DeepSeek V4.1 Flash (Free)', 'rapido', 131072, 16384, true, true],
    ['flint-v1.1-free', 'OpenCode: Flint v1.1 (Free)', 'razonamiento', 262144, 16384, false, true],
    ['hy4-flash-free', 'OpenCode: HY4 Flash (Free)', 'rapido', 131072, 16384, false, false],
    ['iceman-free', 'OpenCode: Iceman (Free)', 'codigo', 131072, 16384, false, true],
    ['mimo-v2.6-flash-free', 'OpenCode: MiMo v2.6 Flash (Free)', 'rapido', 131072, 16384, false, true],
    ['muse-ember-1.1-free', 'OpenCode: Muse Ember 1.1 (Free)', 'general', 131072, 16384, false, false],
    ['nemotron-3.5-lightning-free', 'OpenCode: Nemotron 3.5 Lightning (Free)', 'rapido', 131072, 16384, false, true],
    ['nemotron-3.5-super-vl-free', 'OpenCode: Nemotron 3.5 Super VL (Free)', 'contexto', 262144, 16384, true, true],
    ['seaglass-alpha-free', 'OpenCode: Seaglass Alpha (Free)', 'general', 131072, 16384, false, true],
    ['subq-savant-1.4-free', 'OpenCode: SubQ Savant 1.4 (Free)', 'razonamiento', 131072, 16384, false, true],
    ['tidepool-alpha-free', 'OpenCode: Tidepool Alpha (Free)', 'general', 131072, 16384, false, true],
  ];

  const opencodeModels = opencodeDefs.map(
    ([id, displayName, specialty, contextWindow, maxOutputTokens, supportsVision, supportsThinking]) => ({
      provider: 'opencode',
      apiUrl: opencodeUrl,
      apiKey: '',
      apiFormat: 'openai',
      name: `models/opencode/${id}`,
      externalModelName: id,
      displayName,
      description: `OpenCode (${id}) · ${Math.round(contextWindow / 1024)}K contexto${supportsVision ? ' · Visión' : ''}${supportsThinking ? ' · Razonamiento' : ''}`,
      specialty,
      allowUnauthorized: false,
      rawUrl: false,
      enabled: true,
      fallbackModels: [],
      encrypted: false,
      contextWindow,
      maxOutputTokens,
      supportsVision,
      supportsThinking,
    }),
  );

  return { models: [...ollamaModels, ...opencodeModels] };
}

export function ensureDefaultCustomModelsFile(dataDir = USER_DATA_DIR) {
  const file = path.join(dataDir, 'custom_models.json');
  if (fs.existsSync(file)) return { created: false, file };
  fs.mkdirSync(dataDir, { recursive: true });
  const payload = buildDefaultCustomModels();
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { created: true, file, count: payload.models.length };
}

export function runCheck(opts) {
  if (!fs.existsSync(opts.target)) throw new Error(`No se encontró app.asar en: ${opts.target}`);
  validateBuildFiles(opts.distDir);
  const version = readAppVersion(opts.target);
  const state = inspectPatchState(opts.target);
  const runtimePatch = planRuntimePatch(
    (name) => stripAddModelPatch(readAsarFile(opts.target, name)),
    (name) => fs.readFileSync(path.join(opts.distDir, name)),
  );
  return { version, state, patchedFiles: [...runtimePatch.keys()] };
}

export function runInstall(opts) {
  console.log('============================================================');
  console.log('  Antigravity add Model — Instalador Quirúrgico (v2.39+)');
  console.log('============================================================\n');

  if (!fs.existsSync(opts.target)) {
    throw new Error(`No se encontró app.asar en: ${opts.target}`);
  }
  if (!opts.skipProcessCheck && isAntigravityRunning()) {
    console.error('[ERROR] Antigravity.exe está en ejecución.');
    console.error('        Cierra completamente Antigravity (también en la bandeja del sistema) y vuelve a intentar.');
    process.exit(2);
  }

  console.log('[1/6] Verificando build compilado y compatibilidad del runtime...');
  validateBuildFiles(opts.distDir);
  const version = readAppVersion(opts.target);
  const state = inspectPatchState(opts.target);
  console.log(`      Versión detectada      : ${version}`);
  console.log(`      Add Models previo      : ${state.addModel ? 'Sí (actualización idempotente)' : 'No'}`);
  console.log(`      antigravity-es detect. : ${state.antigravityEs ? 'Sí (se preservará intacto)' : 'No'}`);

  console.log('[2/6] Creando respaldo plano externo en backups/ (fuera de resources/)...');
  fs.mkdirSync(opts.backupsDir, { recursive: true });
  const backupPath = path.join(opts.backupsDir, `app.asar.v${version}.${timestampSlug()}.bak`);
  fs.copyFileSync(opts.target, backupPath);
  console.log(`      Respaldo guardado: ${backupPath}`);

  const cleanBackupPath = path.join(opts.backupsDir, `app.asar.v${version}.original.bak`);
  if (!state.addModel && !fs.existsSync(cleanBackupPath)) {
    fs.copyFileSync(opts.target, cleanBackupPath);
    console.log(`      Respaldo original de referencia: ${cleanBackupPath}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-add-model-'));
  const repackedPath = path.join(tmpDir, 'app.asar.new');

  try {
    console.log('[3/6] Generando hooks idempotentes (preservando antigravity-es y otros parches)...');
    const runtimePatch = planRuntimePatch(
      (name) => stripAddModelPatch(readAsarFile(opts.target, name)),
      (name) => fs.readFileSync(path.join(opts.distDir, name)),
    );

    console.log('[4/6] Validando sintaxis JavaScript con node --check...');
    for (const [rel, buf] of runtimePatch.entries()) {
      const checkPath = path.join(tmpDir, path.basename(rel));
      fs.writeFileSync(checkPath, buf);
      execFileSync(process.execPath, ['--check', checkPath], { stdio: 'pipe' });
    }

    const replacements = new Map(runtimePatch);
    for (const rel of REQUIRED_BUILD_FILES) {
      replacements.set(`dist/modelPatch/${rel}`, fs.readFileSync(path.join(opts.distDir, rel)));
    }

    console.log('[5/6] Reempaquetando app.asar quirúrgicamente (sin tocar app.asar.unpacked)...');
    patchAsarSurgical(
      opts.target,
      repackedPath,
      replacements,
      (rel) => rel === 'antigravity-proxy.json' || rel === 'dist/modelPatch' || rel.startsWith('dist/modelPatch/'),
    );

    fs.copyFileSync(repackedPath, opts.target);

    const cleaned = cleanupLegacyResourceResidue(path.dirname(opts.target));
    if (cleaned.length > 0) {
      console.log(`      Limpiados residuos antiguos en resources/: ${cleaned.join(', ')}`);
    }

    console.log('[6/6] Verificando configuración de modelos por defecto (Ollama + OpenCode)...');
    if (opts.seedDefaults) {
      const seeded = ensureDefaultCustomModelsFile();
      if (seeded.created) {
        console.log(`      Creado custom_models.json con ${seeded.count} modelos por defecto (3 Ollama + 12 OpenCode).`);
      } else {
        console.log(`      Se conservó custom_models.json existente: ${seeded.file}`);
      }
    }

    console.log('\n[OK] ¡Antigravity add Model instalado correctamente!');
    console.log('     Sin residuos en resources/ — las futuras actualizaciones de Antigravity correrán sin bloqueos.');
    console.log('     Ya puedes abrir Antigravity.');
    return { version, backupPath, cleanBackupPath, cleaned };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function runUninstall(opts) {
  console.log('============================================================');
  console.log('  Antigravity add Model — Desinstalación Quirúrgica');
  console.log('============================================================\n');

  if (!fs.existsSync(opts.target)) throw new Error(`No se encontró app.asar en: ${opts.target}`);
  if (!opts.skipProcessCheck && isAntigravityRunning()) {
    console.error('[ERROR] Antigravity.exe está en ejecución. Ciérralo antes de desinstalar.');
    process.exit(2);
  }

  const state = inspectPatchState(opts.target);
  if (!state.addModel) {
    console.log('[INFO] Add Models no está instalado en este app.asar. No se hicieron cambios.');
    return { removed: false };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-add-model-uninstall-'));
  const repackedPath = path.join(tmpDir, 'app.asar.clean');
  try {
    const replacements = new Map([
      ['dist/main.js', stripAddModelPatch(readAsarFile(opts.target, 'dist/main.js'))],
      ['dist/languageServer.js', stripAddModelPatch(readAsarFile(opts.target, 'dist/languageServer.js'))],
      ['dist/preload.js', stripAddModelPatch(readAsarFile(opts.target, 'dist/preload.js'))],
    ]);
    for (const [rel, buf] of replacements.entries()) {
      const checkPath = path.join(tmpDir, path.basename(rel));
      fs.writeFileSync(checkPath, buf);
      execFileSync(process.execPath, ['--check', checkPath], { stdio: 'pipe' });
    }
    patchAsarSurgical(
      opts.target,
      repackedPath,
      replacements,
      (rel) => rel === 'antigravity-proxy.json' || rel === 'dist/modelPatch' || rel.startsWith('dist/modelPatch/'),
    );
    fs.copyFileSync(repackedPath, opts.target);
    cleanupLegacyResourceResidue(path.dirname(opts.target));
    console.log('[OK] Parche de Add Models removido limpiamente.');
    if (state.antigravityEs) {
      console.log('     El parche de antigravity-es se conservó intacto.');
    }
    return { removed: true };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function runRestore(opts) {
  console.log('============================================================');
  console.log('  Antigravity add Model — Restaurar app.asar Original');
  console.log('============================================================\n');

  if (!opts.skipProcessCheck && isAntigravityRunning()) {
    console.error('[ERROR] Antigravity.exe está en ejecución. Ciérralo antes de restaurar.');
    process.exit(2);
  }
  if (!fs.existsSync(opts.backupsDir)) {
    throw new Error(`No existe la carpeta de respaldos: ${opts.backupsDir}`);
  }
  const version = readAppVersion(opts.target);
  const preferredOriginal = path.join(opts.backupsDir, `app.asar.v${version}.original.bak`);
  let sourceBackup = fs.existsSync(preferredOriginal) ? preferredOriginal : null;
  if (!sourceBackup) {
    const files = fs
      .readdirSync(opts.backupsDir)
      .filter((f) => f.endsWith('.bak'))
      .map((f) => ({ full: path.join(opts.backupsDir, f), mtime: fs.statSync(path.join(opts.backupsDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (files.length > 0) sourceBackup = files[0].full;
  }
  if (!sourceBackup) throw new Error('No se encontró ningún respaldo (.bak) para restaurar.');
  fs.copyFileSync(sourceBackup, opts.target);
  cleanupLegacyResourceResidue(path.dirname(opts.target));
  console.log(`[OK] Restaurado correctamente desde:\n     ${sourceBackup}`);
  return { sourceBackup };
}

export async function runStatus(opts) {
  const exists = fs.existsSync(opts.target);
  const version = exists ? readAppVersion(opts.target) : 'N/A';
  const running = isAntigravityRunning();
  const state = exists ? inspectPatchState(opts.target) : { addModel: false, antigravityEs: false };
  const backups = fs.existsSync(opts.backupsDir)
    ? fs.readdirSync(opts.backupsDir).filter((f) => f.endsWith('.bak'))
    : [];
  const resourcesDir = path.dirname(opts.target);
  const residues = fs.existsSync(resourcesDir)
    ? fs.readdirSync(resourcesDir).filter((n) => n === '.antigravity-model-patch' || n.startsWith('.antigravity-patch-'))
    : [];
  const proxy = await checkProxyHealth();
  const models = countConfiguredModels();

  console.log('============================================================');
  console.log('  Antigravity add Model — Estado del Sistema');
  console.log('============================================================');
  console.log(`  app.asar objetivo   : ${opts.target}`);
  console.log(`  Existe              : ${exists ? 'Sí' : 'No'}`);
  console.log(`  Versión Antigravity : ${version}`);
  console.log(`  Antigravity activo  : ${running ? 'Sí (ciérralo para instalar/restaurar)' : 'No (listo para parchear)'}`);
  console.log(`  Add Models activo   : ${state.addModel ? 'Sí' : 'No'}`);
  console.log(`  antigravity-es      : ${state.antigravityEs ? 'Activo (compatible)' : 'No detectado'}`);
  console.log(`  Proxy local (50999) : ${proxy.ok ? 'En línea (OK)' : 'Detenido'}`);
  console.log(
    `  custom_models.json  : ${!models.exists ? 'No creado aún' : models.total < 0 ? 'JSON inválido' : `${models.enabled}/${models.total} habilitados`}`,
  );
  console.log(`  Respaldos (.bak)    : ${backups.length} (en ${opts.backupsDir})`);
  console.log(
    `  Residuos resources/ : ${residues.length === 0 ? 'Ninguno (listo para actualizaciones NSIS)' : residues.join(', ')}`,
  );
  console.log('============================================================');
}

async function main() {
  const { command, opts } = parsePatcherArgs(process.argv);
  if (command === 'install') runInstall(opts);
  else if (command === 'uninstall') runUninstall(opts);
  else if (command === 'restore') runRestore(opts);
  else if (command === 'check') {
    const res = runCheck(opts);
    console.log(`[OK] Compatible con Antigravity ${res.version} (${res.patchedFiles.join(', ')})`);
  } else if (command === 'status') await runStatus(opts);
  else {
    console.error(`Comando desconocido: ${command}. Usa: install | uninstall | restore | check | status`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('\n[ERROR]', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
