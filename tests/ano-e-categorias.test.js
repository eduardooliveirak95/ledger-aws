// Testes da retrospetiva do ano (yearStory e storyOffer), do mapa do ano (yearMap e dayDetail) e da janela de uma categoria
// (categoryDetail), com dados inventados.
// Correm no Node, sem browser: os ficheiros do site são carregados num contexto isolado (vm).
// O "hoje" é fixo (20/12/2026) e muda em cada teste que precisa de outro dia (at).
//
//     node --test tests/ano-e-categorias.test.js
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

const ACC = 'ACC_000000000001', ETF = 'INV_000000000001', OURO = 'INV_000000000002';
let seq = 0;
const hex = () => String(++seq).padStart(12, '0');
const tx = (date, direction, amount, category, description = '', extra = {}) => ({ id: `TX_${date}_${hex()}`, kind: 'transaction', date, direction,
  amount, category, description, account_id: ACC, ...extra });
const inv = (id, name) => ({ id, kind: 'investment', name, inv_type: 'ETF' });
const move = (investment_id, date, amount) => ({ id: `IMV_${date}_${hex()}`, kind: 'inv_move', investment_id, date, move: 'contribution', amount });
const val = (id, month, value) => ({ id: `VAL_${id.slice(4)}_${month}`, kind: 'valuation', investment_id: id, month, value });
const account = { id: ACC, kind: 'account', name: 'Ordem', acc_type: 'Conta à ordem', opening_balance: 1000, opening_date: '2025-01-01' };
const cat = (category, direction = 'out', to) => run('categoryDetail(category, direction, to)', { category, direction, to });
const dayOf = (m, date) => m.days.find(d => d.date === date);

// ════════ uma categoria ════════
test('categoria: os 12 meses até ao mês pedido, o total, o mês com mais e a média só dos meses completos', () => {
  load({ transactions: [tx('2025-06-01', 'in', 10, 'Salário'), tx('2025-12-31', 'out', 999, 'Lazer', 'fora dos 12 meses'),
    tx('2026-01-05', 'out', 100, 'Lazer', 'A'), tx('2026-06-05', 'out', 230, 'Lazer', 'A'), tx('2026-12-02', 'out', 500, 'Lazer', 'A'),
    tx('2026-12-28', 'out', 50, 'Lazer', 'já registado para os próximos dias'), tx('2026-06-05', 'out', 70, 'Casa', 'outra categoria')] });
  const c = cat('Lazer');
  assert.deepEqual([c.from, c.to, c.months.length, c.total, c.count], ['2026-01', '2026-12', 12, 880, 4]);
  assert.deepEqual([c.months[5].amount, c.months[11].amount, c.months[11].partial, c.months[10].partial], [230, 550, true, false]);
  assert.deepEqual([c.avg, c.avgMonths], [30, 11]);   // (100 + 230) / 11: sem dezembro, que ainda vai a meio, e a contar os meses a zero
  assert.deepEqual([c.top.month, c.top.amount], ['2026-12', 550]);
  // até dezembro de 2025: 7 meses completos desde o primeiro movimento (junho)
  const old = cat('Lazer', 'out', '2025-12');
  assert.deepEqual([old.from, old.total, old.avgMonths, old.avg], ['2025-01', 999, 7, 142.71]);
});

test('categoria: sem um mês completo não há média e sem movimentos não rebenta', () => {
  load({ transactions: [tx('2026-12-02', 'out', 40, 'Lazer', 'A')] });
  assert.deepEqual([cat('Lazer').avg, cat('Lazer').avgMonths, cat('Lazer').total], [null, 0, 40]);
  const none = cat('constructor');
  assert.deepEqual([none.total, none.count, none.top, none.places, none.biggest, none.budget], [0, 0, null, [], [], null]);
});

test('categoria: junta os sítios pela descrição sem números, com o nome mais recente, e mostra os maiores movimentos', () => {
  load({ transactions: [tx('2026-03-02', 'out', 30, 'Supermercado', 'COMPRA 0001 MERCEARIA 02/03'), tx('2026-05-02', 'out', 45, 'Supermercado', 'Compra 0002 Mercearia 02/05'),
    tx('2026-04-02', 'out', 60, 'Supermercado', 'Mercado'), tx('2026-04-03', 'out', 5, 'Supermercado', ''), tx('2026-04-04', 'out', 60, 'Supermercado', '1234'),
    ...['Um', 'Dois', 'Três', 'Quatro'].map((d, i) => tx(`2026-02-0${i + 1}`, 'out', i + 1, 'Supermercado', d))] });
  const c = cat('Supermercado');
  assert.deepEqual(c.places.slice(0, 4).map(p => [p.description, p.amount, p.count]),
    [['Compra 0002 Mercearia 02/05', 75, 2], ['1234', 60, 1], ['Mercado', 60, 1], ['', 5, 1]]);
  assert.ok(Math.abs(c.places[0].share - 75 / 210) < 1e-9);
  assert.deepEqual([c.places.length, c.morePlaces], [6, 2]);
  // do maior para o menor e, com o mesmo valor, o mais recente primeiro
  assert.deepEqual(c.biggest.map(x => [x.t.date, x.amount]), [['2026-04-04', 60], ['2026-04-02', 60], ['2026-05-02', 45], ['2026-03-02', 30], ['2026-04-03', 5]]);
});

test('categoria: um gasto conta menos o que foi devolvido e um reembolso não é uma entrada', () => {
  const jantar = tx('2026-05-10', 'out', 80, 'Restauração', 'Jantar', { due: 60 }), pago = tx('2026-05-11', 'out', 20, 'Restauração', 'Lanche', { due: 20 });
  load({ transactions: [jantar, pago, tx('2026-05-12', 'in', 60, 'Transferências in', 'MB WAY', { refund_of: jantar.id }),
    tx('2026-05-13', 'in', 20, 'Transferências in', 'MB WAY', { refund_of: pago.id }), tx('2026-05-14', 'in', 15, 'Transferências in', 'MB WAY')] });
  const c = cat('Restauração'), i = cat('Transferências in', 'in');
  assert.deepEqual([c.total, c.count, c.biggest[0].amount], [20, 1, 20]);   // o lanche, todo devolvido, fica de fora
  assert.deepEqual([i.total, i.count, i.direction], [15, 1, 'in']);
  assert.equal(cat('Transferências in').count, 0);   // como gasto, esta categoria não tem nada
});

test('categoria: diz o orçamento dela, por mês ou por ano, e só nos gastos', () => {
  load({ transactions: [tx('2026-05-10', 'out', 80, 'Lazer'), tx('2026-05-10', 'in', 80, 'Lazer')],
    budgets: [{ id: 'BUD_000000000001', kind: 'budget', category: 'Lazer', amount: 600, period: 'year' }] });
  assert.deepEqual(cat('Lazer').budget, { amount: 600, period: 'year' });
  assert.equal(cat('Lazer', 'in').budget, null);
});

// ════════ mapa do ano ════════
const map = year => run('yearMap(year)', { year });

test('mapa: um dia por dia do ano, com os que ainda não chegaram e os de antes do primeiro movimento à parte', () => {
  load({ transactions: [tx('2026-02-10', 'in', 100, 'Salário'), tx('2026-02-12', 'out', 10, 'Lazer'), tx('2026-12-25', 'out', 99, 'Lazer', 'com data futura')] });
  const m = map('2026');
  assert.equal(m.days.length, 365);
  assert.deepEqual([m.days[0].date, m.days[0].weekday, m.days[364].date], ['2026-01-01', 3, '2026-12-31']);   // 1/1/2026 foi uma quinta
  assert.deepEqual(['2026-02-09', '2026-02-10', '2026-12-20', '2026-12-21'].map(d => dayOf(m, d).state), ['none', '', '', 'later']);
  assert.deepEqual([dayOf(m, '2026-12-25').spent, dayOf(m, '2026-12-25').level], [0, 0]);
  assert.deepEqual([m.total, m.free, m.top.date], [314, 313, '2026-02-12']);
  assert.equal(map('2024').days.length, 366);
});

test('mapa: conta os gastos do dia sem investimentos, amortizações nem transferências e menos o que foi devolvido', () => {
  const jantar = tx('2026-05-10', 'out', 80, 'Restauração', 'Jantar', { due: 60 });
  load({ transactions: [jantar, tx('2026-05-10', 'out', 5.5, 'Lazer'), tx('2026-05-10', 'out', 300, 'Investimentos'), tx('2026-05-10', 'out', 400, 'Amortização'),
    tx('2026-05-10', 'transfer', 200, 'Transferência', '', { to_account_id: 'ACC_000000000002' }), tx('2026-05-12', 'in', 60, 'Transferências in', 'MB WAY', { refund_of: jantar.id })] });
  const d = dayOf(map('2026'), '2026-05-10');
  assert.deepEqual([d.spent, d.moves], [25.5, 5]);
  assert.deepEqual([dayOf(map('2026'), '2026-05-12').spent, dayOf(map('2026'), '2026-05-12').moves], [0, 1]);
  // a janela do dia mostra tudo, primeiro os gastos, e soma o mesmo
  const w = run('dayDetail("2026-05-10")');
  assert.equal(w.spent, 25.5);
  assert.deepEqual(w.list.map(x => [x.t.category, x.amount]), [['Restauração', 20], ['Lazer', 5.5], ['Amortização', 400], ['Investimentos', 300], ['Transferência', 200]]);
});

test('mapa: as cores vão pelos quartos dos dias com gastos: um dia muito caro não apaga os outros', () => {
  load({ transactions: [10, 20, 30, 40, 50, 60, 70, 5000].map((v, i) => tx(`2026-03-0${i + 1}`, 'out', v, 'Lazer')) });
  const m = map('2026');
  assert.deepEqual(m.limits, [20, 40, 60]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(d => dayOf(m, `2026-03-0${d}`).level), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual(m.levels, [0, 1, 2, 3, 4]);
  // todos iguais: um nível só (e não quatro sem sentido)
  load({ transactions: ['01', '02', '03'].map(d => tx(`2026-03-${d}`, 'out', 25, 'Lazer')) });
  assert.deepEqual(map('2026').levels, [0, 1]);
});

test('mapa: a maior série de dias sem gastos (a mais recente, se houver iguais) e um ano sem gastos', () => {
  load({ transactions: [tx('2026-01-01', 'out', 1, 'Lazer'), tx('2026-01-05', 'out', 1, 'Lazer'), tx('2026-01-07', 'out', 1, 'Lazer'), tx('2026-01-11', 'out', 1, 'Lazer')] }, '2026-01-12');
  const m = map('2026');
  assert.deepEqual([m.streak, m.free, m.total], [{ days: 3, from: '2026-01-08', to: '2026-01-10' }, 8, 12]);
  load({ transactions: [tx('2026-01-01', 'in', 1, 'Salário')] });
  assert.deepEqual([map('2026').top, map('2026').limits], [null, []]);
  load();
  assert.deepEqual([map('2026').top, map('2026').total, map('2026').streak], [null, 0, null]);
});

// ════════ retrospetiva ════════
// 2026: ordenado de 1000 € por mês; renda de 400 €; em maio, umas férias de 900 €; em julho só se gastam 100 €
const YEAR = {
  accounts: [account],
  transactions: [tx('2025-12-10', 'in', 500, 'Salário'),
    ...['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].flatMap(m => [tx(`2026-${m}-02`, 'in', 1000, 'Salário', 'Ordenado'),
      tx(`2026-${m}-01`, 'out', m === '07' ? 100 : 400, 'Habitação', 'Renda')]),
    tx('2026-05-20', 'out', 900, 'Viagens', 'Férias')],
  investments: [inv(ETF, 'Ações'), inv(OURO, 'Ouro')],
  inv_moves: [move(ETF, '2026-02-10', 1000), move(OURO, '2026-02-10', 100)],
  valuations: [val(ETF, '2026-12', 1200), val(OURO, '2026-12', 90)],
};
const story = year => run('yearStory(year)', { year });
const screen = (s, id) => s.screens.find(x => x.id === id);

test('retrospetiva: os ecrãs por ordem, com os mesmos números do Resumo do ano', () => {
  load(YEAR);
  const s = story('2026'), r = run('yearSummary("2026")');
  assert.deepEqual([s.year, s.current, s.screens.map(x => x.id)], ['2026', true, ['start', 'networth', 'month', 'category', 'biggest', 'investments', 'end']]);
  assert.equal(s.screens[0].count, 25);
  const nw = screen(s, 'networth');
  assert.deepEqual([nw.start, nw.end, nw.diff, nw.startMonth], [1500, 9390, 7890, '2025-12']);
  assert.equal(nw.diff, Math.round((r.networth.end.total - r.networth.start.total) * 100) / 100);
  assert.deepEqual([nw.series.length, nw.series[0], nw.series[12]], [13, { month: '2025-12', value: 1500 }, { month: '2026-12', value: 9390 }]);
  const m = screen(s, 'month');
  assert.deepEqual([m.month, m.saved, m.rate], ['2026-07', 900, 0.9]);
  assert.deepEqual([m.bars.length, m.bars[4].rate, m.bars[6].rate, m.bars[11].rate], [12, 0, 0.9, null]);   // maio foi negativo; dezembro vai a meio
  const c = screen(s, 'category');
  assert.deepEqual([c.category, c.amount, c.perMonth, c.top.map(x => x.category)], ['Habitação', 4500, 375, ['Habitação', 'Viagens']]);
  assert.ok(Math.abs(c.share - 4500 / 5400) < 1e-9);
  assert.equal(screen(s, 'biggest').t.description, 'Férias');
  const i = screen(s, 'investments');
  assert.deepEqual([i.gain, i.net, i.best.name, i.best.gain], [190, 1100, 'Ações', 200]);
  assert.deepEqual([screen(s, 'end').in, screen(s, 'end').out, screen(s, 'end').saved, screen(s, 'end').networth, screen(s, 'end').gain], [12000, 5400, 6600, 9390, 190]);
});

test('retrospetiva: só entram os ecrãs com o que mostrar', () => {
  // só gastos, num mês: sem património do ano anterior, sem mês em que se poupou e sem investimentos
  load({ accounts: [account], transactions: [tx('2026-12-02', 'out', 10, 'Lazer')] });
  assert.deepEqual(story('2026').screens.map(x => x.id), ['start', 'category', 'biggest', 'end']);
  assert.equal(screen(story('2026'), 'end').gain, null);
  // gastou-se mais do que entrou em todos os meses: não há um "mês em que poupaste mais"
  load({ accounts: [account], transactions: ['10', '11'].flatMap(m => [tx(`2026-${m}-02`, 'in', 10, 'Salário'), tx(`2026-${m}-03`, 'out', 20, 'Lazer')]) });
  assert.equal(screen(story('2026'), 'month'), undefined);
  // um só investimento: não há "o que ganhou mais"
  load({ ...YEAR, investments: YEAR.investments.slice(0, 1), inv_moves: YEAR.inv_moves.slice(0, 1), valuations: YEAR.valuations.slice(0, 1) });
  assert.equal(screen(story('2026'), 'investments').best, null);
  // sem nada (ou num ano sem nada), não há retrospetiva
  load(YEAR);
  assert.equal(story('2023'), null);
  load();
  assert.equal(story('2026'), null);
});

test('retrospetiva: o cartão aparece de 15 de dezembro a 31 de janeiro, até se dispensar', () => {
  load(YEAR);
  const offer = (day, dismissed = []) => { at(day); return run('storyOffer(dismissed)', { dismissed }); };
  assert.equal(offer('2026-12-14'), null);
  assert.deepEqual(offer('2026-12-15'), { id: 'story-2026', year: '2026', current: true });
  assert.deepEqual(offer('2027-01-31'), { id: 'story-2026', year: '2026', current: false });
  assert.equal(offer('2027-02-01'), null);
  assert.equal(offer('2027-01-10', ['story-2026']), null);
  assert.equal(offer('2026-12-20', ['story-2025']).year, '2026');   // dispensar a de um ano não esconde a do seguinte
  load({}, '2026-12-20');
  assert.equal(offer('2026-12-20'), null);   // sem dados não há o que mostrar
});
