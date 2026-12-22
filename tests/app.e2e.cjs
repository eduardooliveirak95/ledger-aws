// Teste da app no browser (Chromium, com o Playwright). O login e a API são simulados e os dados são inventados: nunca liga ao
// site real. Abre a app no PC (1280 px) e no telemóvel (390 px) e confere a página inicial, os separadores, a barra lateral, o
// voltar e o F5, sair e entrar e uma conta sem admin; no PC, também os formulários dos movimentos e das contas (categoria
// sugerida, "Mais opções", apagar e "Anular", contas fechadas), o acesso anterior, o fecho do mês, a página inicial à medida e o
// registo rápido; nas duas larguras, o número de coisas por ver, a grelha do período e o que fica escolhido nos Movimentos depois
// de um F5, e os Investimentos num ano (Ano / Sempre, as setas, a grelha dos anos e o F5); no PC, os investimentos fechados; nas
// duas larguras, a retrospetiva do ano, o mapa do ano e a janela de uma categoria, e o que explica um mês diferente e o crescimento
// do património (no telemóvel, com o tema escuro).
// Um erro de JavaScript também conta como falha.
//
// Uso:  node tests/app.e2e.cjs [--out <pasta das capturas>]
// Sai com 0 se tudo passou e com 1 se alguma verificação falhou. Precisa do Node, do Python 3 (serve os ficheiros do site) e do
// Playwright com o Chromium (no GitHub Actions instalam-se no passo "Browser tests" do deploy.yml).

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const FRONTEND = path.resolve(__dirname, '..', 'frontend');
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? process.argv[outArg + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-e2e-'));
fs.mkdirSync(OUT, { recursive: true });

// O Playwright instalado neste projeto ou, se não houver, o global
function loadPlaywright() {
  try { return require('playwright'); } catch {}
  try { return require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); } catch {}
  console.error('Não encontrei o Playwright (npm install playwright e depois npx playwright install chromium).');
  process.exit(2);
}
const { chromium } = loadPlaywright();

// ── dados inventados (os mesmos formatos de ids e campos que o backend aceita) ──
const pad = n => String(n).padStart(2, '0');
const NOW = new Date();
const TODAY = `${NOW.getFullYear()}-${pad(NOW.getMonth() + 1)}-${pad(NOW.getDate())}`;
const monthsAgo = k => { const d = new Date(NOW.getFullYear(), NOW.getMonth() - k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const day = (k, dd) => `${monthsAgo(k)}-${pad(dd)}`;
const hex = n => n.toString(16).padStart(12, '0');
const ORDEM = 'ACC_' + hex(1), POUP = 'ACC_' + hex(2), VELHA = 'ACC_' + hex(3), VAZIA = 'ACC_' + hex(4);
const ETF = 'INV_' + hex(1), CASA = 'LOAN_' + hex(1);

function makeData() {
  let seq = 100;
  const tx = (date, direction, amount, category, description, extra = {}) => ({ id: `TX_${date}_${hex(seq++)}`, kind: 'transaction',
    date, direction, amount, category, description, account_id: ORDEM, approx: false, ...extra });
  const data = {
    accounts: [
      { id: ORDEM, kind: 'account', name: 'Conta à ordem', acc_type: 'Conta à ordem', opening_balance: 2500, opening_date: day(12, 1), archived: false },
      { id: POUP, kind: 'account', name: 'Poupança', acc_type: 'Poupança', opening_balance: 8000, opening_date: day(12, 1), archived: false },
      { id: VELHA, kind: 'account', name: 'Banco antigo', acc_type: 'Conta à ordem', opening_balance: 400, opening_date: day(12, 1), archived: false },
      { id: VAZIA, kind: 'account', name: 'Criada por engano', acc_type: 'Conta à ordem', opening_balance: 0, opening_date: day(1, 1), archived: false },
    ],
    transactions: [tx(day(3, 4), 'out', 25, 'Casa', 'Lâmpadas', { account_id: VELHA })],
    investments: [{ id: ETF, kind: 'investment', name: 'Fundo de ações', inv_type: 'ETF', notes: '', archived: false }],
    inv_moves: [], valuations: [],
    loans: [{ id: CASA, kind: 'loan', name: 'Crédito habitação', loan_type: 'Habitação', lender: 'Banco Exemplo', principal: 120000,
      start_date: '2020-01-15', end_date: '2050-01-15', rate: 3.2, payment: 520, notes: '', archived: false }],
    loan_balances: [],
    properties: [{ id: 'PROP_' + hex(1), kind: 'property', name: 'Casa', prop_type: 'Habitação própria', value: 250000,
      purchase_price: 180000, purchase_date: '2020-01-15', loan_id: CASA, notes: '', archived: false }],
    bank_formats: [], budgets: [], alloc_targets: [], mov_filters: [],
    goals: [{ id: 'GOAL_' + hex(1), kind: 'goal', name: 'Fundo de emergência', target: 12000, source: 'reserve' }],
    reservations: [{ id: `GRES_${day(2, 6)}_${hex(500)}`, kind: 'reservation', goal_id: 'GOAL_' + hex(1), source_id: POUP,
      date: day(2, 6), move: 'reserve', amount: 3000 }],
  };
  for (let k = 5; k >= 0; k--) {
    data.transactions.push(tx(day(k, 1), 'in', 1800, 'Salário', 'Ordenado'));
    data.transactions.push(tx(day(k, 5), 'out', 320.45, 'Supermercado', 'Mercearia do bairro'));
    data.transactions.push(tx(day(k, 7), 'out', 12.5, 'Restauração', 'Café'));
    data.transactions.push(tx(day(k, 10), 'transfer', 200, 'Transferência', 'Para a poupança', { to_account_id: POUP }));
    if (k > 0) data.transactions.push(tx(day(k, 3), 'out', 30, 'Lazer', 'Ginásio', { account_id: VELHA }));   // uma despesa fixa da conta que se vai fechar
    data.inv_moves.push({ id: `IMV_${day(k, 12)}_${hex(seq++)}`, kind: 'inv_move', investment_id: ETF, date: day(k, 12),
      move: 'contribution', amount: 500, description: 'Aporte', approx: false });
    data.valuations.push({ id: `VAL_${hex(1)}_${monthsAgo(k)}`, kind: 'valuation', investment_id: ETF, month: monthsAgo(k), value: 500 * (6 - k) * 1.02 });
    data.loan_balances.push({ id: `LBAL_${hex(1)}_${monthsAgo(k)}`, kind: 'loan_balance', loan_id: CASA, month: monthsAgo(k),
      balance: 98000 - (5 - k) * 250, payment: 520, extra: 0 });
  }
  // um jantar com 60 € a receber da Rita (e dois MB WAY, um com o nome dela) e um gasto fora do normal este mês
  data.transactions.push(tx(day(1, 15), 'out', 80, 'Restauração', 'Jantar de grupo', { due: 60, due_from: 'Rita' }),
    tx(day(1, 16), 'in', 30, 'Transferências in', 'MB WAY Joana'), tx(day(1, 17), 'in', 20, 'Transferências in', 'MB WAY de RITA S.'),
    tx(day(0, 2), 'out', 250, 'Reparações', 'Canalizador'));
  return data;
}
const ADMIN_USERS = { users: [{ email: 'chefe@example.com', status: 'CONFIRMED', enabled: true, created: '2026-01-01T09:00:00+00:00',
  admin: true, last_login: NOW.toISOString(), logins: 3 }], logins: [{ at: NOW.toISOString(), email: 'chefe@example.com' }] };

// tokens falsos: a app só lê o email, o prazo e os grupos do ID token
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = claims => `${b64({ alg: 'none' })}.${b64(claims)}.x`;
const tokens = admin => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return { IdToken: jwt({ email: 'chefe@example.com', exp, ...(admin ? { 'cognito:groups': ['admin'] } : {}) }),
    AccessToken: jwt({ exp }), RefreshToken: 'refresh-falso' };
};

// ── resultados ──
const results = [];
const errors = [];
const check = (name, ok, extra = '') => results.push({ ok: !!ok, text: `${name}${extra ? ' — ' + extra : ''}` });

// A API simulada guarda o que se grava (POST /items) e apaga (DELETE) numa cópia dos dados, como o backend: uma conta com
// movimentos não se apaga (409). posts = os pedidos de gravação, para conferir o que a app enviou. previousLogin = o login antes
// deste, que o GET /settings devolve (sem ele, como no primeiro login: nada).
async function setup(page, admin, label, previousLogin = null) {
  const data = makeData();
  const posts = [];
  page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|status of 409/i.test(m.text())) errors.push(`${label} (consola): ${m.text()}`); });
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.LEDGER_CONFIG = { apiUrl: 'https://api.example.test', region: 'eu-west-1', clientId: 'cliente-falso' };" }));
  await page.route('https://cognito-idp.eu-west-1.amazonaws.com/', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ Username: 'x', AuthenticationResult: tokens(admin) }) }));
  const cols = { account: 'accounts', transaction: 'transactions', investment: 'investments', inv_move: 'inv_moves', mov_filter: 'mov_filters',
    layout: 'layouts', month_close: 'month_closes' };
  data.layouts = []; data.month_closes = [];
  let next = 900;
  await page.route('https://api.example.test/**', r => {
    const req = r.request(), p = new URL(req.url()).pathname;
    const reply = (body, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/data') return reply(data);
    if (p === '/settings') return reply({ daily_backup: false, previous_login: previousLogin });
    if (p === '/admin/users') return reply(ADMIN_USERS);
    if (p === '/items' && req.method() === 'POST') {
      const body = JSON.parse(req.postData());
      posts.push(body);
      const saved = body.items.map(it => ({ ...it, id: it.id || (it.kind === 'transaction' ? `TX_${it.date}_${hex(next++)}`
        : it.kind === 'month_close' ? `MCL_${it.month}` : `${it.kind === 'mov_filter' ? 'MFL' : 'ACC'}_${hex(next++)}`) }));
      for (const it of saved) {
        const col = data[cols[it.kind]];
        if (col) { const i = col.findIndex(x => x.id === it.id); if (i >= 0) col[i] = it; else col.push(it); }
      }
      return reply({ saved, deleted: body.delete || [] });
    }
    if (p.startsWith('/items/') && req.method() === 'DELETE') {
      const id = decodeURIComponent(p.slice('/items/'.length));
      if (id.startsWith('ACC_') && data.transactions.some(t => t.account_id === id || t.to_account_id === id)) {
        return reply({ detail: 'Esta conta tem movimentos: em vez de a apagar, marca "Conta fechada" (o histórico fica)' }, 409);
      }
      for (const col of Object.values(data)) { const i = col.findIndex(x => x.id === id); if (i >= 0) col.splice(i, 1); }
      return reply({ deleted: [id] });
    }
    return reply({});
  });
  return { data, posts };
}
const visible = (page, sel) => page.locator(sel).first().isVisible();
const pause = (page, ms = 250) => page.waitForTimeout(ms);
async function login(page) {
  await page.fill('#login-email', 'chefe@example.com');
  await page.fill('#login-password', 'Abcdefgh12');
  await page.click('#login-btn');
  await page.waitForSelector('#login-screen.hidden', { state: 'attached', timeout: 10000 });
  await pause(page, 500);
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const noHorizontalScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const TABS = { mov: 'Movimentos', inv: 'Investimentos', loan: 'Créditos', prop: 'Património', year: 'Resumo do ano', admin: 'Utilizadores' };

// No telemóvel a barra lateral está fechada: abre-a no ☰ (e as "Definições", para os botões que estão lá dentro)
async function sideClick(page, mobile, sel) {
  if (mobile) {
    if (!(await page.evaluate(() => document.body.classList.contains('menu-open')))) { await page.click('#menu-btn'); await pause(page); }
    if (await page.locator('#side-settings-body ' + sel).count() && !(await visible(page, '#side-settings-body'))) await page.click('#settings-btn');
  }
  await page.click('#sidebar ' + sel);
  await pause(page);
}

// A página inicial: no PC pelo logótipo da barra lateral; no telemóvel, dentro dos separadores, o topo mostra o nome do
// separador em vez do logótipo e vai-se pelo ☰ (Início)
const goHome = (page, mobile) => mobile ? sideClick(page, true, '.side-link[data-go="home"]') : page.click('#sidebar .logo-btn');
// O "+ Movimento": no PC na barra dos Movimentos; no telemóvel no topo (o da barra dos Movimentos fica escondido)
const txNewSel = mobile => mobile ? '.mobile-bar [data-action="tx-new"]' : '#tab-mov .mov-add';

// ── navegação, no PC e no telemóvel ──
async function runViewport(browser, label, viewport, SITE) {
  const mobile = viewport.width <= 960;
  const page = await browser.newPage({ viewport });
  await setup(page, true, label);
  await page.goto(SITE + '/#mov');
  await login(page);
  check(`${label}: login → página inicial`, await visible(page, '#tab-home') && page.url().endsWith('#inicio'), page.url());
  check(`${label}: ${mobile ? 'barra lateral fechada, com ☰' : 'barra lateral à vista, sem ☰'}`,
    mobile ? !(await visible(page, '#sidebar')) && await visible(page, '#menu-btn') : await visible(page, '#sidebar') && !(await visible(page, '#menu-btn')));
  const nums = await page.$$eval('#nw-total, #nw-accounts, #nw-investments, #nw-debt, #nw-properties', els => els.map(e => e.textContent));
  check(`${label}: números da página inicial`, nums.every(t => /€/.test(t)), nums.join(' | '));
  // o número de coisas por ver: no PC ao lado do "Início", no telemóvel no ☰ (a barra está fechada); o mesmo do homeAttention
  const att = await page.evaluate(() => ({ want: homeAttention(dismissedAlerts()).total, home: $('#home-badge').textContent,
    menu: $('#menu-badge').textContent, menuLabel: $('#menu-btn').getAttribute('aria-label'), sideLabel: $('#side-home').getAttribute('aria-label') }));
  check(`${label}: o número de coisas por ver ${mobile ? 'no ☰' : 'ao lado do "Início"'}`, att.want > 1 &&
    await visible(page, mobile ? '#menu-badge' : '#home-badge') && att.home === String(att.want) && att.menu === String(att.want) &&
    att.menuLabel.includes(`${att.want} coisas por ver`) && att.sideLabel === `Início, ${att.want} coisas por ver`, JSON.stringify(att));
  // o ícone à vista num botão da barra (o tema e o Ocultar têm um <svg> por escolha e o CSS só mostra o dela)
  const shownIcon = sel => page.$$eval(sel + ' .ico', els => els.filter(e => getComputedStyle(e).display !== 'none').map(e => e.dataset.ico).join());
  await sideClick(page, mobile, '#private-btn');
  const hidden = await page.textContent('#nw-total');
  // no modo privado as barras do património continuam (só os valores ficam escondidos), com o ícone do olho riscado
  const priv = await page.evaluate(() => ({ fill: document.getElementById('nw-seg-prop').offsetWidth + document.getElementById('nw-seg-debt').offsetWidth,
    have: document.getElementById('nw-have').textContent }));
  const privIcon = await shownIcon('#private-btn');
  await sideClick(page, mobile, '#private-btn');
  const openIcon = await shownIcon('#private-btn');
  if (mobile) { await page.keyboard.press('Escape'); await pause(page); }
  check(`${label}: modo privado esconde e mostra os valores`, hidden === '••• €' && /\d/.test(await page.textContent('#nw-total')), hidden);
  check(`${label}: no modo privado, as barras à vista sem os valores e o olho riscado`, priv.fill > 0 && priv.have === '••• €' &&
    privIcon === 'hide' && openIcon === 'show', JSON.stringify({ ...priv, privIcon, openIcon }));
  // as barras "Tens" e "Deves" à mesma escala: a parte cheia de cada uma na proporção do valor (a maior enche a barra)
  const bars = await page.evaluate(() => {
    const nw = netWorth(), width = els => els.reduce((w, e) => w + e.offsetWidth, 0);
    const fill = id => { const segs = [...document.getElementById(id).parentElement.children];
      return width(segs.filter(e => !e.classList.contains('nw-rest'))) / width(segs); };
    const have = Math.max(nw.properties, 0) + Math.max(nw.accounts, 0) + Math.max(nw.investments, 0), scale = Math.max(have, nw.debt);
    return { have: fill('nw-seg-prop'), owe: fill('nw-seg-debt'), wantHave: have / scale, wantOwe: nw.debt / scale };
  });
  check(`${label}: as barras do que tens e do que deves à mesma escala`, Math.abs(bars.have - bars.wantHave) < 0.05 &&
    Math.abs(bars.owe - bars.wantOwe) < 0.05 && bars.owe > 0, JSON.stringify(bars));
  check(`${label}: sem scroll horizontal na página inicial`, await noHorizontalScroll(page));
  if (!mobile) {
    // o contorno do Tab no separador aberto (aqui o Início, a seguir ao nome Ledger) é o --link: o branco não se via
    await page.click('#sidebar .logo-btn');
    await pause(page);
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const el = document.activeElement, probe = document.createElement('span');
      probe.style.color = 'var(--link)';
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return { active: el.matches('.side-link.active'), outline: getComputedStyle(el).outlineColor, want };
    });
    check(`${label}: o contorno do Tab vê-se no separador aberto`, ring.active && ring.outline === ring.want, JSON.stringify(ring));
  }
  await shot(page, `${label}-inicio`);

  for (const [tab, name] of Object.entries(TABS)) {
    await goHome(page, mobile);
    await pause(page);
    await page.click(`.home-card[data-go="${tab}"]`);
    await pause(page, 600);
    check(`${label}: cartão ${name} abre o separador`, await visible(page, `#tab-${tab}`) && !(await visible(page, '#tab-home')) &&
      (await page.getAttribute('#sidebar .side-link.active', 'data-go')) === tab && page.url().endsWith('#' + tab), page.url());
    check(`${label}: ${name} sem scroll horizontal`, await noHorizontalScroll(page));
    if (mobile) check(`${label}: ${name} com o nome no topo e o "+ Movimento"`, (await page.textContent('#mobile-title')) === name &&
      await visible(page, '.mobile-bar .mobile-add') && !(await visible(page, '.mobile-bar .logo-btn')), await page.textContent('#mobile-title'));
    if (tab === 'year') {
      await page.emulateMedia({ media: 'print' });
      check(`${label}: ao imprimir, só o resumo do ano`, !(await visible(page, '#sidebar')) && await visible(page, '#year-report'));
      await page.emulateMedia({ media: 'screen' });
    }
    await shot(page, `${label}-${tab}`);
  }

  await sideClick(page, mobile, '.side-link[data-go="loan"]');
  check(`${label}: barra lateral → Créditos`, await visible(page, '#tab-loan') && page.url().endsWith('#loan'));
  await page.goBack();
  await pause(page);
  check(`${label}: voltar → página inicial`, await visible(page, '#tab-home'));
  await page.click('.home-card[data-go="inv"]');
  await page.reload();
  await pause(page, 800);
  check(`${label}: F5 fica no separador`, await visible(page, '#tab-inv'), page.url());

  await goHome(page, mobile);
  await page.click('.home-card[data-go="mov"]');
  await pause(page);
  check(`${label}: só um botão amarelo, o "+ Movimento"`, await page.locator('.btn.accent:visible').count() === 1 &&
    await visible(page, txNewSel(mobile)) && !(await visible(page, txNewSel(!mobile))));
  await page.click(txNewSel(mobile));
  await pause(page);
  check(`${label}: "+ Movimento" abre a janela, com o "Mais opções" fechado`, await page.locator('#modal.open').count() === 1 &&
    !(await page.locator('#modal details.more-fields').evaluate(e => e.open)));
  await shot(page, `${label}-novo-movimento`);
  await page.keyboard.press('Escape');
  await pause(page);
  check(`${label}: Esc fecha a janela`, await page.locator('#modal.open').count() === 0);

  await sideClick(page, mobile, '#logout-btn');
  check(`${label}: sair mostra o login, com os números a zero`, await visible(page, '#login-screen') &&
    (await page.textContent('#nw-total')).replace(/\s+/g, ' ') === '0,00 €');
  await login(page);
  check(`${label}: sair e entrar → página inicial`, await visible(page, '#tab-home'));
  await page.close();
}

// ── formulários dos movimentos e das contas (no PC) ──
async function runForms(browser, SITE) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const { data, posts } = await setup(page, true, 'formulários');
  await page.goto(SITE + '/#mov');
  await login(page);
  await page.evaluate(() => { location.hash = '#mov'; });
  await pause(page, 500);
  const catText = async () => (await page.textContent('#modal details.pick > summary')).trim();
  const toastText = () => page.textContent('#toast');

  // categoria sugerida pela descrição; a escolhida à mão não muda
  await page.click('#tab-mov [data-action="tx-new"]');
  await pause(page);
  const desc = page.locator('#modal input[id$="-description"]');
  await desc.fill('mercearia');
  await pause(page, 150);
  check('formulários: a descrição sugere a categoria que se costuma usar', await catText() === 'Supermercado', await catText());
  await page.click('#modal details.pick > summary');
  await page.locator('#modal details.pick input[type=checkbox][value="Casa"]').check();
  await desc.fill('café');
  await pause(page, 150);
  check('formulários: a categoria escolhida à mão não muda com a descrição', await catText() === 'Casa', await catText());
  // um erro num campo do "Mais opções" abre-o (aqui, o "A receber" maior do que o valor, que só se vê ao gravar)
  await page.locator('#modal input[inputmode=decimal]').first().fill('10');
  await page.click('#modal details.more-fields > summary');
  await page.locator('#modal input[id$="-due"]').fill('50');
  await page.click('#modal details.more-fields > summary');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 300);
  check('formulários: o erro do "A receber" abre o "Mais opções"', await page.locator('#modal details.more-fields').evaluate(e => e.open) &&
    /A receber/.test(await page.textContent('#modal .form-error')));
  await page.locator('#modal input[id$="-due"]').fill('');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 500);
  const sent = posts.at(-1)?.items[0] || {};
  check('formulários: grava o movimento com a categoria escolhida', sent.description === 'café' && sent.category === 'Casa' && sent.amount === 10,
    JSON.stringify(sent));

  // apagar e "Anular"
  const n = await page.evaluate(() => D.transactions.length);
  await page.evaluate(() => { deleteTx(D.transactions.find(t => t.description === 'café').id); });
  await pause(page, 300);
  await page.click('#modal-footer button.primary');
  await pause(page, 500);
  check('formulários: apagar mostra o "Anular"', await page.evaluate(() => D.transactions.length) === n - 1 &&
    (await toastText()).startsWith('Movimento apagado') && await visible(page, '#toast button'));
  await page.click('#toast button');
  await pause(page, 500);
  check('formulários: o "Anular" repõe o movimento', await page.evaluate(() => D.transactions.length) === n &&
    (await toastText()).startsWith('Anulado'));

  // a conta principal: marca-se no formulário da conta (só há uma: marcar outra tira a marca à que era), aparece na lista e
  // vem escolhida nos movimentos novos; desmarcada, volta a vir a 1.ª
  const toggleMain = async (id, name) => {
    await page.click(`[data-edit-acc="${id}"]`);
    await pause(page, 300);
    await page.locator('#modal label', { hasText: 'Conta principal' }).click();
    await pause(page, 150);
    const hint = await page.textContent('#modal');
    if (name) await shot(page, name);
    await page.click('#modal-footer button[type=submit]');
    await pause(page, 500);
    return { items: (posts.at(-1)?.items || []).map(i => [i.id, i.main]), hint };
  };
  const newTxAccount = async () => {
    await page.click('#tab-mov [data-action="tx-new"]');
    await pause(page);
    const v = await page.inputValue('#modal select[id$="-account_id"]');
    await page.keyboard.press('Escape');
    await pause(page, 200);
    return v;
  };
  const firstAcc = await newTxAccount();
  const m1 = await toggleMain(ORDEM), m2 = await toggleMain(POUP, 'conta-principal');
  const poupSub = await page.textContent(`#acc-list .list-item:has([data-edit-acc="${POUP}"]) .li-sub`);
  const mainAcc = await newTxAccount();
  check('contas: a conta principal grava-se, tira a marca à que era, aparece na lista e vem nos movimentos novos',
    JSON.stringify(m1.items) === JSON.stringify([[ORDEM, true]]) && JSON.stringify(m2.items) === JSON.stringify([[POUP, true], [ORDEM, false]]) &&
    m2.hint.includes('Agora é a Conta à ordem: deixa de ser, se marcares esta.') && /principal/.test(poupSub) && mainAcc === POUP && firstAcc !== POUP,
    `${JSON.stringify([m1.items, m2.items])} · ${poupSub} · ${firstAcc} → ${mainAcc}`);
  // importar o CSV das contas só com a Conta à ordem marcada: a Poupança (a principal agora) perde a marca, sem contar como
  // linha do ficheiro, e a pré-visualização diz qual passa a ser a principal (cancelado, para não mudar nada)
  await page.click('#tab-mov .toolbar [data-action="import"]');
  await pause(page, 300);
  await page.setInputFiles('#imp-file', { name: 'contas.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Conta;Tipo de conta;Saldo inicial;Data do saldo inicial;Fechada;Principal\r\nConta à ordem;Conta à ordem;2500;2026-01-01;não;sim') });
  await pause(page, 400);
  const impPreview = await page.textContent('#imp-preview');
  const impPlan = await page.evaluate(() => planImport('Conta;Tipo de conta;Saldo inicial;Data do saldo inicial;Fechada;Principal\r\nConta à ordem;Conta à ordem;2500;2026-01-01;não;sim')
    .items.map(i => [i.name, i.main]));
  await page.click('#modal-footer button:has-text("Cancelar")');
  await pause(page, 300);
  check('importar contas: só fica uma principal e a pré-visualização diz qual', /1 contas?\b/.test(impPreview) &&
    impPreview.includes('A conta principal passa a ser a Conta à ordem') &&
    JSON.stringify(impPlan) === JSON.stringify([['Conta à ordem', true], ['Poupança', false]]), `${impPreview.replace(/\s+/g, ' ')} · ${JSON.stringify(impPlan)}`);
  const m3 = await toggleMain(POUP);
  check('contas: desmarcada, os movimentos novos voltam a vir na 1.ª conta', JSON.stringify(m3.items) === JSON.stringify([[POUP, false]]) &&
    await newTxAccount() === firstAcc && !(await page.textContent('#acc-list')).includes('principal'));

  // a barra dos Movimentos no PC: os filtros e, por baixo, as ações secundárias à vista, só em texto; o total das contas com
  // o duplo sublinhado
  check('barra: no PC, os filtros e as ações à vista, só em texto', await visible(page, '#mov-filter-account') &&
    await visible(page, '#mov-actions [data-action="budgets"]') && await page.locator('#mov-actions button').count() >= 7 &&
    await page.locator('#mov-actions button:not(.text-btn)').count() === 0);
  check('contas: o total com duplo sublinhado', await page.locator('#acc-list .list-item.total .li-value')
    .evaluate(e => getComputedStyle(e).borderBottomStyle) === 'double');
  await shot(page, 'movimentos-barra');
  await page.click('#mov-actions [data-action="mov-calendar"]');
  await pause(page, 300);
  check('barra: o "Calendário" abre a janela', /Calendário/.test(await page.textContent('#modal-title')), await page.textContent('#modal-title'));
  await page.keyboard.press('Escape');
  await pause(page, 200);
  // com a janela do PC mais estreita (ainda com a barra lateral à vista) a barra dos Movimentos continua a caber, com o
  // "+ Movimento" à vista
  for (const width of [961, 1000, 1100]) {
    await page.setViewportSize({ width, height: 860 });
    await pause(page, 200);
    check(`barra: a ${width} px cabe, com o "+ Movimento" à vista`, await noHorizontalScroll(page) &&
      await page.locator('#tab-mov .mov-add').evaluate(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth; }));
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  await pause(page, 200);

  // mudar a categoria na tabela: carregar nela abre a lista (com a de agora marcada); escrever filtra e Enter grava logo;
  // o "Anular" volta a pôr a de antes
  const catBtn = page.locator('#mov-table tr:has(.badge.out) [data-cat-tx]').first();
  const catTx = await catBtn.getAttribute('data-cat-tx'), catBefore = (await catBtn.textContent()).trim();
  await catBtn.click();
  await pause(page, 200);
  const popOk = await visible(page, '.cat-pop') && (await page.textContent('.cat-pop .cat-opt.active')).trim() === catBefore;
  await shot(page, 'categoria-na-tabela');
  await page.fill('.cat-pop [data-cat-find]', 'tecno');
  await page.press('.cat-pop [data-cat-find]', 'Enter');
  await pause(page, 500);
  const catSaved = posts.at(-1)?.items[0] || {};
  check('tabela: carregar na categoria abre a lista e escolher grava logo', popOk && catSaved.id === catTx && catSaved.category === 'Tecnologia' &&
    !(await visible(page, '.cat-pop')) && (await toastText()).startsWith('Categoria: «Tecnologia»'), JSON.stringify(catSaved));
  await page.click('#toast button');
  await pause(page, 500);
  check('tabela: o "Anular" volta a pôr a categoria de antes', posts.at(-1)?.items[0]?.category === catBefore &&
    (await toastText()).startsWith('Anulado'), posts.at(-1)?.items[0]?.category);
  // com várias à vista ("trans": Transportes e Transferências out), o Enter passa para a 1.ª em vez de criar a categoria "trans";
  // o "+ Criar «trans»" no fim da lista cria-a na mesma
  const nPosts = posts.length;
  await catBtn.click();
  await pause(page, 200);
  await page.fill('.cat-pop [data-cat-find]', 'trans');
  await page.press('.cat-pop [data-cat-find]', 'Enter');
  await pause(page, 300);
  const [focused, firstShown, nShown] = await page.evaluate(() => {
    const shown = [...document.querySelectorAll('.cat-pop .cat-opt:not(.cat-new):not([hidden])')];
    return [document.activeElement?.dataset?.catPick, shown[0]?.dataset.catPick, shown.length];
  });
  check('tabela: com várias à vista, o Enter passa para a 1.ª e não grava nada', posts.length === nPosts && await visible(page, '.cat-pop') &&
    nShown >= 2 && focused === firstShown && /^Trans/.test(focused) && (await page.textContent('.cat-pop .cat-new')).trim() === '+ Criar «trans»',
    `${focused} · ${nShown} · ${posts.length - nPosts}`);
  await shot(page, 'categoria-criar');
  await page.keyboard.press('Escape');
  await pause(page, 200);

  // antes de a fechar, a conta tem previsão do fim do mês (a despesa fixa dela)
  await page.selectOption('#mov-filter-account', VELHA);
  await pause(page, 400);
  check('contas: antes de fechar, a previsão do fim do mês aparece para a conta', await visible(page, '#forecast-panel'));
  await page.selectOption('#mov-filter-account', '');
  await pause(page, 300);
  // contas: a com movimentos não se apaga; a vazia sim
  const oldBalance = await page.evaluate(v => accountBalance(v), VELHA);
  await page.click(`[data-edit-acc="${VELHA}"]`);
  await pause(page, 300);
  check('contas: uma conta com movimentos não tem "Apagar conta"', !(await page.locator('#modal-footer button', { hasText: 'Apagar conta' }).count()));
  // fechar com o saldo passado para outra conta; o visto "Conta fechada" fica no mesmo sítio (o "Conta principal", que some
  // ao fechar, está por baixo dele)
  const closedLabel = page.locator('#modal label', { hasText: 'Conta fechada' });
  const closedY = (await closedLabel.boundingBox()).y;
  await closedLabel.click();
  await pause(page, 150);
  const closedY2 = (await closedLabel.boundingBox()).y;
  check('contas: ao marcar "Conta fechada", o visto não salta e o "Conta principal" some', closedY2 === closedY &&
    !(await page.locator('#modal label', { hasText: 'Conta principal' }).isVisible()), `${closedY} → ${closedY2}`);
  await page.locator('#modal select').nth(1).selectOption(ORDEM);
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 600);
  const closing = posts.at(-1).items;
  check(`contas: fechar grava a conta fechada e a transferência do saldo (${oldBalance} €)`, oldBalance > 0 && closing.length === 2 &&
    closing[0].archived === true && closing[1].direction === 'transfer' && closing[1].account_id === VELHA && closing[1].to_account_id === ORDEM &&
    closing[1].amount === oldBalance && await page.evaluate(v => accountBalance(v), VELHA) === 0,
    JSON.stringify(closing.map(i => [i.kind, i.amount])));
  check('contas: a fechada passa para "Contas fechadas" e sai do "+ Movimento"',
    (await page.textContent('#acc-list details.closed-accs > summary')) === 'Contas fechadas (1)' &&
    !(await page.evaluate(v => accountOptions().some(o => o.value === v), VELHA)));
  // no filtro, a fechada continua a dar para ver o histórico, sem a previsão do fim do mês
  await page.selectOption('#mov-filter-account', VELHA);
  await pause(page, 400);
  check('contas: a conta fechada no filtro, sem a previsão do fim do mês', !(await visible(page, '#forecast-panel')));
  await page.selectOption('#mov-filter-account', '');
  await pause(page, 300);
  await page.click(`[data-edit-acc="${VAZIA}"]`);
  await pause(page, 300);
  await page.click('#modal-footer button', { hasText: 'Apagar conta' });
  await pause(page, 300);
  await page.click('#modal-footer button.primary');
  await pause(page, 500);
  check('contas: uma conta vazia apaga-se, com "Anular"', !data.accounts.some(a => a.id === VAZIA) && (await toastText()).startsWith('Conta apagada'));
  // sair logo a seguir: a mensagem com o "Anular" não fica por cima do login
  await page.evaluate(() => logout());
  await pause(page, 300);
  check('sair: a mensagem com o "Anular" desaparece', !(await page.locator('#toast').evaluate(e => e.classList.contains('show'))));
  await page.close();
}

// ── o "A receber" por pessoa, o "Dividir por", o "E se…" do simulador, os gastos fora do normal e o Resumo do ano (no PC) ──
async function runMoney(browser, SITE) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const { posts } = await setup(page, true, 'dinheiro');
  await page.goto(SITE + '/#inicio');
  await login(page);
  check('avisos: um gasto fora do normal aparece no "A ver"', /Gastos fora do normal em .*Reparações 250,00/.test(
    (await page.textContent('#alerts-panel')).replace(/\s+/g, ' ')));

  // simular o futuro com uma compra grande: compara com a simulação sem ela e desenha as duas
  await page.click('[data-action="future"]');
  await pause(page, 400);
  await page.fill('#fut-one', '15000');
  await pause(page, 300);
  const fut = (await page.textContent('#fut-result')).replace(/\s+/g, ' ');
  check('simular o futuro: a compra grande compara com a simulação sem ela', /Com a compra de 15 000,00 € em .* do que sem ela/.test(fut) &&
    await page.evaluate(() => charts['chart-future'].data.datasets.length) === 4, fut.slice(0, 200));
  await shot(page, 'dinheiro-simular-compra');
  await page.keyboard.press('Escape');
  await pause(page);

  // "A receber" por pessoa e, no "Recebido", o MB WAY com o nome dela primeiro
  await page.evaluate(() => { location.hash = '#mov'; });
  await pause(page, 500);
  check('a receber: o painel junta por pessoa', /Rita · 1 gasto\s*60,00/.test((await page.textContent('#due-table tr.due-person')).replace(/\s+/g, ' ').trim()),
    await page.textContent('#due-table'));
  await page.click('#due-table [data-due-paid]');
  await pause(page, 300);
  check('a receber: no "Recebido", primeiro o MB WAY com o nome da pessoa', /RITA S\./.test(await page.textContent('#modal tbody tr:first-child')) &&
    await page.locator('#modal tbody tr:first-child .badge.due').count() === 1);
  await shot(page, 'dinheiro-recebido');
  await page.keyboard.press('Escape');
  await pause(page);

  // "Dividir por" preenche o "A receber" (e não se grava); o "De quem" grava-se
  await page.click('#tab-mov [data-action="tx-new"]');
  await pause(page);
  await page.locator('#modal input[id$="-amount"]').fill('90');
  await page.locator('#modal input[id$="-description"]').fill('Jantar');
  await page.click('#modal details.more-fields > summary');
  await page.locator('#modal input[id$="-split"]').fill('3');
  await pause(page, 150);
  check('a receber: "Dividir por 3" põe 60 € no "A receber"', await page.inputValue('#modal input[id$="-due"]') === '60');
  await page.locator('#modal input[id$="-due_from"]').fill('Rui');
  await shot(page, 'dinheiro-dividir');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 500);
  const sent = posts.at(-1)?.items[0] || {};
  check('a receber: grava o "A receber" e o "De quem", sem o "Dividir por"', sent.due === 60 && sent.due_from === 'Rui' && !('split' in sent),
    JSON.stringify(sent));

  // o Resumo do ano com o diagrama "Para onde foi o dinheiro"
  await page.evaluate(() => { location.hash = '#year'; });
  await pause(page, 600);
  const flow = await page.evaluate(() => ({ bands: document.querySelectorAll('#year-report svg.flow path.flow-band').length,
    text: document.querySelector('#year-report svg.flow')?.textContent || '' }));
  check('resumo do ano: o diagrama "Para onde foi o dinheiro"', flow.bands >= 4 && /Salário/.test(flow.text) && /Ficou nas contas/.test(flow.text),
    `${flow.bands} faixas`);
  await page.locator('#year-report svg.flow').screenshot({ path: path.join(OUT, 'dinheiro-fluxo.png') });
  // o ícone do tema segue a escolha (meio círculo, sol, lua): o CSS mostra o do data-choice do botão
  const themeIcon = () => page.$eval('#theme-btn', b => b.dataset.choice + ':' +
    [...b.querySelectorAll('.ico')].filter(e => getComputedStyle(e).display !== 'none').map(e => e.dataset.ico).join());
  const icons = [await themeIcon()];
  await sideClick(page, false, '#theme-btn');   // automático → claro → escuro
  icons.push(await themeIcon());
  await sideClick(page, false, '#theme-btn');
  icons.push(await themeIcon());
  check('tema: o ícone do botão é o da escolha (automático, claro, escuro)', icons.join(' ') === 'auto:auto light:light dark:dark', icons.join(' '));
  await sideClick(page, false, '#private-btn');
  await pause(page, 400);
  check('resumo do ano: no modo privado, o diagrama sem valores', !/\d,\d\d/.test(await page.textContent('#year-report svg.flow')));
  await page.locator('#year-report svg.flow').screenshot({ path: path.join(OUT, 'dinheiro-fluxo-escuro-privado.png') });
  await sideClick(page, false, '#private-btn');
  await sideClick(page, false, '#theme-btn');   // escuro → automático

  // a taxa de esforço nos Créditos: 520 € de prestação sobre a média das entradas (5 meses de 1800 € e os dois MB WAY)
  await page.evaluate(() => { location.hash = '#loan'; });
  await pause(page, 500);
  const burden = (await page.textContent('#loan-payments-sub')).replace(/\s+/g, ' ');
  check('créditos: a taxa de esforço no cartão das prestações', /29% das entradas/.test(burden), burden);
  // e se a taxa subir: no simulador do crédito, o "+1%" põe a taxa de hoje mais um ponto (3,2% → 4,2%)
  await page.click('[data-sim-loan]');
  await pause(page, 300);
  await page.click('#modal [data-rate-step="1"]');
  await pause(page, 200);
  const rateTxt = (await page.textContent('#sim-rate-result')).replace(/\s+/g, ' ');
  check('créditos: e se a taxa subir 1 ponto, a prestação nova e a taxa de esforço com ela', await page.inputValue('#sim-rate') === '4,2' &&
    /Com a TAN a 4,2% \(\+1 ponto\), a prestação passa de .* para .* \(\+\d+,\d\d €\/mês\), com o mesmo prazo \(\d+a \d+m\); na que registaste, de 520,00 € para 5\d\d,\d\d €\. Até ao fim pagas mais \d.* A taxa de esforço passa de 29% para 3\d% das tuas entradas/.test(rateTxt),
    rateTxt.slice(0, 300));
  await shot(page, 'credito-taxa');
  await page.keyboard.press('Escape');
  await pause(page);

  // filtros guardados: guardar a pesquisa de agora com um nome, limpar, aplicar outra vez e apagar
  await page.evaluate(() => { location.hash = '#mov'; });
  await pause(page, 500);
  await page.fill('#mov-search', 'mercearia');
  await pause(page, 400);
  await page.click('#mov-saved > summary');
  await page.click('#mov-saved [data-mfl-save]');
  await pause(page, 300);
  await page.locator('#modal input[id$="-name"]').fill('Mercearia');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 500);
  const savedFilter = posts.at(-1)?.items[0] || {};
  check('filtros guardados: grava o nome e a pesquisa (sem o período)', savedFilter.kind === 'mov_filter' && savedFilter.name === 'Mercearia' &&
    savedFilter.search === 'mercearia' && !('from' in savedFilter) && (await page.textContent('#mov-saved > summary')).trim() === '★ Mercearia',
    JSON.stringify(savedFilter));
  await page.fill('#mov-search', '');
  await pause(page, 400);
  await page.click('#mov-saved > summary');
  await shot(page, 'filtros-guardados');
  await page.click('#mov-saved [data-mfl-apply]');
  await pause(page, 400);
  check('filtros guardados: carregar no nome volta a pôr a pesquisa', await page.inputValue('#mov-search') === 'mercearia' &&
    await page.evaluate(() => S.movSearch) === 'mercearia');
  await page.click('#mov-saved > summary');
  await page.click('#mov-saved [data-mfl-del]');
  await pause(page, 500);
  check('filtros guardados: o ✕ apaga, com "Anular"', await page.evaluate(() => D.mov_filters.length) === 0 &&
    (await page.textContent('#toast')).startsWith('Filtro apagado'));

  // etiqueta em lote: marcar entradas e saídas do mês, juntar-lhes uma etiqueta e guardar o filtro dela
  await page.fill('#mov-search', '');
  await pause(page, 400);
  await page.check('#mov-sel-all');
  await pause(page, 200);
  const selCount = await page.evaluate(() => S.movSel.size);
  check('etiqueta em lote: com entradas e saídas marcadas, o "# Etiqueta…" e a explicação da categoria', selCount >= 2 &&
    await visible(page, '#mov-bulk [data-bulk-tag]') && /Para mudar a categoria, escolhe só entradas ou só saídas/.test(await page.textContent('#mov-bulk')));
  await page.click('#mov-bulk [data-bulk-tag]');
  await pause(page, 300);
  await page.locator('#modal input[id$="-tag"]').fill('#Obras casa');
  await shot(page, 'etiqueta-em-lote');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 600);
  const tagged = posts.at(-2)?.items || [], tagFilter = posts.at(-1)?.items[0] || {};
  check('etiqueta em lote: grava a etiqueta em todos os marcados e o filtro "#etiqueta"', tagged.length === selCount &&
    tagged.every(t => t.tags.includes('Obras casa')) && new Set(tagged.map(t => t.direction)).size === 2 && tagFilter.kind === 'mov_filter' &&
    tagFilter.name === '#Obras casa' && tagFilter.search === '#Obras casa', JSON.stringify(tagFilter));
  check('etiqueta em lote: no fim mostra-os todos, com o filtro escolhido', await page.inputValue('#mov-search') === '#Obras casa' &&
    await page.locator('#mov-table [data-sel]').count() === selCount && (await page.textContent('#mov-saved > summary')).trim() === '★ #Obras casa',
    (await page.textContent('#mov-saved > summary')).trim());
  await shot(page, 'etiqueta-em-lote-filtro');
  await page.close();
}

// ── o acesso anterior, o fecho do mês, a página inicial à medida e o registo rápido (no PC; no telemóvel, só o aspeto) ──
async function runNews(browser, SITE) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const { posts } = await setup(page, true, 'novidades', '2026-11-20T21:10:00+00:00');
  await page.goto(SITE + '/#inicio');
  await login(page);
  const toastText = async () => (await page.textContent('#toast')).replace(/\s+/g, ' ');

  // o acesso anterior: numa mensagem logo a seguir ao login, com "Não fui eu", e por baixo do email na barra lateral
  check('acesso anterior: a mensagem ao entrar, com "Não fui eu"', /^O teu acesso anterior foi a \d\d\/\d\d\/2026 às \d\d:\d\d/.test(await toastText()) &&
    (await page.textContent('#toast button')) === 'Não fui eu', await toastText());
  check('acesso anterior: na barra lateral', /^Acesso anterior: \d\d\/\d\d\/2026 às \d\d:\d\d$/.test(await page.textContent('#prev-login')) &&
    await visible(page, '#prev-login'));
  await page.click('#toast button');
  await pause(page, 300);
  check('acesso anterior: "Não fui eu" diz o que fazer', (await page.textContent('#modal-title')) === 'Não foste tu?' &&
    await page.locator('#modal-footer button', { hasText: 'Mudar password' }).count() === 1 &&
    await page.locator('#modal-footer button', { hasText: 'Sair em todos' }).count() === 1);
  await page.keyboard.press('Escape');
  await page.reload();
  await pause(page, 800);
  check('acesso anterior: ao recarregar a página não volta a aparecer a mensagem', !/acesso anterior/.test(await toastText()) &&
    await visible(page, '#prev-login'));

  // o fecho do mês passado: as contas por marcar e o "a receber" da Rita por receber (os investimentos, os créditos e as
  // categorias estão em dia nos dados inventados)
  const prevMonth = monthsAgo(1);
  check('fecho do mês: o cartão do mês passado na página inicial', await visible(page, '#close-panel') &&
    (await page.textContent('#close-sub')) === '3 de 5 feitos' && /^Fecho de /.test(await page.textContent('#close-title')),
    `${await page.textContent('#close-title')} · ${await page.textContent('#close-sub')}`);
  await shot(page, 'fecho-do-mes');
  // no modo privado e no tema escuro: o resumo sem valores
  await sideClick(page, false, '#private-btn');
  await sideClick(page, false, '#theme-btn');   // automático → claro → escuro
  await sideClick(page, false, '#theme-btn');
  await page.click('#close-body .close-summary > summary');
  await pause(page, 300);
  check('fecho do mês: no modo privado, o "a receber" e o resumo sem valores', /Gastos/.test(await page.textContent('#close-body')) &&
    !/\d,\d\d/.test(await page.textContent('#close-body')));
  await page.locator('#close-panel').screenshot({ path: path.join(OUT, 'fecho-do-mes-escuro-privado.png') });
  await sideClick(page, false, '#theme-btn');   // escuro → automático
  await sideClick(page, false, '#private-btn');
  // o "Conferir" de uma conta: o saldo no último dia do mês e, se não bater, "Ver os movimentos" leva aos Movimentos desse mês
  await page.click(`#close-body [data-close-check="${POUP}"]`);
  await pause(page, 300);
  const chkDate = await page.inputValue('#chk-date');
  await page.fill('#chk-bank', '1');
  await pause(page, 200);
  await page.click('#modal [data-chk="show"]');
  await pause(page, 500);
  check('fecho do mês: o "Conferir" usa o fim do mês e "Ver os movimentos" abre os Movimentos dele', chkDate === await page.evaluate(m => lastDayOf(m), prevMonth) &&
    await visible(page, '#tab-mov') && await page.evaluate(() => [S.movMode, S.movAnchor, S.movAccount].join()) === `month,${prevMonth},${POUP}`,
    `${chkDate} · ${page.url()}`);
  await page.evaluate(() => { Object.assign(S, { movAccount: '' }); });
  await page.click('#sidebar .logo-btn');
  await pause(page, 400);
  await page.check(`#close-body [data-close-acc="${ORDEM}"]`);
  await pause(page, 400);
  const marked = posts.at(-1)?.items[0] || {};
  check('fecho do mês: marcar uma conta grava-a como conferida', marked.kind === 'month_close' && marked.month === prevMonth &&
    JSON.stringify(marked.accounts_ok) === JSON.stringify([ORDEM]) && marked.closed === false, JSON.stringify(marked));
  await page.click('#close-body [data-action="close-month"]');
  await pause(page, 300);
  check('fecho do mês: com coisas por fazer, pergunta antes de fechar', /Ainda faltam 2 coisas/.test(await page.textContent('#modal-body')));
  await page.click('#modal-footer button.primary');
  await pause(page, 500);
  const closed = posts.at(-1)?.items[0] || {};
  check('fecho do mês: fechar grava o mês fechado e o cartão sai da página inicial', closed.closed === true &&
    JSON.stringify(closed.accounts_ok) === JSON.stringify([ORDEM]) && !(await visible(page, '#close-panel')), JSON.stringify(closed));
  await page.keyboard.press('Escape');
  await page.click('.home-card[data-go="mov"]');
  await pause(page, 500);
  await page.click('#tab-mov [data-action="close-open"]');
  await pause(page, 300);
  check('fecho do mês: o "Fecho do mês" dos Movimentos mostra o mês fechado, com o resumo', await page.locator('#modal [data-close-modal]').count() === 1 &&
    /Mês fechado ✓/.test(await page.textContent('#modal-body')) && /Onde gastaste mais: Supermercado/.test(await page.textContent('#modal .close-summary')));
  await shot(page, 'fecho-do-mes-janela');
  await page.click('#modal [data-action="close-reopen"]');
  await pause(page, 500);
  check('fecho do mês: reabrir', posts.at(-1)?.items[0]?.closed === false && /Fechar /.test(await page.textContent('#modal .close-foot')));
  await page.keyboard.press('Escape');

  // o registo rápido: abre o formulário preenchido (a categoria é a sugerida pela descrição) e grava o que lá está
  await page.fill('#quick-text', 'café 1,5 ordem #trabalho ontem');
  await page.press('#quick-text', 'Enter');
  await pause(page, 300);
  const yesterday = await page.evaluate(() => addDays(todayISO(), -1));
  const form = {
    amount: await page.inputValue('#modal input[id$="-amount"]'), description: await page.inputValue('#modal input[id$="-description"]'),
    date: await page.inputValue('#modal input[id$="-date"]'), account: await page.inputValue('#modal select[id$="-account_id"]'),
    tags: await page.inputValue('#modal input[id$="-tags"]'), category: (await page.textContent('#modal details.pick > summary')).trim(),
  };
  check('registo rápido: abre o formulário preenchido', form.amount === '1,50' && form.description === 'café' && form.date === yesterday &&
    form.account === ORDEM && form.tags === 'trabalho' && form.category === 'Restauração' && await page.inputValue('#quick-text') === '',
    JSON.stringify(form));
  await shot(page, 'registo-rapido');
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 500);
  const quick = posts.at(-1)?.items[0] || {};
  check('registo rápido: grava o movimento', quick.kind === 'transaction' && quick.amount === 1.5 && quick.direction === 'out' &&
    quick.category === 'Restauração' && JSON.stringify(quick.tags) === '["trabalho"]' && quick.date === yesterday, JSON.stringify(quick));

  // a página inicial à medida: esconder as metas, subir a evolução e os Créditos, guardar; e repor (o Resumo do ano fica
  // sempre por baixo das linhas dos separadores: a ordem dos cartões vale dentro de cada grupo)
  await page.click(mobileSafeHome);
  await pause(page, 400);
  await page.click('[data-action="home-layout"]');
  await pause(page, 300);
  await page.locator('#modal .layout-row', { hasText: 'Metas de poupança' }).locator('input').uncheck();
  for (let i = 0; i < 3; i++) await page.locator('#modal .layout-row', { hasText: 'Evolução do património' }).locator('[data-lay-move="-1"]').click();
  for (let i = 0; i < 2; i++) await page.locator('#modal .layout-row', { hasText: 'Créditos' }).locator('[data-lay-move="-1"]').click();
  // o Resumo do ano está sozinho no grupo dele (por baixo das linhas): as setas não mudam nada, por isso ficam desligadas
  const yearArrows = await page.locator('#modal .layout-row', { hasText: 'Resumo do ano' }).locator('[data-lay-move]').evaluateAll(els => els.map(e => e.disabled));
  check('página inicial: o Resumo do ano sem ↑ ↓ (é o único do grupo dele)', yearArrows.join() === 'true,true', yearArrows.join());
  await shot(page, 'pagina-inicial-personalizar');
  await page.click('#modal-footer button.primary');
  await pause(page, 500);
  const lay = posts.at(-1)?.items[0] || {};
  const order = await page.evaluate(() => ({ blocks: [...document.querySelectorAll('#tab-home > [data-home-block]')].map(e => e.dataset.homeBlock),
    cards: [...document.querySelectorAll('.home-grid [data-home-card]')].map(e => e.dataset.homeCard),
    goalsOff: document.querySelector('[data-home-block="goals"]').classList.contains('layout-off') }));
  check('página inicial: grava a ordem e os escondidos', lay.kind === 'layout' && lay.id === 'LAYOUT_home' &&
    JSON.stringify(lay.blocks) === '["alerts","chart","close","cards","goals"]' && JSON.stringify(lay.cards) === '["loan","mov","inv","prop","year"]' &&
    JSON.stringify(lay.hidden) === '["goals"]', JSON.stringify(lay));
  check('página inicial: mostra-a pela ordem nova, sem as metas', order.goalsOff && !(await visible(page, '#goals')) &&
    order.blocks.join() === 'alerts,chart,close,cards,goals' && order.cards.join() === 'loan,mov,inv,prop,year', JSON.stringify(order));
  await shot(page, 'pagina-inicial-a-medida');
  await page.click('[data-action="home-layout"]');
  await pause(page, 300);
  await page.click('#modal-footer button', { hasText: 'Repor' });
  await pause(page, 500);
  check('página inicial: "Repor" apaga o registo e volta à ordem de origem', JSON.stringify(posts.at(-1)?.delete) === '["LAYOUT_home"]' &&
    await visible(page, '#goals') && (await page.evaluate(() => [...document.querySelectorAll('#tab-home > [data-home-block]')].map(e => e.dataset.homeBlock).join())) ===
    'alerts,close,cards,goals,chart');
  await page.close();

  // no telemóvel: o cartão do fecho do mês, a janela de personalizar e o registo rápido cabem no ecrã
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await setup(phone, true, 'novidades-telemóvel', '2026-11-20T21:10:00+00:00');
  await phone.goto(SITE + '/#inicio');
  await login(phone);
  check('telemóvel: o fecho do mês sem scroll horizontal', await visible(phone, '#close-panel') && await noHorizontalScroll(phone));
  await phone.locator('#close-panel').screenshot({ path: path.join(OUT, 'telemovel-fecho-do-mes.png') });
  await phone.click('[data-action="home-layout"]');
  await pause(phone, 300);
  check('telemóvel: a janela "Personalizar" sem scroll horizontal', await noHorizontalScroll(phone));
  await shot(phone, 'telemovel-personalizar');
  await phone.keyboard.press('Escape');
  await phone.click('.home-card[data-go="mov"]');
  await pause(phone, 500);
  check('telemóvel: o registo rápido nos Movimentos', await visible(phone, '#quick-text') && await noHorizontalScroll(phone));
  await phone.locator('#quick-entry').screenshot({ path: path.join(OUT, 'telemovel-registo-rapido.png') });
  // os filtros e as ações em linhas que deslizam para o lado (a página não ganha scroll horizontal); a lista de um filtro abre
  // por baixo, dentro do ecrã; os indicadores em 2×2; os botões com pelo menos 44 px de altura
  const slides = sel => phone.locator(sel).evaluate(e => getComputedStyle(e).overflowX === 'auto' && e.scrollWidth > e.clientWidth);
  check('telemóvel: os filtros e as ações à vista, em linhas que deslizam', await visible(phone, '#mov-filter-account') &&
    await slides('#mov-actions') && await noHorizontalScroll(phone));
  await phone.fill('#mov-search', 'mercearia');
  await pause(phone, 500);
  await phone.locator('#tab-mov .mov-top').screenshot({ path: path.join(OUT, 'telemovel-filtros.png') });
  await phone.click('#mov-filter-out > summary');
  await pause(phone, 150);
  check('telemóvel: a lista de um filtro abre dentro do ecrã', await phone.locator('#mov-filter-out .multi-panel').evaluate(e => {
    const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }) &&
    await noHorizontalScroll(phone));
  await shot(phone, 'telemovel-filtro-aberto');
  await phone.click('#mov-filter-out > summary');
  const stats = await phone.$$eval('#tab-mov .stats .stat', els => els.map(e => Math.round(e.getBoundingClientRect().left)));
  check('telemóvel: os 4 indicadores em 2×2', stats.length === 4 && stats[0] === stats[2] && stats[1] === stats[3] && stats[0] < stats[1], stats.join());
  const small = await phone.$$eval('.mobile-bar button, #mov-actions button, .mov-top .seg button, .mov-top .nav-btn', els =>
    els.filter(e => e.offsetParent && e.getBoundingClientRect().height < 44).map(e => e.textContent.trim() || e.className));
  check('telemóvel: os botões do topo e da barra dos Movimentos com 44 px ou mais', small.length === 0, small.join(' | '));
  // valores compridos: na faixa dos indicadores, o comprido cabe e os 4 ficam do mesmo tamanho (o fitValues põe na faixa o
  // --chars do mais comprido); a 320 px, um património de milhões cabe na barra lateral aberta
  await phone.evaluate(() => { document.getElementById('mov-in').textContent = '+12 345 678,90 €'; });
  await pause(phone, 100);
  // (o tamanho vem da largura de cada indicador: a divisória de 1 px da 2.ª coluna dá uma décima de píxel de diferença)
  const fit = await phone.$$eval('#tab-mov .stats .stat-value', els => els.map(e => ({ size: parseFloat(getComputedStyle(e).fontSize), over: e.scrollWidth > e.clientWidth })));
  const sizes = fit.map(f => f.size);
  check('telemóvel: um valor comprido cabe no indicador e os 4 ficam do mesmo tamanho', fit.length === 4 && fit.every(f => !f.over) &&
    Math.max(...sizes) - Math.min(...sizes) < 0.5 && Math.max(...sizes) < 26, JSON.stringify(fit));
  await phone.setViewportSize({ width: 320, height: 700 });
  await phone.click('#menu-btn');
  await pause(phone);
  await phone.evaluate(() => { document.querySelector('#sidebar .side-total-value').textContent = '−12 345 678,90 €'; });
  await pause(phone, 100);
  const side = await phone.locator('#sidebar .side-total-value').evaluate(e => ({ over: e.scrollWidth > e.clientWidth, size: getComputedStyle(e).fontSize }));
  check('telemóvel: a 320 px, um património de milhões cabe na barra lateral', !side.over && parseFloat(side.size) < 28, JSON.stringify(side));
  await phone.keyboard.press('Escape');
  await phone.close();
}
const mobileSafeHome = '#sidebar .logo-btn';

// ── a grelha do período, o que fica escolhido nos Movimentos e o número de coisas por ver, no PC e no telemóvel ──
async function runPeriod(browser, label, viewport, SITE) {
  const mobile = viewport.width <= 960;
  const page = await browser.newPage({ viewport });
  const { data } = await setup(page, true, label);
  // um movimento de há 12 meses (é sempre no ano anterior): a grelha dos meses tem dois anos
  data.transactions.push({ id: `TX_${day(12, 20)}_${hex(990)}`, kind: 'transaction', date: day(12, 20), direction: 'out', amount: 40,
    category: 'Casa', description: 'Tinta', account_id: ORDEM, approx: false });
  await page.goto(SITE + '/');
  await login(page);
  // dispensar um aviso tira 1 ao número
  const before = Number(await page.textContent('#home-badge'));
  await page.locator('[data-alert-dismiss]').first().click();
  await pause(page);
  const after = Number(await page.textContent('#home-badge'));
  check(`${label}: dispensar um aviso tira 1 ao número`, before > 1 && after === before - 1, `${before} → ${after}`);

  await page.click('.home-card[data-go="mov"]');
  await pause(page);
  const label0 = await page.textContent('#mov-period-label');
  await page.click('#mov-period-label');
  await pause(page);
  const grid = await page.evaluate(() => {
    const el = document.querySelector('.period-pop'), r = el?.getBoundingClientRect();
    return el && { n: el.querySelectorAll('.period-opt').length, active: el.querySelector('.period-opt.active')?.dataset.periodPick,
      current: el.querySelector('.period-opt.current')?.dataset.periodPick, focus: document.activeElement?.dataset.periodPick,
      year: el.querySelector('.period-pop-head b').textContent, empty: el.querySelectorAll('.period-opt.no-moves').length,
      inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, expanded: $('#mov-period-label').getAttribute('aria-expanded'),
      heights: [...new Set([...el.querySelectorAll('.period-opt')].map(o => Math.round(o.getBoundingClientRect().height)))] };
  });
  check(`${label}: o mês abre a grelha dos 12 meses, com o escolhido, o de hoje e o foco nele`, grid && grid.n === 12 &&
    grid.active === monthsAgo(0) && grid.current === monthsAgo(0) && grid.focus === monthsAgo(0) && grid.expanded === 'true' &&
    grid.year === monthsAgo(0).slice(0, 4) && grid.empty > 0 && grid.inside && grid.heights.length === 1 && (mobile ? grid.heights[0] === 44 : grid.heights[0] <= 44),
    JSON.stringify(grid));
  await shot(page, `${label}-grelha-meses`);
  // o ano anterior e de volta (a grelha não fecha); o 1.º ano dos movimentos não tem ‹ e o de hoje não tem ›
  const nextOff = await page.isDisabled('.period-pop [data-period-year="1"]');
  await page.click('.period-pop [data-period-year="-1"]');
  await pause(page, 150);
  const prevYear = await page.textContent('.period-pop-head b'), prevOff = await page.isDisabled('.period-pop [data-period-year="-1"]');
  const oldHas = await page.$$eval('.period-pop .period-opt:not(.no-moves)', els => els.map(e => e.dataset.periodPick));
  // os meses do ano anterior com movimentos nos dados inventados (de janeiro a maio, também alguns dos últimos 6 meses)
  const wantOld = [...new Set(data.transactions.map(t => t.date.slice(0, 7)).filter(m => m.startsWith(prevYear + '-')))].sort();
  await page.click('.period-pop [data-period-year="1"]');
  await pause(page, 150);
  check(`${label}: as setas da grelha mudam de ano sem a fechar, só até onde há movimentos`, nextOff && prevOff &&
    prevYear === String(Number(monthsAgo(0).slice(0, 4)) - 1) && oldHas.join() === wantOld.join() && oldHas.includes(monthsAgo(12)) &&
    await visible(page, '.period-pop') && (await page.textContent('.period-pop-head b')) === monthsAgo(0).slice(0, 4),
    JSON.stringify({ prevYear, nextOff, prevOff, oldHas, wantOld }));
  // escolher o mês de há 3 meses (se for no ano anterior, vai-se primeiro para lá)
  if (monthsAgo(3).slice(0, 4) !== monthsAgo(0).slice(0, 4)) await page.click('.period-pop [data-period-year="-1"]');
  await page.click(`.period-pop [data-period-pick="${monthsAgo(3)}"]`);
  await pause(page);
  const want3 = await page.evaluate(m => monthLabel(m), monthsAgo(3));
  check(`${label}: escolher um mês na grelha fecha-a e mostra esse mês`, !(await visible(page, '.period-pop')) &&
    (await page.textContent('#mov-period-label')) === want3 && await page.evaluate(() => document.activeElement?.id) === 'mov-period-label' &&
    label0 !== want3, await page.textContent('#mov-period-label'));
  await page.click('#mov-period-label');
  await pause(page, 150);
  await page.keyboard.press('Escape');
  await pause(page, 150);
  const escOk = !(await visible(page, '.period-pop')) && await page.evaluate(() => document.activeElement?.id) === 'mov-period-label';
  await page.click('#mov-period-label');
  await pause(page, 150);
  await page.mouse.click(5, viewport.height - 5);
  await pause(page, 150);
  check(`${label}: a grelha fecha com Esc e ao carregar fora`, escOk && !(await visible(page, '.period-pop')) &&
    await page.getAttribute('#mov-period-label', 'aria-expanded') === 'false');

  // a conta, a pesquisa e o mês escolhido ficam depois de um F5
  await page.selectOption('#mov-filter-account', POUP);
  await page.fill('#mov-search', 'Para a');
  await pause(page, 500);
  await page.reload();
  await pause(page, 900);
  const kept = await page.evaluate(() => ({ label: $('#mov-period-label').textContent, account: $('#mov-filter-account').value,
    search: $('#mov-search').value, mode: $('#mov-period-mode .active').dataset.mode, rows: $$('#mov-table tbody tr').length }));
  check(`${label}: depois do F5, o mesmo mês, a mesma conta e a mesma pesquisa`, kept.label === want3 && kept.account === POUP &&
    kept.search === 'Para a' && kept.mode === 'month' && kept.rows === 1, JSON.stringify(kept));
  // o "Ano" também fica; e a grelha passa a ser a dos anos
  await page.click('#mov-period-mode [data-mode="year"]');
  await pause(page);
  await page.reload();
  await pause(page, 900);
  await page.click('#mov-period-label');
  await pause(page, 150);
  const years = await page.$$eval('.period-pop .period-opt', els => els.map(e => e.textContent));
  const yearsOk = await page.evaluate(() => $('#mov-period-mode .active').dataset.mode) === 'year' && years.length >= 1 &&
    years.every(y => /^[0-9]{4}$/.test(y)) && years.at(-1) === monthsAgo(0).slice(0, 4) && !(await visible(page, '.period-pop-head'));
  await page.click(`.period-pop [data-period-pick^="${years[0]}-"]`);
  await pause(page);
  check(`${label}: o "Ano" fica depois do F5 e a grelha mostra os anos`, yearsOk &&
    (await page.textContent('#mov-period-label')) === years[0], years.join());
  // um valor estragado à mão no armazenamento do separador: volta ao de entrar, sem erros
  await page.evaluate(() => sessionStorage.setItem('ledger.movView', '{"mode":"semana",'));
  await page.reload();
  await pause(page, 900);
  const reset = await page.evaluate(() => ({ label: $('#mov-period-label').textContent, mode: $('#mov-period-mode .active').dataset.mode,
    want: monthLabel(thisMonth()), account: $('#mov-filter-account').value, search: $('#mov-search').value }));
  check(`${label}: um valor estragado volta a "Mês" (o de agora), sem filtros`, reset.label === reset.want && reset.mode === 'month' &&
    reset.account === '' && reset.search === '', JSON.stringify(reset));
  // sair esquece: quem entrar a seguir começa em "Mês", sem filtros
  await page.selectOption('#mov-filter-account', ORDEM);
  await page.fill('#mov-search', 'Café');
  await pause(page, 500);
  await sideClick(page, mobile, '#logout-btn');
  const gone = await page.evaluate(() => sessionStorage.getItem('ledger.movView'));
  await login(page);
  await page.click('.home-card[data-go="mov"]');
  await pause(page);
  const fresh = await page.evaluate(() => ({ label: $('#mov-period-label').textContent, want: monthLabel(thisMonth()),
    account: $('#mov-filter-account').value, search: $('#mov-search').value }));
  check(`${label}: sair esquece o que estava escolhido nos Movimentos`, gone === null && fresh.label === fresh.want &&
    fresh.account === '' && fresh.search === '', JSON.stringify({ gone, ...fresh }));
  check(`${label}: Movimentos sem scroll horizontal`, await noHorizontalScroll(page));
  // capturas no tema escuro: a grelha e o número de coisas por ver (no telemóvel, com a barra lateral aberta)
  await page.evaluate(() => localStorage.setItem('ledger.theme', 'dark'));
  await page.reload();
  await pause(page, 900);
  await page.click('#mov-period-label');
  await pause(page, 150);
  await shot(page, `${label}-grelha-escuro`);
  await page.keyboard.press('Escape');
  if (mobile) { await page.click('#menu-btn'); await pause(page); }
  await shot(page, `${label}-numero-escuro`);
  await page.close();
}

async function runNonAdmin(browser, SITE) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await setup(page, false, 'sem-admin');
  await page.goto(SITE + '/#admin');
  await login(page);
  check('sem admin: entra na página inicial, sem Utilizadores', await visible(page, '#tab-home') && !(await visible(page, '#tab-admin')) &&
    !(await visible(page, '.home-card[data-go="admin"]')) && !(await visible(page, '#sidebar [data-go="admin"]')));
  await page.evaluate(() => { location.hash = '#admin'; });
  await pause(page);
  check('sem admin: #admin à mão → página inicial', await visible(page, '#tab-home') && !(await visible(page, '#tab-admin')));
  await page.close();
}

// ── os Investimentos num ano (Ano / Sempre, as setas, a grelha dos anos e o que fica depois de um F5), no PC e no telemóvel ──
async function runInvYear(browser, label, viewport, SITE) {
  const mobile = viewport.width <= 960;
  const page = await browser.newPage({ viewport });
  const { data } = await setup(page, true, label);
  const Y = monthsAgo(0).slice(0, 4), PY = String(Number(Y) - 1);
  // um 2.º investimento com um aporte e um valor há 12 meses (é sempre no ano anterior) e um resgate do fundo este mês
  const OBR = 'INV_' + hex(2);
  data.investments.push({ id: OBR, kind: 'investment', name: 'Fundo de obrigações', inv_type: 'Obrigações', notes: '', archived: false });
  data.inv_moves.push({ id: `IMV_${day(12, 8)}_${hex(991)}`, kind: 'inv_move', investment_id: OBR, date: day(12, 8), move: 'contribution',
    amount: 1000, description: 'Aporte', approx: false },
  { id: `IMV_${day(0, 1)}_${hex(992)}`, kind: 'inv_move', investment_id: ETF, date: day(0, 1), move: 'withdrawal', amount: 300,
    description: 'Venda', approx: false });
  data.valuations.push({ id: `VAL_${hex(2)}_${monthsAgo(12)}`, kind: 'valuation', investment_id: OBR, month: monthsAgo(12), value: 1010 });
  const sumOf = (move, year, id = '') => data.inv_moves.filter(x => x.move === move && x.date.startsWith(year) && (!id || x.investment_id === id))
    .reduce((s2, x) => s2 + x.amount, 0);
  await page.goto(SITE + '/');
  await login(page);
  await sideClick(page, mobile, '.side-link[data-go="inv"]');
  const cards = () => page.evaluate(() => ['invested', 'value', 'gain', 'year'].map(k => [$(`#inv-${k}-label`).textContent, $(`#inv-${k}`).textContent]));
  const start = await page.evaluate(() => ({ mode: $('#inv-period-mode .active').dataset.mode, nav: !$('#inv-period-nav').classList.contains('hidden') }));
  const all = await cards();
  check(`${label}: os Investimentos começam em "Sempre", como antes`, start.mode === 'all' && !start.nav && all[0][0] === 'Total investido' &&
    all[3][0] === 'Aportes este ano', JSON.stringify({ start, all }));

  // "Ano": os cartões e as tabelas passam a ser do ano de hoje; os gráficos ficam
  await page.click('#inv-period-mode [data-mode="year"]');
  await pause(page);
  const yr = await page.evaluate(([Y, inY, outY]) => ({ label: $('#inv-period-label').textContent, cards: ['invested', 'value', 'gain', 'year'].map(k => [$(`#inv-${k}-label`).textContent, $(`#inv-${k}`).textContent]),
    want: [eur(inY), eur(outY)], sold: $('#inv-year-sub').textContent, tableTitle: $('#inv-table-title').textContent,
    heads: [...document.querySelectorAll('#inv-table thead th')].map(t => t.textContent),
    imvTitle: $('#imv-table-title').textContent, imvDates: [...document.querySelectorAll('#imv-table tbody tr td.date')].map(t => t.textContent),
    charts: ['chart-inv-value', 'chart-inv-contrib', 'chart-inv-gain'].every(id => document.getElementById(id).getBoundingClientRect().height > 50),
    nextOff: $('#inv-period-nav [data-step="1"]').disabled }), [Y, sumOf('contribution', Y), sumOf('withdrawal', Y)]);
  const imvInYear = data.inv_moves.filter(x => x.date.startsWith(Y)).length;
  check(`${label}: "Ano" mostra o investido, o valor de hoje, o ganho e o vendido deste ano`, yr.label === Y &&
    yr.cards[0][0] === `Investido em ${Y}` && yr.cards[0][1] === yr.want[0] && yr.cards[1][0] === 'Valor hoje' &&
    yr.cards[2][0] === `Ganho / perda em ${Y}` && yr.cards[3][0] === `Vendido em ${Y}` && yr.cards[3][1] === yr.want[1] &&
    /^(ganho|perda) de .+ nas vendas$/.test(yr.sold) && yr.nextOff, JSON.stringify(yr));
  check(`${label}: num ano, as tabelas são desse ano e os gráficos ficam`, yr.tableTitle === `Os teus investimentos em ${Y}` &&
    yr.heads.includes('Vendido') && yr.heads.includes(`Fim de ${PY}`) && !yr.heads.includes('Por ano') &&
    yr.imvTitle === `Aportes e resgates em ${Y}` && yr.imvDates.length === imvInYear && yr.charts, JSON.stringify(yr));
  check(`${label}: Investimentos num ano sem scroll horizontal`, await noHorizontalScroll(page));
  await shot(page, `${label}-ano`);

  // ‹ vai para o ano anterior (o 1.º com dados: não tem ‹)
  await page.click('#inv-period-nav [data-step="-1"]');
  await pause(page);
  const prev = await page.evaluate(([inPY]) => ({ label: $('#inv-period-label').textContent, value: $('#inv-value-label').textContent,
    invested: $('#inv-invested').textContent, want: eur(inPY), prevOff: $('#inv-period-nav [data-step="-1"]').disabled,
    names: [...document.querySelectorAll('#inv-table tbody tr:not(.year-total) .li-name')].map(a => a.textContent) }), [sumOf('contribution', PY)]);
  check(`${label}: ‹ mostra o ano anterior, até ao 1.º com dados`, prev.label === PY && prev.value === `Valor no fim de ${PY}` &&
    prev.invested === prev.want && prev.prevOff && prev.names.includes('Fundo de obrigações'), JSON.stringify(prev));

  // a grelha dos anos: os dois anos, o escolhido marcado; escolher o de hoje fecha-a
  await page.click('#inv-period-label');
  await pause(page, 150);
  const grid = await page.evaluate(() => {
    const el = document.querySelector('.period-pop');
    return el && { years: [...el.querySelectorAll('.period-opt')].map(o => o.textContent), active: el.querySelector('.period-opt.active')?.textContent,
      head: !!el.querySelector('.period-pop-head'), expanded: $('#inv-period-label').getAttribute('aria-expanded'),
      heights: [...new Set([...el.querySelectorAll('.period-opt')].map(o => Math.round(o.getBoundingClientRect().height)))] };
  });
  check(`${label}: o ano abre a grelha dos anos`, grid && grid.years.join() === [PY, Y].join() && grid.active === PY && !grid.head &&
    grid.expanded === 'true' && grid.heights.length === 1 && (mobile ? grid.heights[0] === 44 : grid.heights[0] <= 44), JSON.stringify(grid));
  await page.click(`.period-pop [data-period-pick^="${Y}-"]`);
  await pause(page);
  check(`${label}: escolher na grelha fecha-a e mostra esse ano`, !(await visible(page, '.period-pop')) &&
    (await page.textContent('#inv-period-label')) === Y && await page.evaluate(() => document.activeElement?.id) === 'inv-period-label');

  // um investimento no filtro: os cartões são só dele; o ano, o filtro e o "Ano" ficam depois de um F5
  await page.selectOption('#inv-filter', ETF);
  await pause(page);
  await page.reload();
  await pause(page, 900);
  const kept = await page.evaluate(([inY]) => ({ tab: !$('#tab-inv').classList.contains('hidden'), mode: $('#inv-period-mode .active').dataset.mode,
    label: $('#inv-period-label').textContent, filter: $('#inv-filter').value, invested: $('#inv-invested').textContent, want: eur(inY) }),
    [sumOf('contribution', Y, ETF)]);
  check(`${label}: depois do F5, o mesmo ano e o mesmo investimento`, kept.tab && kept.mode === 'year' && kept.label === Y &&
    kept.filter === ETF && kept.invested === kept.want, JSON.stringify(kept));
  // um valor estragado volta a "Sempre", na carteira completa
  await page.evaluate(() => sessionStorage.setItem('ledger.invView', '{"mode":"mês","year":"20x6"}'));
  await page.reload();
  await pause(page, 900);
  const reset = await page.evaluate(() => ({ mode: $('#inv-period-mode .active').dataset.mode, filter: $('#inv-filter').value,
    label: $('#inv-invested-label').textContent }));
  check(`${label}: um valor estragado volta a "Sempre"`, reset.mode === 'all' && reset.filter === '' && reset.label === 'Total investido',
    JSON.stringify(reset));
  // "Sempre" volta às tabelas de sempre; sair esquece o "Ano"
  await page.click('#inv-period-mode [data-mode="year"]');
  await pause(page);
  await page.click('#inv-period-mode [data-mode="all"]');
  await pause(page);
  const back = await page.evaluate(() => ({ title: $('#inv-table-title').textContent, heads: [...document.querySelectorAll('#inv-table thead th')].map(t => t.textContent),
    imvTitle: $('#imv-table-title').textContent, nav: $('#inv-period-nav').classList.contains('hidden') }));
  check(`${label}: "Sempre" volta aos cartões e às tabelas de sempre`, back.title === 'Os teus investimentos' && back.heads.includes('Por ano') &&
    back.imvTitle === 'Aportes e resgates' && back.nav, JSON.stringify(back));
  await page.click('#inv-period-mode [data-mode="year"]');
  await pause(page);
  await sideClick(page, mobile, '#logout-btn');
  const gone = await page.evaluate(() => sessionStorage.getItem('ledger.invView'));
  await login(page);
  await sideClick(page, mobile, '.side-link[data-go="inv"]');
  const fresh = await page.evaluate(() => $('#inv-period-mode .active').dataset.mode);
  check(`${label}: sair esquece o ano dos Investimentos`, gone === null && fresh === 'all', JSON.stringify({ gone, fresh }));
  // captura no tema escuro, num ano
  await page.evaluate(() => localStorage.setItem('ledger.theme', 'dark'));
  await page.click('#inv-period-mode [data-mode="year"]');
  await page.reload();
  await pause(page, 900);
  await shot(page, `${label}-ano-escuro`);
  await page.close();
}

// ── investimentos fechados (no PC): com histórico não se apagam; só se fecham a 0 €; fechados, saem das listas ──
async function runInvClose(browser, SITE) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const { data, posts } = await setup(page, true, 'investimentos fechados');
  // um investimento já todo vendido (1000 € postos e 1100 € tirados: vale 0 €) e um criado por engano, sem nada
  const VENDIDO = 'INV_' + hex(3), ENGANO = 'INV_' + hex(4);
  data.investments.push({ id: VENDIDO, kind: 'investment', name: 'Ações vendidas', inv_type: 'Ações', notes: '', archived: false },
    { id: ENGANO, kind: 'investment', name: 'Criado por engano', inv_type: 'ETF', notes: '', archived: false });
  data.inv_moves.push({ id: `IMV_${day(12, 3)}_${hex(993)}`, kind: 'inv_move', investment_id: VENDIDO, date: day(12, 3), move: 'contribution',
    amount: 1000, description: '', approx: false },
  { id: `IMV_${day(1, 3)}_${hex(994)}`, kind: 'inv_move', investment_id: VENDIDO, date: day(1, 3), move: 'withdrawal', amount: 1100,
    description: 'Venda', approx: false });
  await page.goto(SITE + '/');
  await login(page);
  await sideClick(page, false, '.side-link[data-go="inv"]');
  const toastText = () => page.textContent('#toast');
  const closedBox = page.locator('#modal label', { hasText: 'Investimento fechado' });

  // com aportes e valores: sem "Apagar"; fechar a valer mais de 0 € não deixa (diz o que fazer primeiro)
  await page.click(`[data-edit-inv="${ETF}"]`);
  await pause(page, 300);
  const noDelete = !(await page.locator('#modal-footer button', { hasText: 'Apagar investimento' }).count());
  await closedBox.click();
  const before = posts.length;
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 400);
  const err = await page.textContent('#modal .form-error');
  await shot(page, 'investimentos-fechar-com-valor');
  check('investimentos: com histórico não há "Apagar"; fechar a valer mais de 0 € pede primeiro a venda de tudo', noDelete &&
    /^Ainda vale .+ regista primeiro a venda de tudo/.test(err) && posts.length === before && await visible(page, '#modal'), err);
  await page.keyboard.press('Escape');
  await pause(page, 300);

  // a 0 €, fecha-se: vai para "Investimentos fechados", sai dos aportes e do "Atualizar mês"; no filtro fica, com "(fechado)"
  await page.click(`[data-edit-inv="${VENDIDO}"]`);
  await pause(page, 300);
  await closedBox.click();
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 600);
  const saved = posts.at(-1).items[0];
  const after = await page.evaluate(v => ({ open: [...document.querySelectorAll('#inv-table > table .li-name')].map(a => a.textContent),
    summary: $('#inv-table details.closed-invs > summary')?.textContent,
    closed: [...document.querySelectorAll('#inv-table details.closed-invs .li-name')].map(a => a.textContent),
    filter: [...$('#inv-filter').options].find(o => o.value === v)?.textContent }), VENDIDO);
  check('investimentos: a 0 € fecha-se e passa para "Investimentos fechados"', saved.id === VENDIDO && saved.archived === true &&
    (await toastText()).startsWith('Investimento fechado') && !after.open.includes('Ações vendidas') &&
    after.summary === 'Investimentos fechados (1)' && after.closed.join() === 'Ações vendidas' && after.filter === 'Ações vendidas (fechado)',
    JSON.stringify(after));
  await page.click('#tab-inv [data-action="imv-new"]');
  await pause(page, 300);
  const moveOpts = await page.$$eval('#modal select option', os => os.map(o => o.textContent));
  await page.keyboard.press('Escape');
  await pause(page, 300);
  await page.click('#tab-inv [data-action="inv-month"]');
  await pause(page, 300);
  const gridRows = await page.$$eval('#ig-rows tr', trs => trs.map(t => t.dataset.id));
  await page.keyboard.press('Escape');
  await pause(page, 300);
  check('investimentos: o fechado sai dos aportes e do "Atualizar mês"', moveOpts.length > 0 && !moveOpts.some(o => o.startsWith('Ações vendidas')) &&
    gridRows.length > 0 && !gridRows.includes(VENDIDO), JSON.stringify({ moveOpts, gridRows }));

  // um vazio apaga-se (com "Anular")
  await page.click(`[data-edit-inv="${ENGANO}"]`);
  await pause(page, 300);
  await page.locator('#modal-footer button', { hasText: 'Apagar investimento' }).click();
  await pause(page, 300);
  await page.click('#modal-footer button.primary');
  await pause(page, 500);
  check('investimentos: um vazio apaga-se, com "Anular"', !data.investments.some(i => i.id === ENGANO) &&
    (await toastText()).startsWith('Investimento apagado'));

  // reabrir: volta à tabela dos abertos
  await page.locator('#inv-table details.closed-invs > summary').click();
  await page.locator('#inv-table details.closed-invs').scrollIntoViewIfNeeded();
  await shot(page, 'investimentos-fechados');
  await page.click(`[data-edit-inv="${VENDIDO}"]`);
  await pause(page, 300);
  await closedBox.click();
  await page.click('#modal-footer button[type=submit]');
  await pause(page, 600);
  const reopened = await page.evaluate(() => ({ open: [...document.querySelectorAll('#inv-table > table .li-name')].map(a => a.textContent),
    closed: !!$('#inv-table details.closed-invs') }));
  check('investimentos: desmarcar reabre', posts.at(-1).items[0].archived === false && (await toastText()).startsWith('Investimento reaberto') &&
    reopened.open.includes('Ações vendidas') && !reopened.closed, JSON.stringify(reopened));
  check('investimentos fechados: sem scroll horizontal', await noHorizontalScroll(page));
  // com todos fechados (só nesta página), o "Atualizar mês" diz que não há abertos e o "Guardar mês" não rebenta
  await page.evaluate(() => { D.investments.forEach(i => { i.archived = true; }); });
  await page.click('#tab-inv [data-action="inv-month"]');
  await pause(page, 300);
  // num mês sem nada (os fechados com algo nesse mês aparecem, para o poder corrigir)
  await page.fill('#ig-month', `${Number(monthsAgo(0).slice(0, 4)) - 3}-01`);
  await page.dispatchEvent('#ig-month', 'change');
  await pause(page, 200);
  const noneOpen = await page.textContent('#ig-rows');
  await page.locator('#modal-footer button', { hasText: 'Guardar mês' }).click();
  await pause(page, 300);
  check('investimentos: todos fechados, o "Atualizar mês" diz que não há abertos e não há nada para guardar',
    noneOpen.includes('Nesse mês não há investimentos abertos') && (await page.textContent('#ig-err')) === 'Não há nada para guardar', noneOpen);
  await page.keyboard.press('Escape');
  await page.close();
}

// ── a retrospetiva do ano, o mapa do ano e a janela de uma categoria ──
// Com um ano inteiro de dados inventados (o anterior ao de hoje) e o "hoje" da app mudado (todayISO), para dar o mesmo em
// qualquer dia em que o teste corra: o cartão da retrospetiva só aparece de 15 de dezembro a 31 de janeiro.
async function runYearStory(browser, label, viewport, SITE) {
  const mobile = viewport.width <= 960, Y = NOW.getFullYear() - 1;
  const page = await browser.newPage({ viewport, colorScheme: mobile ? 'dark' : 'light' });
  const { data } = await setup(page, false, label);
  let seq = 7000;
  const tx = (date, direction, amount, category, description, extra = {}) => ({ id: `TX_${date}_${hex(seq++)}`, kind: 'transaction', date, direction,
    amount, category, description, account_id: ORDEM, approx: false, ...extra });
  const ODD = '<img src=x onerror=alert(1)>';   // numa categoria e em descrições: tem de aparecer escrito, nunca ser lido como HTML
  const jantar = tx(`${Y}-06-15`, 'out', 80, 'Restauração', `Jantar ${ODD}`, { due: 60 });
  Object.assign(data, { loans: [], loan_balances: [], properties: [], goals: [], reservations: [], alloc_targets: [],
    budgets: [{ id: 'BUD_' + hex(1), kind: 'budget', category: 'Supermercado', amount: 250, period: 'month' }],
    inv_moves: [{ id: `IMV_${Y}-02-10_${hex(1)}`, kind: 'inv_move', investment_id: ETF, date: `${Y}-02-10`, move: 'contribution', amount: 1000, description: 'Aporte', approx: false }],
    valuations: [{ id: `VAL_${hex(1)}_${Y}-12`, kind: 'valuation', investment_id: ETF, month: `${Y}-12`, value: 1150 }],
    transactions: [tx(`${Y - 1}-12-05`, 'in', 500, 'Salário', 'Ordenado'), jantar, tx(`${Y}-06-17`, 'in', 60, 'Transferências in', 'MB WAY', { refund_of: jantar.id }),
      tx(`${Y}-05-12`, 'out', 900, ODD, `Férias ${ODD}`), tx(`${Y}-06-15`, 'transfer', 100, 'Transferência', 'Para a poupança', { to_account_id: POUP }),
      tx(`${Y}-09-09`, 'out', 3, ODD, 'Teste'), ...['Livros', 'Saúde', 'Casa', 'Roupa', 'Presentes', 'Jogos'].map((c, i) => tx(`${Y}-10-1${i}`, 'out', 10 + i, c, 'Loja'))] });
  for (let m = 1; m <= 12; m++) {
    data.transactions.push(tx(`${Y}-${pad(m)}-01`, 'in', 1500, 'Salário', 'Ordenado'), tx(`${Y}-${pad(m)}-02`, 'out', 400, 'Habitação', 'Renda'),
      tx(`${Y}-${pad(m)}-08`, 'out', 90 + m, 'Supermercado', `Mercearia ${m}`), tx(`${Y}-${pad(m)}-20`, 'out', 30, 'Supermercado', 'Mercado'));
  }
  await page.goto(SITE + '/');
  await login(page);
  const today = iso => page.evaluate(d => { todayISO = () => d; renderAll(); }, iso);
  const storyOpen = () => page.evaluate(() => $('#story').open);
  const screenId = () => page.getAttribute('#story [data-story-screen]', 'data-story-screen');

  // o cartão da página inicial: só naqueles dias
  await today(`${Y}-12-14`);
  const before = await visible(page, '#story-card');
  await today(`${Y}-12-15`);
  const december = await page.textContent('#story-card-title');
  const seen = await visible(page, '#story-card');
  await today(`${Y + 1}-02-01`);
  const february = await visible(page, '#story-card');
  await today(`${Y + 1}-01-10`);
  check(`${label}: o cartão da retrospetiva só aparece de 15 de dezembro a 31 de janeiro`, !before && seen && december === `O teu ${Y} até agora` && !february
    && (await visible(page, '#story-card')) && (await page.textContent('#story-card-title')) === `O teu ${Y}`, december);
  check(`${label}: página inicial com o cartão, sem scroll horizontal`, await noHorizontalScroll(page));
  await shot(page, `${mobile ? 'telemovel' : 'pc'}-retrospetiva-cartao`);

  // os ecrãs: com o botão, com as setas e a carregar no ecrã (na parte esquerda volta atrás)
  await page.click('#story-card-open');
  await pause(page, 400);
  const ids = [await screenId()];
  await page.click('#story-next'); ids.push(await screenId());
  await pause(page, 350);
  await shot(page, `${mobile ? 'telemovel' : 'pc'}-retrospetiva-patrimonio`);
  await page.keyboard.press('ArrowRight'); ids.push(await screenId());
  const box = await page.locator('#story-screen').boundingBox();
  await page.mouse.click(box.x + box.width * 0.8, box.y + 20); ids.push(await screenId());
  await page.mouse.click(box.x + box.width * 0.1, box.y + 20);
  const back = await screenId();
  await page.keyboard.press('ArrowRight');
  const storyHtml = async () => [await page.textContent('#story-screen'), await page.locator('#story img').count()];
  const top3 = await storyHtml();
  await page.click('#story-next'); ids.push(await screenId());
  const biggest = await storyHtml();
  check(`${label}: na retrospetiva, uma categoria e uma descrição com HTML aparecem como texto`, top3[0].includes(ODD) && !top3[1]
    && biggest[0].includes(`Férias ${ODD} (${ODD})`) && !biggest[1], biggest[0]);
  for (let i = 0; i < 2; i++) { await page.click('#story-next'); ids.push(await screenId()); }
  check(`${label}: a retrospetiva passa os ecrãs por ordem (botão, setas e toque)`, ids.join() === 'start,networth,month,category,biggest,investments,end' && back === 'month', ids.join());
  const end = await page.evaluate(() => ({ next: $('#story-next').disabled, focus: document.activeElement.id, text: $('#story-screen').textContent,
    fits: $('#story-screen').scrollWidth <= $('#story-screen').clientWidth && $('#story').getBoundingClientRect().width <= innerWidth }));
  await page.keyboard.press('ArrowLeft');
  check(`${label}: no último ecrã o "Seguinte" desliga-se, as setas continuam a funcionar e nada sai do ecrã`, end.next && end.focus === 'story-prev' && end.fits
    && (await screenId()) === 'investments', JSON.stringify(end));
  await page.keyboard.press('ArrowRight');
  await page.locator('#story button', { hasText: 'Ver outra vez' }).click();
  const again = await screenId();
  // com pouca altura, os ecrãs têm scroll: descer num não pode deixar o seguinte a meio
  await page.setViewportSize({ width: viewport.width, height: 360 });
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
  const down = await page.evaluate(() => { $('#story-screen').scrollTop = 999; return $('#story-screen').scrollTop; });
  await page.click('#story-next');
  const up = await page.evaluate(() => $('#story-screen').scrollTop);
  check(`${label}: num ecrã baixo, cada ecrã da retrospetiva começa em cima`, down > 0 && up === 0 && (await screenId()) === 'category', `${down} → ${up}`);
  await page.setViewportSize(viewport);
  await page.keyboard.press('Escape');
  check(`${label}: "Ver outra vez" volta ao início e o Esc fecha`, again === 'start' && !(await storyOpen()));
  await page.click('#story-card-open');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.locator('#story button', { hasText: 'Ver o Resumo do ano' }).click();
  await pause(page, 400);
  check(`${label}: "Ver o Resumo do ano" fecha a retrospetiva e abre esse ano`, !(await storyOpen()) && (await visible(page, '#tab-year')) && (await page.textContent('#year-label')) === String(Y));

  // o mapa do ano
  const map = await page.evaluate(y => ({ days: $$('#year-map button.ymap-day').length, later: $$('#year-map .later').length, stops: $$('#year-map [tabindex="0"]').length,
    dinner: $(`#year-map [data-day="${y}-06-15"]`).title, rent: $(`#year-map [data-day="${y}-01-02"]`).className, trip: $(`#year-map [data-day="${y}-05-12"]`).className, none: $(`#year-map [data-day="${y}-01-03"]`).title,
    after: $('#year-map').closest('.year-section').previousElementSibling.querySelector('.panel-title').textContent }), Y);
  const daysOfYear = new Date(Y, 1, 29).getMonth() === 1 ? 366 : 365;
  check(`${label}: o mapa do ano tem um quadradinho por dia, com os gastos já sem o que foi devolvido, a seguir ao "Mês a mês"`, map.days === daysOfYear && !map.later
    && map.stops === 1 && /15\/06\/\d{4}: 20,00/.test(map.dinner) && map.rent.includes('l3') && map.trip.includes('l4') && map.none.endsWith('sem gastos') && map.after === 'Mês a mês', JSON.stringify(map));
  check(`${label}: Resumo do ano com o mapa, sem scroll horizontal`, await noHorizontalScroll(page));
  await page.locator('#year-map').scrollIntoViewIfNeeded();
  await shot(page, `${mobile ? 'telemovel' : 'pc'}-mapa`);
  await page.click(`#year-map [data-day="${Y}-06-15"]`);
  await pause(page, 300);
  const dayText = await page.textContent('#modal-body');
  check(`${label}: carregar num dia mostra os movimentos dele`, (await page.textContent('#modal-title')).endsWith(`15 de junho de ${Y}`) && /Gastos do dia: 20,00/.test(dayText)
    && dayText.includes('devolveram-te 60,00') && dayText.includes('Conta à ordem → Poupança') && (await page.locator('#modal-body .mini-row').count()) === 2
    && dayText.includes(`Jantar ${ODD}`) && !(await page.locator('#modal img').count()), dayText.replace(/\s+/g, ' '));
  await page.keyboard.press('Escape');
  await page.focus(`#year-map [data-day="${Y}-06-15"]`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const moved = await page.evaluate(() => [document.activeElement.dataset.day, document.querySelectorAll('#year-map [tabindex="0"]').length]);
  check(`${label}: no mapa, as setas do teclado passam de dia em dia e de semana em semana`, moved[0] === `${Y}-06-23` && moved[1] === 1, moved.join());

  // a janela de uma categoria, a partir do Resumo do ano
  await page.locator('#year-report .cat-link', { hasText: 'Supermercado' }).click();
  await pause(page, 500);
  const cat = await page.evaluate(() => ({ title: $('#modal-title').textContent, text: $('#modal-body').textContent.replace(/\s+/g, ' '), chart: !!charts['chart-category'],
    bars: charts['chart-category']?.data.datasets.at(-1).data.length, places: $$('.cat-place').length }));
  check(`${label}: carregar numa categoria mostra os 12 meses, a média, os sítios e os maiores movimentos`, cat.title === 'Supermercado' && cat.chart && cat.bars === 12 && cat.places === 2
    && /Média por mês\s*126,50/.test(cat.text) && cat.text.includes('orçamento: 250') && cat.text.includes('12 vezes') && cat.text.includes(`Nos 12 meses até dezembro ${Y}`), cat.text.slice(0, 200));
  check(`${label}: a janela da categoria cabe no ecrã`, await page.evaluate(() => $('#modal-box').scrollWidth <= $('#modal-box').clientWidth && $('#modal-box').getBoundingClientRect().right <= innerWidth));
  await shot(page, `${mobile ? 'telemovel' : 'pc'}-categoria`);
  // o ✎ troca a janela pelo formulário; ao voltar a abrir a categoria, o gráfico é novo (e não o da janela que já não existe)
  await page.locator('#modal-body [data-edit-tx]').first().click();
  await pause(page, 200);
  const form = await page.textContent('#modal-title');
  await page.keyboard.press('Escape');
  await page.locator('#year-report .cat-link', { hasText: 'Supermercado' }).click();
  await pause(page, 400);
  const redrawn = await page.evaluate(() => charts['chart-category']?.canvas === $('#chart-category'));
  await page.keyboard.press('Escape');
  check(`${label}: o ✎ abre o movimento, e a categoria volta a abrir com o gráfico; ao fechar, o gráfico apaga-se`, /[Ee]ditar/.test(form) && redrawn
    && !(await page.evaluate(() => charts['chart-category'])), form);
  await page.locator('#year-report .cat-link', { hasText: '<img' }).click();
  await pause(page, 300);
  check(`${label}: uma categoria com HTML no nome aparece como texto`, (await page.textContent('#modal-title')) === ODD && !(await page.locator('#modal img, #year-report img').count()));
  await page.keyboard.press('Escape');
  await page.locator('#year-report .cat-link', { hasText: 'Salário' }).click();
  await pause(page, 300);
  const income = await page.textContent('#modal-body');
  check(`${label}: uma categoria de entradas também abre`, income.includes('De onde vem') && /1500,00/.test(income), income.slice(0, 80));
  await page.locator('#modal-footer button', { hasText: 'Ver os movimentos' }).click();
  await pause(page, 500);
  check(`${label}: "Ver os movimentos" abre os Movimentos só com essa categoria`, (await visible(page, '#tab-mov')) && await page.evaluate(() => S.movMode === 'all' && S.movCatIn.join() === 'Salário' && !S.movCatOut.length));

  // nos Movimentos: o gráfico "Gastos por categoria" (a barra e o nome ao lado; "Outras" não é uma categoria) e os orçamentos
  await page.evaluate(y => { Object.assign(S, { movMode: 'year', movAnchor: `${y}-03`, movCatIn: [] }); renderMovements(); }, Y);
  await page.locator('#chart-mov-cat').scrollIntoViewIfNeeded();
  await pause(page, 500);
  const at = i => page.evaluate(k => { const c = charts['chart-mov-cat'], r = c.canvas.getBoundingClientRect(); return { name: c.data.labels[k], n: c.data.labels.length,
    x: r.left + c.scales.x.left + 4, label: r.left + 12, y: r.top + c.scales.y.getPixelForValue(k) }; }, i);
  const first = await at(0), others = await at(8);
  await page.mouse.click(first.x, first.y);
  await pause(page, 300);
  const byBar = await page.evaluate(() => $('#modal').classList.contains('open') && $('#modal-title').textContent);
  await page.keyboard.press('Escape');
  await pause(page, 200);
  await page.mouse.click(first.label, first.y);
  await pause(page, 300);
  const byName = await page.evaluate(() => $('#modal').classList.contains('open') && $('#modal-title').textContent);
  await page.keyboard.press('Escape');
  await pause(page, 200);
  await page.mouse.click(others.x, others.y);
  await pause(page, 300);
  const byOthers = await page.evaluate(() => $('#modal').classList.contains('open'));
  check(`${label}: no gráfico dos gastos, a barra e o nome abrem a categoria; "Outras" não abre nada`, first.name === 'Habitação' && byBar === 'Habitação' && byName === 'Habitação'
    && others.name === 'Outras' && !byOthers, JSON.stringify({ byBar, byName, byOthers, others: others.name }));
  await page.locator('#budget-list .cat-link', { hasText: 'Supermercado' }).click();
  await pause(page, 300);
  const fromBudget = await page.textContent('#modal-body');
  check(`${label}: o nome num orçamento abre a categoria, nos 12 meses desse ano`, (await page.textContent('#modal-title')) === 'Supermercado' && fromBudget.includes(`Nos 12 meses até dezembro ${Y}`));
  await page.keyboard.press('Escape');

  // com os valores escondidos: nem no mapa, nem na janela, nem na retrospetiva aparece um valor em euros
  await sideClick(page, mobile, '#private-btn');
  if (mobile) { await page.keyboard.press('Escape'); await pause(page); }
  await sideClick(page, mobile, '.side-link[data-go="year"]');
  await pause(page, 300);
  const euros = /\d\s?€/;
  const legend = await page.textContent('.ymap-legend'), titles = await page.evaluate(() => $$('#year-map [title]').map(e => e.title).join(' '));
  await page.locator('#year-report .cat-link', { hasText: 'Supermercado' }).click();
  await pause(page, 300);
  const hiddenCat = await page.textContent('#modal-body');
  await page.keyboard.press('Escape');
  await page.click('#year-story');
  let hiddenStory = '';
  for (let i = 0; i < 7; i++) { hiddenStory += await page.textContent('#story-screen'); await page.keyboard.press('ArrowRight'); }
  check(`${label}: no modo privado, o mapa, a categoria e a retrospetiva não mostram valores`, !euros.test(legend + titles + hiddenCat + hiddenStory) && legend.includes('menos') && legend.includes('mais')
    && hiddenStory.includes('•••'), legend);
  // o "voltar" do browser também fecha a retrospetiva
  await page.goBack();
  await pause(page, 400);
  check(`${label}: o "voltar" fecha a retrospetiva e volta à página inicial`, !(await storyOpen()) && await visible(page, '#tab-home'));
  await today(`${Y + 1}-01-10`);
  await page.click('#story-card [data-action="story-dismiss"]');
  const gone = !(await visible(page, '#story-card'));
  await page.evaluate(() => renderAll());
  check(`${label}: dispensar o cartão esconde-o (e fica escondido)`, gone && !(await visible(page, '#story-card')));
  // a retrospetiva aberta tem valores à vista: fecha-se ao fim do tempo sem mexer e ao sair
  const reopen = () => page.evaluate(y => { setPrivateMode(false); openStory(String(y)); return $('#story').open; }, Y);
  const open1 = await reopen();
  await page.evaluate(() => { lastActivity = 0; checkIdle(); });
  const idle = !(await storyOpen()) && await page.evaluate(() => privateMode);
  const open2 = await reopen();
  await page.evaluate(() => logout());
  await pause(page, 300);
  check(`${label}: a retrospetiva fecha-se por inatividade e ao sair`, open1 && idle && open2 && !(await storyOpen()) && await visible(page, '#login-screen'), `${open1} ${idle} ${open2}`);
  await page.close();
}

// "Porque é que este mês foi diferente?" (Movimentos) e "De onde veio o crescimento" (página inicial e Resumo do ano). Os dados vão
// de junho de há dois anos a dezembro do ano passado, com o "hoje" posto em cada passo.
async function runReasons(browser, label, viewport, SITE) {
  const mobile = viewport.width <= 960, Y = NOW.getFullYear() - 1, P = Y - 1, prefix = mobile ? 'telemovel' : 'pc';
  const page = await browser.newPage({ viewport, colorScheme: mobile ? 'dark' : 'light' });
  const { data } = await setup(page, false, label);
  let seq = 8000;
  const tx = (date, direction, amount, category, extra = {}) => ({ id: `TX_${date}_${hex(seq++)}`, kind: 'transaction', date, direction, amount, category,
    description: 'Teste', account_id: ORDEM, approx: false, ...extra });
  const ODD = '<img src=x onerror=alert(1)>';   // numa categoria: tem de aparecer escrito, nunca ser lido como HTML
  const month = m => [tx(`${m}-01`, 'in', 1500, 'Salário'), tx(`${m}-02`, 'out', 400, 'Habitação'), tx(`${m}-08`, 'out', 100, 'Supermercado')];
  Object.assign(data, { goals: [], reservations: [], alloc_targets: [],
    transactions: [...[6, 7, 8, 9, 10, 11, 12].flatMap(m => month(`${P}-${pad(m)}`)), ...Array.from({ length: 12 }, (_, i) => month(`${Y}-${pad(i + 1)}`)).flat(),
      tx(`${Y}-02-10`, 'out', 1000, 'Investimentos'), tx(`${Y}-03-10`, 'out', 500, 'Amortização'), tx(`${Y}-11-10`, 'out', 300, ODD), tx(`${Y}-11-20`, 'in', 1500, 'Subsídios'),
      tx(`${Y}-12-10`, 'out', 90, 'Restauração'), tx(`${Y}-12-28`, 'out', 700, 'Habitação')],
    inv_moves: [{ id: `IMV_${Y}-02-10_${hex(1)}`, kind: 'inv_move', investment_id: ETF, date: `${Y}-02-10`, move: 'contribution', amount: 1000, description: 'Aporte', approx: false }],
    valuations: [{ id: `VAL_${hex(1)}_${Y}-12`, kind: 'valuation', investment_id: ETF, month: `${Y}-12`, value: 1150 }],
    loan_balances: [[`${P}-12`, 90000], [`${Y}-12`, 88000]].map(([m, balance]) => ({ id: `LBAL_${hex(1)}_${m}`, kind: 'loan_balance', loan_id: CASA, month: m, balance, payment: 520, extra: 0 })),
    properties: [{ ...data.properties[0], value: 132000, purchase_price: 120000, purchase_date: `${P}-12-10` }] });
  await page.goto(SITE + '/');
  await login(page);
  const today = iso => page.evaluate(d => { todayISO = () => d; renderAll(); }, iso);
  const text = async sel => (await page.locator(sel).first().textContent()).replace(/\s+/g, ' ').trim();
  const rows = sel => page.$$eval(`${sel} .diff-row`, els => els.map(el => [el.querySelector('.li-name').textContent, el.querySelector('.num').textContent.replace(/\s/g, ''),
    el.querySelector('.progress > div').getBoundingClientRect().width / el.querySelector('.progress').getBoundingClientRect().width]));
  const list = r => r.map(x => x[0] + ' ' + x[1]).join(' | ');

  // ── o mês ──
  await today(`${Y}-12-20`);
  await page.evaluate(d => { S.movMode = 'month'; S.movAnchor = d; }, `${Y}-12`);
  await sideClick(page, mobile, '.side-link[data-go="mov"]');
  let r = await rows('#why-body');
  check(`${label}: no mês atual, o painel compara até hoje e deixa de fora o que está registado para depois`, await text('#why-title') === 'Porque é que este mês está a ser diferente?'
    && await text('#why-sub') === 'face à média dos 12 meses anteriores, até ao dia 20, sem o que já registaste para os próximos dias'
    && list(r) === `Restauração +90€ | ${ODD} −25€`, `${await text('#why-sub')} ${list(r)}`);
  await page.click('#mov-period-nav [data-step="-1"]');
  r = await rows('#why-body');
  check(`${label}: num mês que acabou, as categorias dos gastos e das entradas que fugiram à média`, await text('#why-title') === 'Porque é que novembro foi diferente?'
    && await text('#why-sub') === 'face à média dos 12 meses anteriores' && (await text('#why-body')).includes('Gastaste mais 300 € do que a média')
    && (await text('#why-body')).includes('Entrou mais 1500 € do que a média') && list(r) === `${ODD} +300€ | Subsídios +1500€`, list(r));
  check(`${label}: uma categoria com HTML aparece como texto e cada lado tem a barra maior cheia`, !(await page.locator('#why-body img').count())
    && r.length === 2 && r.every(x => x[2] > 0.98), r.map(x => x[2]).join());
  const colors = await page.$$eval('#why-body .diff-row .num', els => els.map(el => el.className));
  check(`${label}: gastar mais é vermelho e entrar mais é verde`, colors.join() === 'num neg,num pos', colors.join());
  check(`${label}: o painel do mês, sem scroll horizontal`, await noHorizontalScroll(page));
  await page.locator('#why-panel').scrollIntoViewIfNeeded();
  await shot(page, `${prefix}-mes-diferente`);
  await page.click('#why-body .cat-link');
  await pause(page, 400);
  check(`${label}: carregar numa categoria do painel abre a janela dela`, (await text('#modal')).includes(ODD) && !(await page.locator('#modal img').count()));
  await page.keyboard.press('Escape');
  await pause(page);
  await page.selectOption('#mov-filter-account', ORDEM);
  check(`${label}: com um filtro, o painel diz que conta só com ele`, (await text('#why-sub')).endsWith('· com os filtros escolhidos'), await text('#why-sub'));
  await page.selectOption('#mov-filter-account', '');
  await page.evaluate(() => { setPrivateMode(true); renderAll(); });
  r = await rows('#why-body');
  check(`${label}: no modo privado, o painel do mês esconde os valores e mantém as barras`, !/\d+ €/.test(await text('#why-body')) && r[0][1] === '+•••€' && r[0][2] > 0.98, list(r));
  await page.evaluate(() => { setPrivateMode(false); renderAll(); });
  await page.click('#mov-period-nav [data-step="-1"]');
  const normal = await visible(page, '#why-panel');
  await page.click('#mov-period-nav [data-step="1"]');
  const again = await visible(page, '#why-panel');
  await page.click('#mov-period-mode [data-mode="year"]');
  check(`${label}: num mês normal ou num ano, o painel não aparece`, !normal && again && !(await visible(page, '#why-panel')), `${normal} ${again}`);

  // ── o património: na página inicial ──
  await goHome(page, mobile);
  await page.click('#nw-growth');
  await pause(page, 300);
  const YEAR = 'Poupaste +12610,00€ | Os investimentos renderam +150,00€ | Dívida que pagaste +2000,00€ | Os imóveis valorizaram +12000,00€';
  r = await rows('#modal');
  const edges = () => page.$$eval('#modal .diff-edge', els => els.map(el => el.textContent.replace(/\s+/g, ' ')).join(' | '));
  check(`${label}: a janela "De onde veio?" separa a poupança, os investimentos, a dívida e os imóveis deste ano`, list(r) === YEAR
    && (await text('#modal .growth-text')).startsWith('O teu património cresceu 26 760,00 €') && (await edges()).startsWith(`Fim de dezembro ${P}`), `${list(r)} ${await text('#modal .growth-text')}`);
  check(`${label}: a poupança diz onde ficou e que a amortização conta na dívida`, await text('#modal .growth .li-sub')
    === '+11 610,00 € nas contas e +1000,00 € nos investimentos; sem os 500,00 € que amortizaste, que contam na dívida', await text('#modal .growth .li-sub'));
  check(`${label}: na janela, a barra maior é a da maior parte`, r[0][2] > 0.98 && r[1][2] < 0.05 && r[3][2] > 0.9 && r[3][2] < 0.98, r.map(x => x[2].toFixed(2)).join());
  await shot(page, `${prefix}-crescimento`);
  await page.click('#modal [data-growth="all"]');
  r = await rows('#modal');
  check(`${label}: "Desde o início" conta desde o primeiro mês, com a casa comprada e a dívida que já estava paga`, (await edges()).startsWith(`Fim de junho ${P}`)
    && r.map(x => x[0]).join() === 'Poupaste,Os investimentos renderam,Dívida que pagaste,Os imóveis valorizaram,Imóveis que compraste,Dívida já paga antes'
    && r[4][1] === '+120000,00€' && r[5][1] === '+30000,00€', `${await edges()} ${list(r)}`);
  check(`${label}: ao mudar de período, o botão escolhido fica marcado e com o foco`, await page.evaluate(() => document.activeElement.dataset.growth === 'all'
    && document.activeElement.getAttribute('aria-pressed') === 'true' && $$('#modal [data-growth].active').length === 1));
  check(`${label}: a janela do crescimento cabe na largura`, await page.evaluate(() => $('#modal').scrollWidth <= $('#modal').clientWidth) && await noHorizontalScroll(page));
  await page.keyboard.press('Escape');
  await pause(page);

  // ── o património: no Resumo do ano ──
  await sideClick(page, mobile, '.side-link[data-go="year"]');
  r = await rows('#year-growth');
  const total = await page.$$eval('#year-report .year-total', trs => trs.map(tr => tr.textContent.replace(/\s/g, '')).find(x => x.includes('+26760,00€')));
  check(`${label}: o Resumo do ano mostra as mesmas partes, que somam a variação da tabela`, list(r) === YEAR && !!total
    && (await text('#year-growth .panel-title')) === 'De onde veio o crescimento' && (await text('#year-growth')).includes(`Fim de ${P}`), list(r));
  check(`${label}: Resumo do ano com o crescimento, sem scroll horizontal`, await noHorizontalScroll(page));
  await page.locator('#year-growth').scrollIntoViewIfNeeded();
  await shot(page, `${prefix}-ano-crescimento`);
  // no papel (A4 com margens de 12 mm: 703 × 1032 px), a secção cabe com o "Mês a mês" na mesma folha, mesmo com as 7 partes;
  // se não coubesse, ficava sozinha numa página quase em branco
  if (!mobile) {
    await page.evaluate(ano => {
      const loan = D.loans[0], home = D.properties[0], bal = { kind: 'loan_balance', payment: 0, extra: 0 };
      D.loans.push({ ...loan, id: 'LOAN_a1', name: 'Antigo', principal: 9000, start_date: `${ano - 3}-01-10` }, { ...loan, id: 'LOAN_a2', name: 'Novo', principal: 5000, start_date: `${ano}-08-10` });
      D.loan_balances.push({ ...bal, id: `LBAL_a1_${ano}-09`, loan_id: 'LOAN_a1', month: `${ano}-09`, balance: 6000 });
      D.properties.push({ ...home, id: 'PROP_a1', name: 'Terreno', value: 8000, purchase_price: 8000, purchase_date: `${ano}-08-10`, loan_id: '' });
      renderAll();
    }, Y);
    await page.setViewportSize({ width: 703, height: 1032 });
    await page.emulateMedia({ media: 'print' });
    const paper = await page.evaluate(() => {
      const g = $('#year-growth'), m = g.nextElementSibling;
      return { parts: g.querySelectorAll('.diff-row').length, next: m.querySelector('.panel-title').textContent, height: Math.round(m.getBoundingClientRect().bottom - g.getBoundingClientRect().top) };
    });
    check(`${label}: no PDF, o crescimento com as 7 partes cabe na folha do "Mês a mês"`, paper.parts === 7 && paper.next === 'Mês a mês' && paper.height <= 1032, JSON.stringify(paper));
    await page.emulateMedia({ media: null });
    await page.setViewportSize(viewport);
  }
  await page.evaluate(() => { D.valuations[0].value = 1; D.properties = []; D.loans = []; D.transactions = D.transactions.filter(t => t.direction === 'out'); renderAll(); });
  r = await rows('#year-growth');
  check(`${label}: num ano em que desceu, os textos e as cores dizem isso`, (await text('#year-growth .panel-title')) === 'Porque é que o património desceu'
    && (await text('#year-growth .li-sub')).startsWith('O teu património desceu') && r.map(x => x[0]).join() === 'Usaste do que já tinhas,Os investimentos perderam'
    && await page.locator('#year-growth .diff-row .num.neg').count() === 2, list(r));
  // sem aportes, o texto por baixo não pode dizer que ficou nas contas o que saiu delas
  await page.evaluate(() => { D.inv_moves = []; D.valuations = []; renderAll(); });
  check(`${label}: com a poupança negativa e sem aportes, diz que saiu das contas`, await text('#year-growth .diff-row .li-sub')
    === 'o que saiu das contas; sem os 500,00 € que amortizaste, que contam na dívida', await text('#year-growth .diff-row .li-sub'));
  // só com um mês de dados não há crescimento para explicar
  await today(`${P}-06-20`);
  await page.evaluate(() => { D.transactions = D.transactions.filter(t => t.date < todayISO()); D.inv_moves = []; D.valuations = []; renderAll(); });
  await goHome(page, mobile);
  check(`${label}: com um só mês de dados não há "De onde veio?"`, !(await visible(page, '#nw-growth')) && await visible(page, '[data-action="future"]'));
  await page.close();
}

// ── servidor local com os ficheiros do site ──
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitFor(url, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('O servidor local não arrancou: ' + url);
}

(async () => {
  const port = await freePort();
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', FRONTEND], { stdio: 'ignore' });
  const SITE = `http://127.0.0.1:${port}`;
  let browser;
  try {
    await waitFor(SITE + '/index.html');
    browser = await chromium.launch();
    await runViewport(browser, 'pc', { width: 1280, height: 860 }, SITE);
    await runViewport(browser, 'telemóvel', { width: 390, height: 844 }, SITE);
    await runForms(browser, SITE);
    await runMoney(browser, SITE);
    await runNews(browser, SITE);
    await runPeriod(browser, 'período (pc)', { width: 1280, height: 860 }, SITE);
    await runPeriod(browser, 'período (telemóvel)', { width: 390, height: 844 }, SITE);
    await runInvYear(browser, 'investimentos no ano (pc)', { width: 1280, height: 860 }, SITE);
    await runInvYear(browser, 'investimentos no ano (telemóvel)', { width: 390, height: 844 }, SITE);
    await runInvClose(browser, SITE);
    await runYearStory(browser, 'retrospetiva e mapa (pc)', { width: 1280, height: 860 }, SITE);
    await runYearStory(browser, 'retrospetiva e mapa (telemóvel)', { width: 390, height: 844 }, SITE);
    await runReasons(browser, 'o que mudou (pc)', { width: 1280, height: 860 }, SITE);
    await runReasons(browser, 'o que mudou (telemóvel)', { width: 390, height: 844 }, SITE);
    await runNonAdmin(browser, SITE);
  } catch (e) {
    check('o teste chegou ao fim', false, e.message.split('\n')[0]);
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
  const failed = results.filter(r => !r.ok);
  console.log(results.map(r => `${r.ok ? 'OK   ' : 'FALHA'} ${r.text}`).join('\n'));
  console.log(errors.length ? '\nErros de JavaScript:\n' + errors.map(e => '  ' + e).join('\n') : '\nErros de JavaScript: nenhum');
  console.log(`\n${results.length - failed.length}/${results.length} verificações OK. Capturas em: ${OUT}`);
  process.exit(failed.length || errors.length ? 1 : 0);
})();
