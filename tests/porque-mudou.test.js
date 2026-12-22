// Testes de "Porque é que este mês foi diferente?" (monthReasons e averageWindow) e de "De onde veio o crescimento" do
// património (netWorthGrowth e growthPeriods), com dados inventados.
// Correm no Node, sem browser: os ficheiros do site são carregados num contexto isolado (vm).
// O "hoje" é fixo (20/12/2026) e muda em cada teste que precisa de outro dia (at).
//
//     node --test tests/porque-mudou.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ Intl });
for (const f of ['util.js', 'calc.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', f), 'utf8'), ctx, { filename: f });
}
const run = (code, vars = {}) => {
  Object.assign(ctx, vars);
  const v = vm.runInContext(code, ctx);
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
};
const at = day => run('todayISO = () => day; 0', { day });
const load = (data = {}, day = '2026-12-20') => { at(day); run('D = { ...emptyData(), ...data }', { data: JSON.parse(JSON.stringify(data)) }); };

const ACC = 'ACC_000000000001', POUP = 'ACC_000000000002', ETF = 'INV_000000000001', CASA = 'LOAN_000000000001', CARRO = 'LOAN_000000000002';
let seq = 0;
const hex = () => String(++seq).padStart(12, '0');
const mm = n => String(n).padStart(2, '0');
const tx = (date, direction, amount, category, extra = {}) => ({ id: `TX_${date}_${hex()}`, kind: 'transaction', date, direction,
  amount, category, description: '', account_id: ACC, ...extra });
const months = (list, f) => list.flatMap(m => f(`2026-${mm(m)}`));
const move = (date, kind, amount) => ({ id: `IMV_${date}_${hex()}`, kind: 'inv_move', investment_id: ETF, date, move: kind, amount });
const val = (month, value) => ({ id: `VAL_${ETF.slice(4)}_${month}`, kind: 'valuation', investment_id: ETF, month, value });
const loan = (id, start_date, principal) => ({ id, kind: 'loan', name: id, loan_type: 'Outro', principal, start_date });
const bal = (loan_id, month, balance, extra = 0) => ({ id: `LBAL_${loan_id.slice(5)}_${month}`, kind: 'loan_balance', loan_id, month, balance, payment: 450, extra });
const house = (value, extra = {}) => ({ id: `PROP_${hex()}`, kind: 'property', name: 'Casa', prop_type: 'Habitação própria', value, ...extra });
const account = (id, opening_balance) => ({ id, kind: 'account', name: id, acc_type: 'Conta à ordem', opening_balance, opening_date: '2025-01-01' });
const why = (month, filters = {}) => run('monthReasons(month, filters)', { month, filters });
const grow = (from, to) => run('netWorthGrowth(from, to)', { from, to });
const short = x => x.rows.map(r => [r.category, r.diff]);
const near = (a, b, what = '') => assert.ok(Math.abs(a - b) < 0.006, `${what}: ${a} ≠ ${b}`);
const PARTS = ['saved', 'gain', 'debtPaid', 'homeGain', 'bought', 'newDebt', 'catchUp'];
const sumParts = g => PARTS.reduce((s, k) => s + g[k], 0);

// ════════ porque é que o mês foi diferente ════════
test('mês: as categorias que explicam a diferença para a média dos 12 meses anteriores, da maior para a menor', () => {
  load({ transactions: [tx('2025-10-05', 'out', 9999, 'Lazer'),   // fora dos 12 meses
    ...['2025-11', '2025-12'].map(m => tx(`${m}-05`, 'out', 200, 'Restaurantes')),
    ...months([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], m => [tx(`${m}-05`, 'out', 200, 'Restaurantes'), tx(`${m}-06`, 'out', 72, 'Transportes')]),
    tx('2026-03-01', 'out', 120, 'constructor'),
    tx('2026-11-05', 'out', 380, 'Restaurantes')] });
  const r = why('2026-11');
  assert.deepEqual([r.months, r.day, r.later, r.in], [12, null, false, null]);
  // Transportes: 72 × 10 / 12 = 60 €, e este mês nada; constructor: 120 / 12 = 10 € (uma categoria como as outras)
  assert.deepEqual(short(r.out), [['Restaurantes', 180], ['Transportes', -60], ['constructor', -10]]);
  assert.deepEqual([r.out.total, r.out.avg, r.out.diff, r.out.rest], [380, 270, 110, null]);
  assert.deepEqual(r.out.rows[0], { category: 'Restaurantes', amount: 380, avg: 200, diff: 180 });
});

test('mês: até 5 categorias pelo nome e as outras juntas; a sexta mostra-se em vez de "Outra categoria"', () => {
  const base = months([1, 2, 3, 4], m => [tx(`${m}-01`, 'out', 100, 'Renda')]);
  const many = n => Array.from({ length: n }, (_, i) => tx('2026-05-02', 'out', 100 - i * 10, `C${i + 1}`));
  load({ transactions: [...base, tx('2026-05-01', 'out', 100, 'Renda'), ...many(7)] });
  let o = why('2026-05').out;
  assert.deepEqual(short(o), [['C1', 100], ['C2', 90], ['C3', 80], ['C4', 70], ['C5', 60]]);
  assert.deepEqual(o.rest, { count: 3, diff: 90 });   // C6, C7 e a renda, que ficou igual
  assert.equal(o.rows.reduce((s, x) => s + x.diff, 0) + o.rest.diff, o.diff);
  load({ transactions: [...base, tx('2026-05-01', 'out', 100.5, 'Renda'), ...many(6)] });
  o = why('2026-05').out;
  assert.deepEqual([o.rows.length, o.rows[5].category, o.rest], [6, 'C6', { count: 1, diff: 0.5 }]);   // a renda ficou a menos de 1 €
});

test('mês: os totais são os dos cartões, com os mesmos filtros, reembolsos, investimentos e amortizações', () => {
  const jantar = tx('2026-09-10', 'out', 300, 'Restaurantes', { due: 200 });
  load({ accounts: [account(ACC, 100), account(POUP, 0)], transactions: [
    ...months([1, 2, 3, 4, 5, 6, 7, 8], m => [tx(`${m}-01`, 'in', 1000, 'Salário'), tx(`${m}-02`, 'out', 100, 'Restaurantes'), tx(`${m}-02`, 'out', 40, 'Casa', { account_id: POUP }), tx(`${m}-02`, 'out', 10, 'Livros', { account_id: POUP }),
      tx(`${m}-03`, 'transfer', 80, 'Transferência', { to_account_id: POUP })]),
    tx('2026-09-01', 'in', 1500, 'Salário'), tx('2026-09-02', 'in', 200, 'Prémio'), jantar, tx('2026-09-12', 'in', 200, 'MB WAY', { refund_of: jantar.id }),
    tx('2026-09-15', 'out', 700, 'Investimentos'), tx('2026-09-16', 'out', 900, 'Amortização'), tx('2026-09-17', 'out', 250, 'Casa', { account_id: POUP }), tx('2026-09-17', 'out', 10, 'Livros', { account_id: POUP }),
    tx('2026-09-18', 'transfer', 600, 'Transferência', { to_account_id: POUP })] });
  const cards = (filters = {}) => run(`(() => {
    const f = { account: '', catIn: [], catOut: [], text: '', ...filters };
    return { cur: flowTotals(filterTx({ ...f, from: '2026-09', to: '2026-09' }), f.account), avg: movComparison('month', '2026-09', f).avg.totals };
  })()`, { filters });
  const match = (r, c, dirs) => dirs.forEach(d => { near(r[d].total, c.cur[d], `total ${d}`); near(r[d].avg, c.avg[d], `média ${d}`); });
  let r = why('2026-09');
  match(r, cards(), ['in', 'out']);
  assert.deepEqual(short(r.out), [['Casa', 210]]);             // o jantar (300 − 200 devolvidos) ficou na média; sem o investido nem o amortizado
  assert.deepEqual(r.out.rest, { count: 2, diff: 0 });
  assert.deepEqual(short(r.in), [['Salário', 500], ['Prémio', 200]]);   // o MB WAY do jantar não é uma entrada
  // numa conta, as transferências também contam: juntas, sem ser uma categoria
  r = why('2026-09', { account: POUP });
  match(r, cards({ account: POUP }), ['out']);
  assert.equal(r.in, null);                                    // na poupança só entram transferências: não há nada para explicar
  r = why('2026-09', { account: ACC });
  match(r, cards({ account: ACC }), ['in', 'out']);
  assert.deepEqual(short(r.out), [[null, 520]]);
  // só com um filtro de categoria, a explicação seria ela própria
  assert.equal(why('2026-09', { catOut: ['Casa'] }), null);
  assert.deepEqual(short(why('2026-09', { catOut: ['Casa', 'Restaurantes'] }).out), [['Casa', 210]]);
  assert.equal(why('2026-09', { text: 'casa' }), null);
});

test('mês atual: os dois lados só contam até hoje', () => {
  const base = months([8, 9, 10, 11], m => [tx(`${m}-05`, 'out', 100, 'Compras'), tx(`${m}-20`, 'out', 50, 'Ginásio'), tx(`${m}-28`, 'out', 700, 'Renda')]);
  load({ transactions: [...base, tx('2026-12-05', 'out', 260, 'Compras'), tx('2026-12-20', 'out', 50, 'Ginásio')] });
  let r = why('2026-12');
  assert.deepEqual([r.day, r.later, r.months], [20, false, 4]);
  assert.deepEqual(short(r.out), [['Compras', 160]]);          // a renda sai a 28: ainda não falta
  assert.equal(r.out.avg, 150);
  // a renda já registada para dia 28 também não conta como gasto a mais
  load({ transactions: [...base, tx('2026-12-05', 'out', 260, 'Compras'), tx('2026-12-20', 'out', 50, 'Ginásio'), tx('2026-12-28', 'out', 700, 'Renda')] });
  r = why('2026-12');
  assert.deepEqual([short(r.out), r.later], [[['Compras', 160]], true]);
  at('2026-12-19');
  r = why('2026-12');
  assert.equal(r, null);                                       // no dia 19 só há as compras: uma categoria não explica nada
  at('2027-01-10');
  assert.deepEqual([why('2026-12').day, why('2026-12').later, short(why('2026-12').out)], [null, false, [['Compras', 160]]]);
});

test('mês: não aparece num mês normal, com menos de 3 meses antes nem num mês que ainda não chegou', () => {
  const month = (m, a, b) => [tx(`${m}-02`, 'out', a, 'Renda'), tx(`${m}-03`, 'out', b, 'Compras')];
  const with5 = (a, b, from = 2) => load({ transactions: [...months([2, 3, 4].filter(m => m >= from), m => month(m, 400, 200)), ...month('2026-05', a, b)] });
  with5(400, 260); assert.equal(why('2026-05').out.diff, 60);  // 60 € e 10% de 600
  with5(400, 259); assert.equal(why('2026-05'), null);         // mais de 50 €, mas menos de 10%
  with5(400, 140); assert.equal(why('2026-05').out.diff, -60);
  with5(400, 260, 3); assert.equal(why('2026-05'), null);      // só 2 meses antes
  load({ transactions: [...months([2, 3, 4], m => month(m, 100, 50)), ...month('2026-05', 100, 99)] });
  assert.equal(why('2026-05'), null);                          // 33%, mas só 49 €
  load({ transactions: [...months([2, 3, 4], m => month(m, 100, 50)), ...month('2026-05', 100, 100)] });
  assert.equal(why('2026-05').out.diff, 50);
  load({ transactions: months([9, 10, 11, 12], m => month(m, 400, 200)) });
  assert.equal(why('2027-01'), null);                          // o próximo mês
  load({});
  assert.equal(why('2026-05'), null);
});

test('a janela da média: 12 meses, só desde o primeiro movimento', () => {
  const w = m => run('averageWindow(m)', { m });
  load({ transactions: [tx('2025-03-10', 'in', 1, 'X')] });
  assert.deepEqual(w('2026-12'), { from: '2025-12', to: '2026-11', months: 12 });
  assert.deepEqual(w('2025-06'), { from: '2025-03', to: '2025-05', months: 3 });
  assert.equal(w('2025-03'), null);
  load({});
  assert.equal(w('2026-12'), null);
});

// ════════ de onde veio o crescimento do património ════════
test('património: poupança, investimentos, dívida e imóveis somam a variação', () => {
  load({ accounts: [account(ACC, 1000), account(POUP, 500)], investments: [{ id: ETF, kind: 'investment', name: 'ETF', inv_type: 'ETF' }],
    loans: [loan(CASA, '2020-01-15', 100000)], loan_balances: [bal(CASA, '2025-12', 90000), bal(CASA, '2026-12', 86600, 1000)],
    // comprada em dezembro de 2024 por 120 000 €, vale 144 000 € 24 meses depois: 1000 € por mês
    properties: [house(144000, { purchase_date: '2024-12-10', purchase_price: 120000 })],
    inv_moves: [move('2025-06-01', 'contribution', 1000), move('2026-03-01', 'contribution', 600), move('2026-08-01', 'withdrawal', 200)],
    valuations: [val('2025-12', 1100), val('2026-11', 1650)],
    transactions: [tx('2025-06-01', 'out', 1000, 'Investimentos'), tx('2025-08-01', 'out', 500, 'Amortização'), tx('2025-12-31', 'in', 50, 'Prenda'), tx('2026-02-01', 'in', 5000, 'Salário'), tx('2026-02-03', 'out', 2000, 'Casa'),
      tx('2026-03-01', 'out', 600, 'Investimentos'), tx('2026-06-01', 'out', 1000, 'Amortização'), tx('2026-08-01', 'in', 200, 'Resgate'),
      tx('2026-09-01', 'transfer', 100, 'Transferência', { to_account_id: POUP }), tx('2026-12-28', 'out', 77, 'Seguro')] });   // o de dia 28 ainda não conta
  const g = grow('2025-12', '2026-12');
  // contas: 5000 − 2000 − 600 − 1000 + 200 = 1600; nos investimentos, 600 − 200 = 400. Vender não é poupar: 1600 + 400 = 2000,
  // que é o salário menos os gastos e menos a amortização (que está na dívida)
  assert.deepEqual([g.inAccounts, g.inInvestments, g.saved, g.amortized], [1600, 400, 2000, 1000]);
  assert.deepEqual([g.gain, g.debtPaid, g.homeGain], [150, 3400, 12000]);   // 1650 − 1100 − 400; 90000 − 86600; 12 meses × 1000
  assert.deepEqual([g.bought, g.newDebt, g.catchUp], [0, 0, 0]);
  assert.deepEqual([g.diff, sumParts(g), g.end - g.start], [17550, 17550, 17550]);
  // o Resumo do ano dá o mesmo, entre o início e o fim da tabela dele
  const y = run('yearSummary("2026")');
  assert.deepEqual(y.growth, g);
  assert.deepEqual([y.growth.start, y.growth.end], [y.networth.start.total, y.networth.end.total]);
  // um ano que já acabou, a começar no primeiro mês com dados
  const y25 = run('yearSummary("2025")');
  assert.deepEqual([y25.networth.startMonth, y25.growth.from, y25.growth.to, y25.growth.gain, y25.growth.saved, y25.growth.amortized],
    ['2025-06', '2025-06', '2025-12', 100, -450, 500]);
  near(sumParts(y25.growth), y25.growth.diff);
});

test('património: um crédito que começa no período, um que sobe e um que só depois teve o saldo registado', () => {
  const base = { accounts: [account(ACC, 0)], transactions: [tx('2025-06-01', 'in', 100, 'X')] };
  const debt = (loans, loan_balances) => { load({ ...base, loans, loan_balances }); const g = grow('2025-12', '2026-12'); near(sumParts(g), g.diff); return [g.debtPaid, g.newDebt, g.catchUp]; };
  assert.deepEqual(debt([loan(CARRO, '2026-04-10', 10000)], [bal(CARRO, '2026-10', 9100)]), [900, -10000, 0]);
  assert.deepEqual(debt([loan(CASA, '2020-01-15', 50000)], [bal(CASA, '2025-08', 42000), bal(CASA, '2025-11', 40000), bal(CASA, '2026-05', 41500)]), [-1500, 0, 0]);
  // de 50 000 € (o montante de 2020) para o primeiro saldo, em maio: 9000 € que já estavam pagos; pagos no período, só 700 €
  assert.deepEqual(debt([loan(CASA, '2020-01-15', 50000)], [bal(CASA, '2026-05', 41000), bal(CASA, '2026-12', 40300)]), [700, 0, 9000]);
  assert.deepEqual(debt([loan(CASA, '2020-01-15', 50000)], []), [0, 0, 0]);
  assert.deepEqual(debt([loan(CASA, '2027-03-01', 50000)], []), [0, -50000, 0]);   // já registado, para começar em março: o património já o conta
  // num ano que já acabou, um crédito que só começou depois não conta
  load({ ...base, loans: [loan(CARRO, '2026-04-10', 10000)] });
  assert.deepEqual([grow('2025-06', '2025-12').newDebt, grow('2025-06', '2025-12').debtPaid], [0, 0]);
});

test('património: um imóvel comprado no período não é valorização', () => {
  const homes = (...properties) => { load({ accounts: [account(ACC, 0)], transactions: [tx('2025-06-01', 'in', 100, 'X')], properties });
    const g = grow('2025-12', '2026-12'); near(sumParts(g), g.diff); return [g.homeGain, g.bought]; };
  assert.deepEqual(homes(house(210000, { purchase_date: '2026-04-20', purchase_price: 200000 })), [10000, 200000]);
  assert.deepEqual(homes(house(210000, { purchase_date: '2026-04-20' })), [0, 210000]);   // sem o preço de compra não se sabe a valorização
  assert.deepEqual(homes(house(210000)), [0, 0]);
  assert.deepEqual(homes(house(90000, { purchase_date: '2024-12-01', purchase_price: 114000 })), [-12000, 0]);   // desceu 1000 € por mês
  assert.deepEqual(homes(house(210000, { purchase_date: '2026-12-02', purchase_price: 200000 })), [10000, 200000]);
});

test('património: as partes somam sempre a variação, em qualquer período', () => {
  let seed = 11;
  const rnd = n => (seed = (seed * 16807) % 2147483647) % n;
  const day = () => `${2024 + rnd(3)}-${mm(1 + rnd(12))}-${mm(1 + rnd(28))}`;
  const cents = n => rnd(n * 100) / 100;
  for (let k = 0; k < 40; k++) {
    const opt = (n, f) => Array.from({ length: rnd(n) }, f);
    load({ accounts: [account(ACC, cents(5000))], investments: [{ id: ETF, kind: 'investment', name: 'ETF', inv_type: 'ETF' }],
      transactions: [tx('2024-02-03', 'in', 10, 'X'), ...opt(30, () => tx(day(), ['in', 'out'][rnd(2)], cents(900), ['Casa', 'Investimentos', 'Amortização'][rnd(3)]))],
      inv_moves: opt(8, () => move(day(), ['contribution', 'contribution', 'withdrawal'][rnd(3)], cents(500))),
      valuations: [...new Set(opt(6, () => day().slice(0, 7)))].map(m => val(m, cents(4000))),
      loans: [loan(CASA, day(), 50000), loan(CARRO, day(), 9000)],
      loan_balances: [CASA, CARRO].flatMap(id => [...new Set(opt(6, () => day().slice(0, 7)))].map(m => bal(id, m, cents(50000)))),
      properties: opt(3, () => house(cents(200000), { ...(rnd(4) ? { purchase_date: day() } : {}), ...(rnd(3) ? { purchase_price: cents(200000) } : {}) })) });
    const list = run('netWorthSeries().months');
    for (let i = 0; i < 12; i++) {
      const [a, b] = [rnd(list.length), rnd(list.length)].sort((x, y) => x - y), g = grow(list[a], list[b]);
      if (a === b) { assert.equal(g, null); continue; }
      assert.ok(Math.abs(sumParts(g) - g.diff) < 0.011, `${list[a]} → ${list[b]}: ${sumParts(g)} ≠ ${g.diff}`);
      near(g.start + g.diff, g.end);
    }
  }
});

test('os períodos da janela: este ano, 12 meses e desde o início, sem repetir os iguais', () => {
  const periods = () => run('growthPeriods()').map(p => [p.id, p.from, p.to]);
  load({ transactions: [tx('2024-03-05', 'in', 10, 'X')] }, '2026-08-10');
  assert.deepEqual(periods(), [['year', '2025-12', '2026-08'], ['12m', '2025-08', '2026-08'], ['all', '2024-03', '2026-08']]);
  at('2026-12-20');
  assert.deepEqual(periods(), [['year', '2025-12', '2026-12'], ['all', '2024-03', '2026-12']]);   // em dezembro, os 12 meses são o ano
  load({ transactions: [tx('2026-05-05', 'in', 10, 'X')] });
  assert.deepEqual(periods(), [['year', '2026-05', '2026-12']]);
  load({ transactions: [tx('2025-10-05', 'in', 10, 'X')] }, '2026-08-10');
  assert.deepEqual(periods(), [['year', '2025-12', '2026-08'], ['12m', '2025-10', '2026-08']]);
  load({ transactions: [tx('2026-12-05', 'in', 10, 'X')] });
  assert.deepEqual(periods(), []);
  load({});
  assert.deepEqual([periods(), grow('2025-12', '2026-12')], [[], null]);
  load({ transactions: [tx('2026-05-05', 'in', 10, 'X')] });
  assert.deepEqual([grow('2026-01', '2026-12'), grow('2026-06', '2026-06'), grow('2026-07', '2026-06'), grow('2026-06', '2027-01')], [null, null, null, null]);
});
