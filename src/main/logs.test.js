'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_LOG_BYTES, flattenLog4j, takeLogLines, sanitizeLog, shareLog, diagnoseCrash } = require('./logs');

test('partial log lines and unfinished XML remain bounded', () => {
  for (const id of ['game', 'output']) {
    const state = { pending: '' };
    for (let i = 0; i < 20; i++) takeLogLines(state, id, '<log4j:Event>' + 'x'.repeat(128 * 1024));
    assert.ok(state.pending.length <= MAX_LOG_BYTES);
  }
});

test('complete text lines and XML messages are emitted without losing the remainder', () => {
  const state = { pending: '' };
  assert.equal(takeLogLines(state, 'game', 'one\npar'), 'one\n');
  assert.equal(state.pending, 'par');
  assert.equal(takeLogLines(state, 'game', 'tial\n'), 'partial\n');
  const xml = { pending: '' };
  assert.equal(takeLogLines(xml, 'output', '<log4j:Event level="INFO"><log4j:Message><![CDATA[hello'), '');
  assert.equal(takeLogLines(xml, 'output', ']]></log4j:Message></log4j:Event>tail'), '[main/INFO]: hello\n');
  assert.equal(xml.pending, 'tail');
});

test('flattenLog4j preserves Throwable stack traces and handles truncated heads linearly', () => {
  const withStack = '<log4j:Event logger="net.mc" level="ERROR"><log4j:Message><![CDATA[Boom]]></log4j:Message><log4j:Throwable><![CDATA[java.lang.NPE\n\tat Foo.bar(Foo.java:1)]]></log4j:Throwable></log4j:Event>';
  assert.equal(flattenLog4j(withStack), '[net.mc/ERROR]: Boom\njava.lang.NPE\n\tat Foo.bar(Foo.java:1)');
  const truncated = '<log4j:Message><![CDATA[partial]]></log4j:Message></log4j:Event>';
  assert.equal(flattenLog4j(truncated), 'partial');
  const mixed = `${truncated}<log4j:Event logger="a" level="INFO"><log4j:Message><![CDATA[next]]></log4j:Message></log4j:Event>`;
  assert.equal(flattenLog4j(mixed), 'partial\n[a/INFO]: next');
  const start = Date.now();
  flattenLog4j('<log4j:Event level="INFO"><log4j:Message><![CDATA[hi]]></log4j:Message>' + 'a'.repeat(100000));
  assert.ok(Date.now() - start < 200);
});

test('takeLogLines flushes plain lines before open XML tags and avoids freezing on >64KB unclosed XML', () => {
  const s = { pending: '' };
  assert.equal(takeLogLines(s, 'output', 'boot line\n<log4j:Event level="INFO">'), 'boot line\n');
  assert.equal(s.pending, '<log4j:Event level="INFO">');

  const unclosed = { pending: '' };
  const big = '<log4j:Event level="INFO">' + 'x'.repeat(70 * 1024) + '\n';
  const out = takeLogLines(unclosed, 'output', big);
  assert.ok(out.length > 0);
  assert.equal(unclosed.pending, '');
});

test('shareLog uploads bounded log text to mclo.gs and validates returned URL', async () => {
  await assert.rejects(() => shareLog('   \n  ', async () => { throw new Error('should not fetch'); }), /Лог пуст/);

  let seenUrl = '';
  let seenBody = '';
  const ok = await shareLog('[12:00:00] [main/INFO]: hello world', async (url, init) => {
    seenUrl = url;
    seenBody = String(init.body);
    return Response.json({ success: true, id: 'AbCd123', url: 'https://mclo.gs/AbCd123' });
  });
  assert.equal(seenUrl, 'https://api.mclo.gs/1/log');
  assert.ok(seenBody.includes('content='));
  assert.equal(ok.url, 'https://mclo.gs/AbCd123');

  await assert.rejects(
    () => shareLog('line', async () => Response.json({ success: true, url: 'https://evil.example/x' })),
    /некорректную ссылку/,
  );
  await assert.rejects(
    () => shareLog('line', async () => Response.json({ success: false, error: 'Too large' }, { status: 413 })),
    /mclo\.gs: Too large/,
  );
});

test('diagnoseCrash identifies OOM, Fabric dependencies, conflicts, Mixin, entrypoints, suspected mods, and GPU crashes', () => {
  const installedMods = [
    { id: 'sodium', name: 'Sodium', file: 'sodium-0.9.jar', enabled: true, builtin: false },
    { id: 'iris', name: 'Iris Shaders', file: 'iris-1.8.jar', enabled: true, builtin: false },
    { id: 'builtin_mod', name: 'BuiltIn', file: 'builtin.jar', enabled: true, builtin: true },
    { id: 'disabled_mod', name: 'Disabled', file: 'disabled.jar', enabled: false, builtin: false },
  ];

  // OOM
  const oom = diagnoseCrash({ tail: 'java.lang.OutOfMemoryError: Java heap space', installedMods });
  assert.match(oom.message, /памяти/i);
  assert.equal(oom.culprit, null);

  // Minecraft version incompatibility
  const mcMismatch = diagnoseCrash({
    tail: " - Mod 'Sodium' (sodium) 0.9 requires version 1.21.4 of 'Minecraft' (minecraft), but only the wrong version is present: 26.3!",
    installedMods,
  });
  assert.match(mcMismatch.message, /Sodium.*несовместим/i);
  assert.equal(mcMismatch.culprit?.file, 'sodium-0.9.jar');

  // Missing dependency
  const missingDep = diagnoseCrash({
    tail: " - Mod 'Iris Shaders' (iris) 1.8 requires version 0.6 or later of mod 'Fabric API' (fabric-api), which is missing!",
    installedMods,
  });
  assert.match(missingDep.message, /Iris Shaders.*требует Fabric API \(0\.6\+\)/i);
  assert.equal(missingDep.culprit?.file, 'iris-1.8.jar');

  // Conflict
  const conflict = diagnoseCrash({
    tail: " - Mod 'Iris Shaders' (iris) 1.8 conflicts with any version of mod 'OptiFabric' (optifabric), which is present!",
    installedMods,
  });
  assert.match(conflict.message, /Iris Shaders.*конфликтует.*OptiFabric/i);
  assert.equal(conflict.culprit?.file, 'iris-1.8.jar');

  // Entrypoint error
  const entry = diagnoseCrash({
    crashText: "java.lang.RuntimeException: Could not execute entrypoint stage 'client' due to errors, provided by 'sodium'!",
    installedMods,
  });
  assert.match(entry.message, /Ошибка запуска.*Sodium/i);
  assert.equal(entry.culprit?.file, 'sodium-0.9.jar');

  // Mixin apply failure
  const mixin = diagnoseCrash({
    crashText: 'org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: Mixin apply for mod iris failed',
    installedMods,
  });
  assert.match(mixin.message, /Mixin.*Iris Shaders/i);
  assert.equal(mixin.culprit?.file, 'iris-1.8.jar');

  // Suspected Mods skips core Fabric/Minecraft entries and ignores disabled/builtin culprits
  const suspected = diagnoseCrash({
    crashText: 'Suspected Mods: Minecraft (minecraft), Fabric Loader (fabricloader), Sodium (sodium)',
    installedMods,
  });
  assert.match(suspected.message, /Sodium/);
  assert.equal(suspected.culprit?.file, 'sodium-0.9.jar');

  const builtinOnly = diagnoseCrash({
    crashText: "Could not execute entrypoint stage 'main' due to errors, provided by 'builtin_mod'",
    installedMods,
  });
  assert.match(builtinOnly.message, /builtin_mod/);
  assert.equal(builtinOnly.culprit, null);

  // OpenGL / GPU driver crash
  const gpu = diagnoseCrash({
    tail: 'GLFW error 65542: WGL: The driver does not appear to support OpenGL',
    installedMods,
  });
  assert.match(gpu.message, /OpenGL/i);
  assert.equal(gpu.culprit, null);

  // Unrecognized log returns null
  assert.equal(diagnoseCrash({ tail: '[12:00:00] [main/INFO]: Normal line', installedMods }), null);
});

test('shareLog enforces UTF-8 byte limit on Cyrillic/emoji and redacts home paths and auth tokens', async () => {
  const scrubbed = sanitizeLog(
    'started C:\\Users\\Alice\\AppData\\javaw.exe --accessToken secret123 Bearer tok.abc.def\nAuthorization: Basic Zm9v\nAuthorization: failed\n[12:00:01] [main/ERROR]: Boom',
    'C:\\Users\\Alice',
  );
  assert.equal(scrubbed.includes('Alice'), false);
  assert.equal(scrubbed.includes('secret123'), false);
  assert.equal(scrubbed.includes('tok.abc.def'), false);
  assert.equal(scrubbed.includes('Zm9v'), false);
  assert.equal(scrubbed.includes('\n[12:00:01] [main/ERROR]: Boom'), true);

  let sentContent = '';
  const bigRussian = 'ж'.repeat(400_000); // 800,000 UTF-8 bytes (> 700 KiB), zero newlines
  await shareLog(bigRussian, async (_url, init) => {
    sentContent = new URLSearchParams(init.body).get('content') || '';
    return Response.json({ success: true, url: 'https://mclo.gs/Rus123' });
  });
  assert.ok(Buffer.byteLength(sentContent, 'utf8') <= MAX_LOG_BYTES);
  assert.equal(sentContent.includes('\uFFFD'), false);
});

test('diagnoseCrash avoids Mixin prose false positives, handles (v1) modules, real mods.list shape, and crashText priority', () => {
  // Real mods.list() shape has NO `builtin` property; fabric-api and litka must still never be disableable.
  const realShapeMods = [
    { id: 'fabric-api', name: 'Fabric API', file: 'fabric-api.jar', enabled: true },
    { id: 'litka', name: 'Litka', file: 'litka.jar', enabled: true },
    { id: 'sodium', name: 'Sodium', file: 'sodium.jar', enabled: true },
  ];

  // Harmless Mixin startup banner + ordinary "from mod folder" prose must NOT false-positive
  const harmless = diagnoseCrash({
    tail: '[12:00:00] [main/INFO]: SpongePowered MIXIN Subsystem Version=0.8.7\n[12:00:01] [main/INFO]: Loaded 4 packs from mod folder',
    installedMods: realShapeMods,
  });
  assert.equal(harmless, null);

  // Suspected Mods with "(v1)" in Fabric API module name must skip it and blame Sodium
  const v1 = diagnoseCrash({
    crashText: 'Suspected Mods: Minecraft (minecraft), Fabric Rendering (v1) (fabric-rendering-v1), Sodium (sodium)',
    installedMods: realShapeMods,
  });
  assert.match(v1.message, /Sodium/);
  assert.equal(v1.culprit?.file, 'sodium.jar');

  // Fabric "any version between ... and ..." and "any X version of" formats
  const between = diagnoseCrash({
    tail: " - Mod 'Sodium' (sodium) 0.5 requires any version between 1.20.4 (inclusive) and 1.20.5- (exclusive) of 'Minecraft' (minecraft), but only the wrong version is present: 26.3!",
    installedMods: realShapeMods,
  });
  assert.match(between.message, /Sodium.*несовместим/i);
  assert.equal(between.culprit?.file, 'sodium.jar');

  const anyVer = diagnoseCrash({
    tail: " - Mod 'Sodium' (sodium) 0.5 requires any 1.21.x version of 'Minecraft' (minecraft), which is missing!",
    installedMods: realShapeMods,
  });
  assert.match(anyVer.message, /Sodium.*несовместим/i);

  // Core mods (fabric-api, litka) in real mods.list() shape never get a disable culprit
  const coreReq = diagnoseCrash({
    tail: " - Mod 'Litka' (litka) 1.0 requires version 1.0 of 'Other' (other), which is missing!",
    installedMods: realShapeMods,
  });
  assert.equal(coreReq.culprit, null);

  // crashText wins over an older unrelated OOM line in tail
  const priority = diagnoseCrash({
    crashText: 'Suspected Mods: Sodium (sodium)',
    tail: 'java.lang.OutOfMemoryError: stale earlier error',
    installedMods: realShapeMods,
  });
  assert.match(priority.message, /Sodium/);
  assert.equal(priority.culprit?.file, 'sodium.jar');

  // Mod names with apostrophes (e.g. Xaero's Minimap, Farmer's Delight) match req and conflict
  const apostropheMods = [
    { id: 'xaerominimap', name: "Xaero's Minimap", file: 'xaero-minimap.jar', enabled: true },
    { id: 'farmersdelight', name: "Farmer's Delight", file: 'farmers-delight.jar', enabled: true },
  ];
  const xaero = diagnoseCrash({
    tail: " - Mod 'Xaero's Minimap' (xaerominimap) 24.6.1 requires version 1.21.4 of 'Minecraft' (minecraft), but only the wrong version is present: 26.3!",
    installedMods: apostropheMods,
  });
  assert.match(xaero.message, /Xaero's Minimap.*несовместим/i);
  assert.equal(xaero.culprit?.file, 'xaero-minimap.jar');

  const farmer = diagnoseCrash({
    tail: " - Mod 'Farmer's Delight' (farmersdelight) 1.2 conflicts with any version of mod 'Xaero's World Map' (xaeroworldmap), which is present!",
    installedMods: apostropheMods,
  });
  assert.match(farmer.message, /Farmer's Delight.*конфликтует.*Xaero's World Map/i);
  assert.equal(farmer.culprit?.file, 'farmers-delight.jar');

  // 64-bit Intel and NVIDIA native OpenGL DLL access violations
  for (const dll of ['igxelpicd64.dll', 'ig9icd64.dll', 'nvoglv64.dll']) {
    const gpuCrash = diagnoseCrash({
      crashText: `# EXCEPTION_ACCESS_VIOLATION (0xc0000005) at pc=0x00007ff\n# Problematic frame:\n# C  [${dll}+0x12345]`,
      installedMods: realShapeMods,
    });
    assert.match(gpuCrash?.message || '', /OpenGL|видеодрайвера/i, dll);
    assert.equal(gpuCrash?.culprit, null);
  }
});
