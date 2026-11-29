// Reparto justo del impostor (banco 3) y pista difícil. Lógica pura: se evalúa en la página con sus propias funciones.
const { test, expect } = require('@playwright/test');
const { startSolo, peekCard } = require('./helpers');
const BASE = process.env.TEST_PATH || '/';

test('reparto justo: con 5 jugadores apenas se repite y nadie acapara las rondas', async ({ page }) => {
  await page.goto(BASE);
  const r = await page.evaluate(() => {
    let rep = 0, tot = 0, peorRacha = 0, peorCuenta = 0;
    for (let seed = 0; seed < 3000; seed++) {
      const c = { seed, n: 5, k: 1, mask: ALL_MASK, hint: 3, wv: 3 };
      const cnt = [0, 0, 0, 0, 0, 0]; let prev = 0, run = 0;
      for (let ronda = 1; ronda <= 13; ronda++) {
        const i = roundInfo(c, ronda).imps[0]; cnt[i]++;
        if (prev) { tot++; if (i === prev) rep++; }
        run = i === prev ? run + 1 : 1; prev = i; peorRacha = Math.max(peorRacha, run);
      }
      peorCuenta = Math.max(peorCuenta, ...cnt);
    }
    return { pRep: rep / tot, peorRacha, peorCuenta };
  });
  expect(r.pRep).toBeLessThan(0.09); // azar puro: 0,20
  expect(r.peorRacha).toBeLessThanOrEqual(4);
  expect(r.peorCuenta).toBeLessThanOrEqual(7); // de 13 rondas
});

test('reparto justo: deterministico, varios impostores distintos y el banco antiguo no cambia', async ({ page }) => {
  await page.goto(BASE);
  const r = await page.evaluate(() => {
    const c = { seed: 1234, n: 7, k: 2, mask: ALL_MASK, hint: 2, wv: 3 };
    const a = roundInfo(c, 9).imps.join(), b = (FAIR_MEMO.clear(), roundInfo(c, 9).imps.join());
    let distintos = true;
    for (let ronda = 1; ronda < 40; ronda++) { const x = roundInfo(c, ronda).imps; if (x.length !== 2 || x[0] === x[1]) distintos = false; }
    // con wv 2 (alguien con la beta anterior) se usa el sorteo de siempre
    const v2 = roundInfo({ ...c, wv: 2, k: 1 }, 3).imps[0];
    const players = Array.from({ length: 7 }, (_, i) => i + 1);
    const viejo = shuffle(players, rngFor(1234, 3, 2))[0];
    return { igual: a === b, distintos, v2ok: v2 === viejo };
  });
  expect(r).toEqual({ igual: true, distintos: true, v2ok: true });
});

test('todas las palabras del banco tienen pista difícil y no contiene la palabra', async ({ page }) => {
  await page.goto(BASE);
  const malas = await page.evaluate(() => CATS.flatMap((c) => c.list).filter((x) => !x.hd || x.hd.toLowerCase() === x.w.toLowerCase()).map((x) => x.w));
  expect(malas).toEqual([]);
});

test('un solo móvil con pista difícil: el impostor ve la difícil; con Fácil, la de siempre', async ({ page }) => {
  test.setTimeout(60000);
  for (const nivel of ['Difícil', 'Fácil']) {
    await page.goto(BASE);
    await page.evaluate(() => { try { localStorage.removeItem('impostor-solo'); } catch (e) {} });
    await page.goto(BASE);
    await page.click('#goCreateOff');
    while (await page.locator('.names .nm button').count()) await page.locator('.names .nm button').first().click();
    for (const n of ['Ana', 'Beto', 'Cris', 'Dani']) {
      await page.fill('#nameIn', n); await page.click('#addName');
      await page.locator('.names .nm', { hasText: n }).first().waitFor();
    }
    await page.locator('#hintSeg button', { hasText: nivel }).click();
    await page.click('#doCreate');
    await page.locator('#s-solo-hand.on').waitFor();
    const { imp, esperado } = await page.evaluate(() => {
      const imp = soloImps()[0], w = soloWord();
      return { imp, esperado: SOLO.cfg.hint === 3 ? w.hd : w.h };
    });
    for (let i = 1; i <= 4; i++) {
      await page.click('#shGo');
      const { isImp } = await peekCard(page);
      if (i === imp) {
        expect(isImp).toBe(true);
        await expect(page.locator('#back2 .hint')).toHaveText(esperado);
      }
      await page.click('#scNext');
    }
    expect(await page.evaluate(() => SOLO.cfg.hint)).toBe(nivel === 'Difícil' ? 3 : 2);
  }
});

// Sala con alguien de la beta anterior (banco 2): la partida baja a wv 2, sin pista difícil y con el sorteo de siempre.
const { instalaRed, creaSala } = require('./fake-red');
async function jugadorSala(ctx, pid, bancoViejo) {
  const page = await ctx.newPage();
  if (bancoViejo) await page.route('**/*', async (route) => {
    const u = route.request().url();
    if (route.request().resourceType() !== 'document') return route.fallback();
    const r = await route.fetch(); let body = await r.text();
    body = body.replace('const BANK_V=3;', 'const BANK_V=2;');
    return route.fulfill({ response: r, body });
  });
  await page.addInitScript((p) => { try { localStorage.setItem('impostor-pid', JSON.stringify(p)); ['impostor-room', 'impostor-solo', 'impostor-v2'].forEach((k) => localStorage.removeItem(k)); } catch (e) {} }, pid);
  await page.goto(BASE);
  return page;
}
async function entra(page, codigo, nombre) {
  await page.click('#goJoin'); await page.locator('#s-join.on').waitFor(); await page.waitForTimeout(150);
  await page.fill('#codeIn', codigo); await page.fill('#joinName', nombre); await page.click('#doJoin');
  await page.locator('#s-lobby.on').waitFor({ timeout: 30000 });
}
for (const viejo of [false, true]) {
  test(`sala en línea ${viejo ? 'con alguien de la versión anterior' : 'toda al día'}: versión de banco y pista`, async ({ browser }) => {
    test.setTimeout(120000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await instalaRed(ctx);
    const A = await jugadorSala(ctx, 'pidAAAAAAAA', false);
    const codigo = await creaSala(A, 'Javi');
    const B = await jugadorSala(ctx, 'pidBBBBBBBB', false); await entra(B, codigo, 'Marta');
    const C = await jugadorSala(ctx, 'pidCCCCCCCC', viejo); await entra(C, codigo, 'Ana');
    await expect(A.locator('#lbList .pl')).toHaveCount(3);
    
    if (viejo) await expect(A.locator('#s-lobby')).toContainText('sin pista difícil');
    await A.click('[data-a="start"]');
    for (const P of [A, B, C]) await expect(P.locator('#s-game')).toHaveClass(/on/);
    const cfg = await A.evaluate(() => S.cfg);
    expect(cfg.wv).toBe(viejo ? 2 : 3);
    expect(cfg.hint).toBe(viejo ? 2 : 3);
    // todos los móviles coinciden en el impostor durante varias rondas
    for (let r = 0; r < 4; r++) {
      const vistas = [];
      for (const P of [A, B, C]) vistas.push(await P.evaluate(() => ({ imp: document.getElementById('card').classList.contains('imp'), me: game.me, imps: impsNow().join() })));
      expect(new Set(vistas.map((v) => v.imps)).size).toBe(1);
      for (const v of vistas) expect(v.imp).toBe(vistas[0].imps.split(',').map(Number).includes(v.me));
      await A.evaluate(() => { hResolveImpostorWin(); }); await A.waitForTimeout(250); await A.evaluate(() => { hAfter(); });
      await A.waitForTimeout(500);
    }
  });
}
