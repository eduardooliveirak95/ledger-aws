// Testes dos Investimentos num ano (investmentPeriod, o ganho das vendas pelo custo médio, os anos que se podem escolher e o
// que fica escolhido até fechar o separador), com dados inventados.
// Correm no Node, sem browser: os ficheiros do site são carregados num contexto isolado (vm). O "hoje" é fixo (13/10/2026).
//
//     node --test tests/investimentos-ano.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({ Intl });
for (const f of ['util.js', 'calc.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('todayISO = () => "2026-10-13"', ctx);
const run = (code, vars = {}) => {
  Object.assign(ctx, vars);
  return vm.runInContext(code, ctx);
};

const A = 'INV_00000000000a', B = 'INV_00000000000b';
let seq = 0;
const inv = (id, name = id) => ({ id, kind: 'investment', name, inv_type: 'ETF', notes: '' });
const move = (id, date, amount, kind = 'contribution') =>
  ({ id: `IMV_${date}_${String(++seq).padStart(12, '0')}`, kind: 'inv_move', investment_id: id, date, move: kind, amount, description: '' });
const val = (id, month, value) => ({ id: `VAL_${id.slice(4)}_${month}`, kind: 'valuation', investment_id: id, month, value });
const load = (moves, vals, invs = [inv(A, 'Ações')]) =>
  run('D = { ...emptyData(), investments: invs, inv_moves: moves, valuations: vals }', { invs, moves, vals });
const period = (year, id = '') => run('investmentPeriod(yearPeriod(year), id)', { year, id });
// os arrays e os objetos do contexto isolado passam a ser daqui (senão o deepEqual diz que são diferentes)
const plain = x => JSON.parse(JSON.stringify(x));
const close = (got, want) => assert.ok(Math.abs(got - want) < 1e-6, `esperava ${want}, deu ${got}`);

test('um ano: o investido, o vendido, o valor no início e no fim e o ganho do ano', () => {
  load([move(A, '2025-03-10', 1000), move(A, '2026-02-10', 500), move(A, '2026-05-10', 300), move(A, '2026-06-20', 200, 'withdrawal')],
    [val(A, '2025-12', 1100), val(A, '2026-09', 1800)]);
  const r = period('2026').rows[0];
  assert.deepEqual(plain([r.start, r.in, r.out, r.net, r.end, r.gain]), [1100, 800, 200, 600, 1800, 100]);
  // num ano que já acabou, o fim é o de dezembro; antes do 1.º aporte não há linha
  const r25 = period('2025').rows[0];
  assert.deepEqual(plain([r25.start, r25.in, r25.out, r25.end, r25.gain]), [0, 1000, 0, 1100, 100]);
  assert.deepEqual(plain(period('2024').rows), []);
});

test('o ganho das vendas é pelo custo médio, só das vendas desse ano', () => {
  // 1000 € postos, a valer 2000 € no fim de 2025: vender 500 € em 2026 é vender 1/4, com 250 € de custo e 250 € de ganho
  load([move(A, '2024-01-10', 1000), move(A, '2026-03-05', 500, 'withdrawal')], [val(A, '2025-12', 2000), val(A, '2026-03', 1500)]);
  const r = period('2026').rows[0];
  close(r.soldGain, 250);
  assert.equal(r.out, 500);
  assert.equal(period('2025').rows[0].soldGain, 0);
  // o custo do que fica é o mesmo do averageCost (750 €), e costTrail diz a parte do custo de cada venda
  assert.equal(run('averageCost(id)', { id: A }), 750);
  const sales = run('costTrail(id).sales', { id: A });
  assert.equal(sales.length, 1);
  close(sales[0].cost, 250);
  // vender com perda: 1000 € postos a valer 800 €, vender 400 € (metade) tira 500 € de custo: −100 €
  load([move(A, '2026-01-10', 1000), move(A, '2026-04-05', 400, 'withdrawal')], [val(A, '2026-03', 800), val(A, '2026-04', 400)]);
  close(period('2026').rows[0].soldGain, -100);
});

test('o total junta os investimentos; com filtro, só esse; a rentabilidade no período é a mesma do Resumo do ano', () => {
  load([move(A, '2026-02-10', 1000), move(B, '2025-05-10', 2000), move(B, '2026-07-01', 500, 'withdrawal')],
    [val(A, '2026-09', 1100), val(B, '2025-12', 2200), val(B, '2026-09', 1800)], [inv(A, 'Ações'), inv(B, 'Obrigações')]);
  const all = period('2026');
  assert.deepEqual(plain(all.rows.map(r => r.name)), ['Ações', 'Obrigações']);
  assert.deepEqual(plain([all.total.start, all.total.in, all.total.out, all.total.end, all.total.gain]), [2200, 1000, 500, 2900, 200]);
  const onlyB = period('2026', B);
  assert.deepEqual(plain(onlyB.rows.map(r => r.name)), ['Obrigações']);
  assert.deepEqual(plain([onlyB.total.in, onlyB.total.out, onlyB.total.gain]), [0, 500, 100]);
  // o Resumo do ano usa a mesma conta
  const y = run('yearSummary("2026").investments');
  assert.deepEqual(plain(y.rows.map(r => [r.start, r.net, r.end, r.gain])), plain(all.rows.map(r => [r.start, r.net, r.end, r.gain])));
  close(y.total.ret, all.total.ret);
  // um investimento sem nada nesse ano: sem linha, o total a zeros e sem rentabilidade
  const none = period('2024', A);
  assert.deepEqual(plain([none.rows.length, none.total.in, none.total.gain]), [0, 0, 0]);
  assert.ok(Number.isNaN(none.total.ret));
});

test('os anos que se podem escolher: do 1.º aporte, resgate ou valor até hoje', () => {
  load([], []);
  assert.deepEqual(plain(run('investmentYears()')), ['2026']);
  load([move(A, '2024-11-03', 100)], [val(A, '2025-01', 110)]);
  assert.deepEqual(plain(run('investmentYears()')), ['2024', '2025', '2026']);
  assert.deepEqual(plain([...run('investmentMonths()')].sort()), ['2024-11', '2025-01']);
  // um aporte com data no ano seguinte não abre esse ano (ainda não conta no valor: o fim dava 0 e o ganho errado)
  load([move(A, '2025-11-03', 100), move(A, '2027-01-05', 200)], [val(A, '2026-11', 150)]);
  assert.deepEqual(plain(run('investmentYears()')), ['2025', '2026']);
  assert.deepEqual(plain([...run('investmentMonths()')].sort()), ['2025-11']);
  load([move(A, '2024-11-03', 100)], [val(A, '2025-01', 110)]);
  // a grelha dos anos dos Investimentos: os anos sem aportes, resgates nem valores ficam mais claros
  const g = run('periodGrid("year", "2025-01", undefined, investmentMonths())');
  assert.deepEqual(plain(g.items.map(x => [x.label, x.has, x.chosen, x.current])),
    [['2024', true, false, false], ['2025', true, true, false], ['2026', false, false, true]]);
});

test('o que fica escolhido nos Investimentos: o que não tiver o formato certo volta a "Sempre", na carteira completa', () => {
  assert.deepEqual(plain(run('invView(null)')), { mode: 'all', year: '2026', filter: '' });
  assert.deepEqual(plain(run('invView(v)', { v: { mode: 'year', year: '2024', filter: A } })), { mode: 'year', year: '2024', filter: A });
  assert.deepEqual(plain(run('invView(v)', { v: { mode: 'month', year: '24', filter: 5 } })), { mode: 'all', year: '2026', filter: '' });
  assert.deepEqual(plain(run('invView(v)', { v: { year: 2024, filter: 'x'.repeat(101) } })), { mode: 'all', year: '2026', filter: '' });
  assert.deepEqual(plain(run('invView("texto")')), { mode: 'all', year: '2026', filter: '' });
});
