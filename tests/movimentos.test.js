// Testes dos Movimentos, com dados inventados: a pesquisa (filterTx com texto e os totais por mês), os reembolsos do "a receber",
// a categoria sugerida pela descrição, o "Anular", as contas fechadas, os filtros guardados e a etiqueta em lote.
// Correm no Node, sem browser: os ficheiros do site são carregados num contexto isolado (vm).
//
//     node --test tests/movimentos.test.js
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

const ACC = 'ACC_000000000001';
const tx = (id, date, direction, amount, category, description) =>
  ({ id: 'TX_' + String(id).padStart(12, '0'), kind: 'transaction', date, direction, amount, account_id: ACC, category, description });
const TXS = [
  tx(1, '2026-09-01', 'out', 650, 'Habitação', 'Renda de casa'),
  tx(2, '2026-09-05', 'out', 45.9, 'Supermercado', 'Compras da semana'),
  tx(3, '2026-09-12', 'out', 23.4, 'Casa', 'Conta da água'),
  tx(4, '2026-09-25', 'in', 1800, 'Salário', 'Ordenado de setembro'),
  tx(5, '2026-10-01', 'out', 650, 'Habitação', 'Renda de casa'),
];
run('D = { ...emptyData(), accounts: [{ id: acc, kind: "account", name: "Conta à ordem", opening_balance: 0 }], transactions: txs }',
  { acc: ACC, txs: TXS });
const ids = filters => run('filterTx(f).map(t => t.id.slice(-1))', { f: filters });

test('sem texto, a pesquisa não filtra nada', () => {
  assert.deepEqual(ids({ text: '' }), ['1', '2', '3', '4', '5']);
  assert.deepEqual(ids({ text: '   ' }), ['1', '2', '3', '4', '5']);
});

test('procura na descrição sem distinguir maiúsculas nem acentos', () => {
  assert.deepEqual(ids({ text: 'RENDA' }), ['1', '5']);
  assert.deepEqual(ids({ text: 'agua' }), ['3']);
  assert.deepEqual(ids({ text: 'Água' }), ['3']);
});

test('procura também na categoria e no valor (com vírgula)', () => {
  assert.deepEqual(ids({ text: 'supermercado' }), ['2']);
  assert.deepEqual(ids({ text: 'habitacao' }), ['1', '5']);
  assert.deepEqual(ids({ text: '45,9' }), ['2']);
  assert.deepEqual(ids({ text: '1800' }), ['4']);
});

test('com várias palavras, todas têm de aparecer (em qualquer ordem)', () => {
  assert.deepEqual(ids({ text: 'casa renda' }), ['1', '5']);
  assert.deepEqual(ids({ text: 'renda água' }), []);
});

test('junta-se aos outros filtros (período e categorias)', () => {
  assert.deepEqual(ids({ text: 'renda', from: '2026-10', to: '2026-10' }), ['5']);
  assert.deepEqual(ids({ text: 'casa', catOut: ['Casa'] }), ['3']);
});

test('os totais por mês dos gráficos também seguem a pesquisa', () => {
  const flows = run('monthlyFlows(["2026-09", "2026-10"], { text: "renda" })');
  assert.deepEqual(flows.out, [650, 650]);
  assert.deepEqual(flows.in, [0, 0]);
});

test('etiquetas: "#etiqueta" encontra os movimentos dela, de qualquer categoria, sem acentos', () => {
  const tagged = [...TXS, { ...tx(6, '2026-09-20', 'out', 80, 'Restauração', 'Jantar'), tags: ['Férias 2026', 'amigos'] },
    { ...tx(7, '2026-09-21', 'out', 30, 'Transportes', 'Gasolina'), tags: ['férias 2026'] }];
  run('D.transactions = txs', { txs: tagged });
  try {
    assert.deepEqual(ids({ text: '#ferias' }), ['6', '7']);
    assert.deepEqual(ids({ text: '#amigos' }), ['6']);
    assert.deepEqual(ids({ text: '#casa' }), []);   // "Renda de casa" e a categoria "Casa" não são etiquetas
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('a receber: os gastos com uma parte por devolver, ainda não recebidos', () => {
  const list = [...TXS, { ...tx(6, '2026-09-20', 'out', 80, 'Restauração', 'Jantar'), due: 60 },
    { ...tx(7, '2026-09-02', 'out', 40, 'Restauração', 'Almoço'), due: 25.5 },
    { ...tx(8, '2026-09-03', 'out', 40, 'Restauração', 'Já pago'), due: 20, due_paid: true }];
  run('D.transactions = txs', { txs: list });
  try {
    const r = run('receivables()');
    assert.deepEqual(r.list.map(x => x.t.id.slice(-1)), ['7', '6']);   // do mais antigo para o mais recente
    assert.equal(r.total, 85.5);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('a receber por pessoa: junta pelo "De quem" (sem acentos nem maiúsculas), primeiro quem deve mais, os sem nome no fim', () => {
  const list = [...TXS, { ...tx(6, '2026-09-20', 'out', 80, 'Restauração', 'Jantar'), due: 60, due_from: 'Joao' },
    { ...tx(7, '2026-09-02', 'out', 40, 'Restauração', 'Almoço'), due: 25.5, due_from: 'Ana' },
    { ...tx(8, '2026-09-26', 'out', 30, 'Lazer', 'Cinema'), due: 10, due_from: ' JOÃO ' },
    { ...tx(9, '2026-09-27', 'out', 20, 'Lazer', 'Bowling'), due: 70, due_from: 'Rui', due_paid: true },
    { ...tx(10, '2026-09-28', 'out', 15, 'Lazer', 'Café'), due: 5 }];
  run('D.transactions = txs', { txs: list });
  try {
    const g = run('receivablesByPerson()');
    // o João junta os dois (escrito como no gasto mais recente); o Rui já pagou; o café não tem nome e fica no fim
    assert.deepEqual(g.map(x => [x.person, x.total, x.list.map(y => y.t.id.slice(-2))]),
      [['JOÃO', 70, ['06', '08']], ['Ana', 25.5, ['07']], ['', 5, ['10']]]);
    // as sugestões do campo: do gasto mais recente para o mais antigo, sem repetir
    assert.deepEqual(run('knownPeople()'), ['Rui', 'JOÃO', 'Ana']);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('a receber: "Dividir por N" dá a parte dos outros; no "Recebido", as entradas que falam da pessoa vêm primeiro', () => {
  assert.deepEqual([run('splitDue(80, 4)'), run('splitDue(10, 3)'), run('splitDue(84, 2)')], [60, 6.67, 42]);
  const jantar = { ...tx(6, '2026-09-20', 'out', 84, 'Restauração', 'Jantar'), due: 21, due_from: 'João Silva' };
  const perto = tx(7, '2026-09-21', 'in', 21, 'Transferências in', 'MB WAY Eva');
  const dele = tx(8, '2026-09-22', 'in', 25, 'Transferências in', 'MB WAY de JOAO S.');
  const silvana = tx(9, '2026-09-23', 'in', 22, 'Transferências in', 'Silvana');   // "silva" dentro de outra palavra não conta
  run('D.transactions = txs', { txs: [...TXS, jantar, perto, dele, silvana] });
  try {
    // (o ordenado de setembro, dos dados de base, também é uma entrada sem ligação: fica no fim, o valor mais longe)
    assert.deepEqual(run('refundCandidates(id).map(t => t.id.slice(-2))', { id: jantar.id }), ['08', '07', '09', '04']);
    assert.deepEqual([run('mentionsPerson(t, "João Silva")', { t: dele }), run('mentionsPerson(t, "João Silva")', { t: silvana }),
      run('mentionsPerson(t, "Amigos dos jantares")', { t: { description: 'jantar dos amigos' } })], [true, false, true]);
    // sem "De quem", fica como antes: o valor mais perto primeiro
    run('D.transactions = txs', { txs: [...TXS, { ...jantar, due_from: undefined }, perto, dele, silvana] });
    assert.deepEqual(run('refundCandidates(id).map(t => t.id.slice(-2))', { id: jantar.id }), ['07', '09', '08', '04']);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('reembolsos: a entrada associada abate ao gasto, na categoria dele, e não conta como entrada', () => {
  const jantar = { ...tx(6, '2026-09-20', 'out', 84, 'Restauração', 'Jantar'), due: 63 };
  const mbway1 = { ...tx(7, '2026-09-21', 'in', 21, 'Transferências in', 'MB WAY Ana'), refund_of: jantar.id };
  const mbway2 = { ...tx(8, '2026-09-22', 'in', 21, 'Transferências in', 'MB WAY Rui'), refund_of: jantar.id };
  const solto = tx(9, '2026-09-23', 'in', 21, 'Transferências in', 'MB WAY Eva');
  const cafe = { ...tx(5, '2026-09-24', 'out', 10, 'Restauração', 'Cafés'), id: 'TX_' + 'c'.repeat(12), due: 6 };   // já devolvido todo
  const mbway3 = { ...tx(4, '2026-09-25', 'in', 6, 'Transferências in', 'MB WAY cafés'), id: 'TX_' + 'd'.repeat(12), refund_of: cafe.id };
  run('D.transactions = txs', { txs: [...TXS, jantar, mbway1, mbway2, solto] });
  try {
    const sept = run('flowTotals(filterTx({ from: "2026-09", to: "2026-09" }))');
    // entradas: 1800 do salário + 21 do MB WAY solto; gastos: 650 + 45,9 + 23,4 + 84 − 42
    assert.deepEqual([sept.in, sept.out, sept.saved], [1821, 761.3, 1059.7]);
    assert.deepEqual(run('categoryTotals(filterTx({ from: "2026-09", to: "2026-09" }), "out")').find(c => c[0] === 'Restauração'), ['Restauração', 42]);
    assert.deepEqual(run('categoryTotals(filterTx({ from: "2026-09", to: "2026-09" }), "in")').map(c => c[1]), [1800, 21]);
    assert.equal(run('monthlyFlows(["2026-09"], {}).out[0]'), 761.3);
    // filtrar a categoria do gasto mostra o gasto (os reembolsos são entradas e não contam por si)
    assert.deepEqual(ids({ catOut: ['Restauração'] }), ['6']);
    // falta receber 21; a Eva ainda pode ser associada (é a de valor mais perto)
    const r = run('receivables()');
    assert.deepEqual([r.list.length, r.list[0].received, r.list[0].left], [1, 42, 21]);
    assert.equal(run('refundCandidates(id)[0].id', { id: jantar.id }), solto.id);
    // um gasto já todo devolvido sai do painel, mesmo sem estar marcado como recebido
    run('D.transactions = txs', { txs: [...TXS, jantar, mbway1, mbway2, solto, cafe, mbway3] });
    assert.deepEqual(run('receivables().list').map(x => x.t.id), [jantar.id]);
    // se o gasto for apagado, os MB WAY voltam a ser entradas normais
    run('D.transactions = txs', { txs: [...TXS, mbway1, mbway2] });
    assert.equal(run('flowTotals(filterTx({ from: "2026-09", to: "2026-09" })).in'), 1842);
    // e podem ser associados a outro gasto (o refund_of antigo já não aponta para nada)
    const outro = { ...tx(5, '2026-09-20', 'out', 42, 'Restauração', 'Jantar (o certo)'), id: 'TX_' + 'e'.repeat(12), due: 42 };
    run('D.transactions = txs', { txs: [...TXS, mbway1, mbway2, outro] });
    const cands = run('refundCandidates(id).map(t => t.id)', { id: outro.id });
    assert.ok(cands.includes(mbway1.id) && cands.includes(mbway2.id), String(cands));
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('reembolsos: abatem no mês do gasto, nunca mais do que o gasto; o saldo do mês é o dinheiro a sério', () => {
  const jantar = { ...tx(6, '2026-09-30', 'out', 84, 'Restauração', 'Jantar'), due: 63 };
  const mbway = { ...tx(7, '2026-10-02', 'in', 100, 'Transferências in', 'MB WAY a mais'), refund_of: jantar.id };
  run('D.transactions = txs', { txs: [...TXS, jantar, mbway] });
  try {
    const sept = run('flowTotals(filterTx({ from: "2026-09", to: "2026-09" }))');
    const oct = run('flowTotals(filterTx({ from: "2026-10", to: "2026-10" }))');
    // setembro: o jantar conta 0 (devolveram mais do que custou), sem ficar negativo; o saldo do mês foi −84
    assert.equal(run('categoryTotals(filterTx({ from: "2026-09", to: "2026-09" }), "out")').find(c => c[0] === 'Restauração')[1], 0);
    assert.deepEqual([sept.out, sept.net], [719.3, 996.7]);
    // outubro: o MB WAY não é entrada nem gasto, mas entrou na conta
    assert.deepEqual([oct.in, oct.out, oct.net], [0, 650, -550]);
    const flows = run('monthlyFlows(["2026-09", "2026-10"], {})');
    assert.deepEqual([flows.out, flows.in], [[719.3, 650], [1800, 0]]);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('sugestão de categoria pela descrição: a mesma descrição primeiro, depois a mais usada entre as parecidas', () => {
  const extra = [
    tx(10, '2026-08-02', 'out', 30, 'Supermercado', 'Mercearia'),
    tx(11, '2026-08-20', 'out', 12, 'Casa', 'Mercearia'),              // a mesma descrição, mais recente: é esta que conta
    tx(12, '2026-08-21', 'out', 40, 'Supermercado', 'Compras Frutaria Exemplo'),
    tx(13, '2026-08-22', 'out', 35, 'Supermercado', 'Frutaria Exemplo Bairro'),
    tx(14, '2026-08-30', 'out', 9, 'Restauração', 'Frutaria Exemplo take-away'), // mais recente, mas só 1 contra 2
    tx(15, '2026-08-05', 'out', 5, 'Outros', 'Café da esquina'),         // «Outros» é o "ainda não arrumei": não se sugere
    tx(16, '2026-08-06', 'in', 50, 'Reembolsos', 'Mercearia'),          // outro sentido: não entra nas saídas
    tx(17, '2026-08-07', 'out', 20, 'Combustível', 'Gasolina'),
    tx(18, '2026-08-09', 'out', 21, 'Carro', 'Gasóleo e gasolina'),      // empate 1 a 1 em "gas": ganha a mais recente
    tx(19, '2026-08-10', 'transfer', 100, 'Transferência', 'Para a poupança'),   // as transferências não têm categoria a sugerir
  ];
  run('D.transactions = txs', { txs: [...TXS, ...extra] });
  try {
    const sug = (direction, description) => run('suggestCategory(d, t)', { d: direction, t: description });
    assert.equal(sug('out', 'mercearia'), 'Casa');
    assert.equal(sug('out', '  MERCEARIA '), 'Casa');
    assert.equal(sug('in', 'Mercearia'), 'Reembolsos');
    assert.equal(sug('out', 'frutaria'), 'Supermercado');
    assert.equal(sug('out', 'agua'), 'Casa');                // sem acentos: "Conta da água"
    assert.equal(sug('out', 'gas'), 'Carro');
    assert.equal(sug('out', 'gasolina'), 'Combustível');     // a descrição igual ganha às parecidas
    assert.equal(sug('out', 'cafe da esquina'), '');
    assert.equal(sug('out', 'fr'), '');                      // menos de 3 letras só serve se for a descrição inteira
    assert.equal(sug('out', 'nunca visto'), '');
    assert.equal(sug('out', ''), '');
    assert.equal(sug('transfer', 'Para a poupança'), '');
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('descrições já usadas: as mais usadas primeiro, sem repetir as que só diferem em maiúsculas ou acentos', () => {
  const extra = [
    tx(20, '2026-08-01', 'out', 1, 'Restauração', 'café'),
    tx(21, '2026-08-03', 'out', 1, 'Restauração', 'Café'),               // a escrita mais recente é a que fica
    tx(22, '2026-08-02', 'out', 1, 'Restauração', 'CAFE'),
    tx(23, '2026-08-04', 'out', 1, 'Outros', '   '),                     // sem descrição: não entra
    tx(24, '2026-08-05', 'transfer', 100, 'Transferência', 'Para a poupança'),
  ];
  run('D.transactions = txs', { txs: [...TXS, ...extra] });
  try {
    assert.deepEqual(run('knownDescriptions("out")'), ['Café', 'Renda de casa', 'Conta da água', 'Compras da semana']);
    assert.deepEqual(run('knownDescriptions("out", 2)'), ['Café', 'Renda de casa']);
    assert.deepEqual(run('knownDescriptions("in")'), ['Ordenado de setembro']);
    assert.deepEqual(run('knownDescriptions("transfer")'), ['Para a poupança']);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }
});

test('anular um apagar: os registos apagados guardam-se antes de saírem de D (itemsWithIds) e voltar a gravá-los repõe tudo', () => {
  const ids = [TXS[1].id, ACC, 'TX_' + 'f'.repeat(12)];   // um movimento, a conta e um id que não existe
  const gone = run('gone = itemsWithIds(ids)', { ids });
  assert.deepEqual(gone.map(x => x.id).sort(), [ACC, TXS[1].id].sort());
  assert.deepEqual(gone.find(x => x.id === TXS[1].id), TXS[1]);
  try {
    // depois de apagados, continuam guardados inteiros; voltar a gravá-los repõe D
    run('applyChanges({ deleted: ids })', { ids });
    assert.equal(run('D.transactions.length'), TXS.length - 1);
    assert.equal(run('D.accounts.length'), 0);
    assert.equal(run('gone.length'), 2);
    run('applyChanges({ saved: gone })');
    assert.deepEqual(run('D.transactions.map(t => t.id).sort()'), TXS.map(t => t.id).sort());
    assert.equal(run('D.accounts[0].name'), 'Conta à ordem');
  } finally {
    run('D = { ...emptyData(), accounts: [{ id: acc, kind: "account", name: "Conta à ordem", opening_balance: 0 }], transactions: txs }',
      { acc: ACC, txs: TXS });
  }
});

test('contas fechadas: só as abertas para escolher (e a do movimento antigo); fechar com saldo propõe a transferência certa', () => {
  const OLD = 'ACC_000000000002', NEW = 'ACC_000000000003';
  const accs = [{ id: ACC, kind: 'account', name: 'Conta à ordem', opening_balance: 0 },
    { id: OLD, kind: 'account', name: 'Banco antigo', opening_balance: 500, archived: true },
    { id: NEW, kind: 'account', name: 'Banco novo', opening_balance: 0 }];
  const extra = [{ ...tx(30, '2026-09-10', 'out', 120.5, 'Casa', 'Última renda'), account_id: OLD }];
  run('D.accounts = accs; D.transactions = txs', { accs, txs: [...TXS, ...extra] });
  try {
    assert.deepEqual(run('accountOptions()'), [{ value: NEW, label: 'Banco novo' }, { value: ACC, label: 'Conta à ordem' }]);
    assert.deepEqual(run('accountOptions([old])', { old: OLD }).map(o => o.label), ['Banco antigo (fechada)', 'Banco novo', 'Conta à ordem']);
    assert.equal(run('accountOptions([], true).length'), 3);
    // a conta que vem num movimento novo: a filtrada, senão a principal, senão a 1.ª; uma fechada ou apagada não está nas
    // opções e passa à seguinte
    const pick = (filtered, main) => run('defaultAccount(accountOptions(), f, m)', { f: filtered, m: main });
    assert.deepEqual([pick(ACC, NEW), pick('', ACC), pick('', ''), pick('', OLD), pick('', 'ACC_000000000999'), pick(OLD, ACC)],
      [ACC, ACC, NEW, NEW, NEW, ACC]);
    // a principal: a marcada ("main") e aberta; uma fechada nunca é; com duas marcadas, a 1.ª por nome; sem nenhuma, ''
    const mainOf = ids => run('D.accounts = accs.map(a => ({ ...a, main: ids.includes(a.id) })); mainAccountId()', { accs, ids });
    assert.deepEqual([mainOf([]), mainOf([ACC]), mainOf([OLD]), mainOf([ACC, NEW]), mainOf([OLD, ACC])], ['', ACC, '', NEW, ACC]);
    run('D.accounts = accs', { accs });
    // a conta fechada continua a contar nos totais e no saldo (o histórico não muda por fechar)
    const total = run('totalAccountsBalance()');
    run('D.accounts = D.accounts.map(a => ({ ...a, archived: false }))');
    assert.equal(run('totalAccountsBalance()'), total);
    // fechar com 379,50 € lá dentro: transferência da antiga para a nova, com a data dada e a antiga a 0 €
    const t = run('closingTransfer(old, nw, "2026-11-13")', { old: OLD, nw: NEW });
    assert.deepEqual([t.direction, t.account_id, t.to_account_id, t.amount, t.date, t.category, t.description],
      ['transfer', OLD, NEW, 379.5, '2026-11-13', 'Transferência', 'Fecho da conta Banco antigo']);
    run('D.transactions.push({ ...move, id: "TX_2026-11-13_000000000099" })', { move: t });
    assert.equal(run('accountBalance(old)', { old: OLD }), 0);
    assert.equal(run('totalAccountsBalance()'), total);   // passar o dinheiro de uma conta para outra não muda o total
    // a mudar o saldo inicial (+100 €) e o nome na mesma gravação: a transferência leva a diferença e o nome novo
    const edit = run('closingTransfer(old, nw, "2026-11-13", { opening_balance: 600, name: "Banco velho" })', { old: OLD, nw: NEW });
    assert.deepEqual([edit.account_id, edit.amount, edit.description], [OLD, 100, 'Fecho da conta Banco velho']);
    assert.equal(run('closingTransfer(old, nw, "2026-11-13", { opening_balance: 500 })', { old: OLD, nw: NEW }), null);
    // a 0 € (ou sem conta de destino, ou a própria) não há transferência
    assert.equal(run('closingTransfer(old, nw, "2026-11-13")', { old: OLD, nw: NEW }), null);
    assert.equal(run('closingTransfer(nw, "", "2026-11-13")', { nw: ACC }), null);
    assert.equal(run('closingTransfer(nw, nw, "2026-11-13")', { nw: ACC }), null);
    // com saldo negativo (a descoberto), o dinheiro vem da outra conta
    run('D.transactions.push({ ...move, id: "TX_2026-11-14_000000000098", date: "2026-11-14", amount: 50 })', { move: t });
    const back = run('closingTransfer(old, nw, "2026-11-15")', { old: OLD, nw: NEW });
    assert.deepEqual([back.account_id, back.to_account_id, back.amount], [NEW, OLD, 50]);
  } finally {
    run('D = { ...emptyData(), accounts: [{ id: acc, kind: "account", name: "Conta à ordem", opening_balance: 0 }], transactions: txs }',
      { acc: ACC, txs: TXS });
  }
});

test('filtros guardados: os campos a gravar, aplicar (sem a conta apagada), qual está aplicado e procurar pelo nome', () => {
  const mfl = (n, name, extra = {}) => ({ id: 'MFL_' + String(n).padStart(12, '0'), kind: 'mov_filter', name, cat_in: [], cat_out: [], search: '', ...extra });
  const now = { account: ACC, catIn: [], catOut: ['Restauração', 'Casa'], search: ' #férias ' };
  // gravar: a pesquisa sem espaços nas pontas e, sem conta, sem o account_id (todas as contas)
  assert.deepEqual(run('movFilterFields(s)', { s: now }), { account_id: ACC, cat_in: [], cat_out: ['Restauração', 'Casa'], search: '#férias' });
  assert.ok(!('account_id' in run('movFilterFields(s)', { s: { ...now, account: '' } })));
  run('D.mov_filters = l', { l: [mfl(1, 'Restauração', { account_id: ACC, cat_out: ['Casa', 'Restauração'], search: '#férias' }),
    mfl(2, 'Antiga', { account_id: 'ACC_999999999999', cat_in: ['Salário'] })] });
  try {
    // aplicar: a conta que já não existe fica "Todas as contas"
    assert.deepEqual(run('movFilterState(D.mov_filters[1])'), { account: '', catIn: ['Salário'], catOut: [], search: '' });
    // o aplicado: as categorias por outra ordem e a pesquisa com espaços contam como iguais
    assert.equal(run('currentMovFilter(s)?.name', { s: now }), 'Restauração');
    assert.equal(run('currentMovFilter(s)', { s: { ...now, search: '' } }), null);
    assert.equal(run('currentMovFilter(s)?.name', { s: { account: '', catIn: ['Salário'], catOut: [], search: '' } }), 'Antiga');
    // sem nada escolhido não há nada para guardar nem filtro aplicado
    const none = { account: '', catIn: [], catOut: [], search: '  ' };
    assert.deepEqual([run('movFilterEmpty(s)', { s: none }), run('movFilterEmpty(s)', { s: now }), run('currentMovFilter(s)', { s: none })], [true, false, null]);
    // o mesmo nome, sem ligar a maiúsculas nem acentos, para gravar por cima
    assert.deepEqual([run('movFilterNamed("restauracao")?.id'), run('movFilterNamed("outro")')], ['MFL_000000000001', null]);
  } finally {
    run('D.mov_filters = []');
  }
});

test('etiqueta em lote: limpa o que se escreve, junta-a a entradas e saídas, sem repetir nem passar das 5, e o filtro dela', () => {
  // o "#" do início e os espaços nas pontas saem; até 30 caracteres (como no servidor)
  assert.deepEqual(['  #Férias 2026 ', '##casa', '#', 'x'.repeat(40)].map(t => run('cleanTag(t)', { t })), ['Férias 2026', 'casa', '', 'x'.repeat(30)]);
  const four = ['a', 'b', 'c', 'd'], five = [...four, 'e'];
  const list = [{ ...tx(11, '2026-09-20', 'out', 80, 'Restauração', 'Jantar') },
    { ...tx(12, '2026-09-21', 'in', 50, 'Transferências in', 'MB WAY'), tags: ['amigos'] },
    { ...tx(13, '2026-09-22', 'out', 30, 'Transportes', 'Gasolina'), tags: ['FÉRIAS 2026'] },   // já a tem (outras maiúsculas)
    { ...tx(14, '2026-09-23', 'out', 12, 'Restauração', 'Café'), tags: four },                   // ainda cabe uma
    { ...tx(15, '2026-09-24', 'out', 9, 'Restauração', 'Bolo'), tags: five }];                   // já tem 5
  const r = run('addTagTo(l, "Férias 2026")', { l: list });
  assert.deepEqual(r.items.map(t => [t.id.slice(-2), t.tags]), [['11', ['Férias 2026']], ['12', ['amigos', 'Férias 2026']],
    ['14', [...four, 'Férias 2026']]]);
  assert.deepEqual([r.had, r.full], [1, 1]);
  // os movimentos de D não mudam (só os que se gravam)
  assert.equal(list[0].tags, undefined);
  assert.equal(r.items[0].direction, 'out');
  assert.equal(r.items[1].direction, 'in');

  // as etiquetas já usadas, a do movimento mais recente primeiro, sem repetidas (sem maiúsculas nem acentos)
  run('D.transactions = txs', { txs: [...TXS, ...list] });
  try {
    assert.deepEqual(run('knownTags()'), ['a', 'b', 'c', 'd', 'e', 'FÉRIAS 2026', 'amigos']);
  } finally {
    run('D.transactions = txs', { txs: TXS });
  }

  // o filtro da etiqueta: a pesquisa "#etiqueta" sem conta nem categorias, com o nome "#etiqueta"
  const mfl = (n, name, extra = {}) => ({ id: 'MFL_' + String(n).padStart(12, '0'), kind: 'mov_filter', name, cat_in: [], cat_out: [], search: '', ...extra });
  assert.deepEqual(run('tagFilter("Férias 2026")'), { kind: 'mov_filter', name: '#Férias 2026', cat_in: [], cat_out: [], search: '#Férias 2026' });
  run('D.mov_filters = l', { l: [mfl(1, 'Viagem', { search: '#Férias 2026' }), mfl(2, '#casa', { cat_out: ['Casa'] })] });
  try {
    // já há um filtro igual (com outro nome): não se cria outro
    assert.equal(run('tagFilter("Férias 2026")'), null);
    // com o nome de um que já existe (e é diferente), fica no lugar dele
    assert.deepEqual(run('tagFilter("casa")'), { kind: 'mov_filter', id: 'MFL_000000000002', name: '#casa', cat_in: [], cat_out: [], search: '#casa' });
    // e a pesquisa do filtro encontra os movimentos com a etiqueta, entradas e saídas (sem o que já tinha 5)
    run('D.transactions = txs', { txs: [...TXS, ...r.items, list[2], list[4]] });
    assert.deepEqual(run('filterTx({ text: "#Férias 2026" }).map(t => t.id.slice(-2)).sort()'), ['11', '12', '13', '14']);
  } finally {
    run('D.mov_filters = []; D.transactions = txs', { txs: TXS });
  }
});

test('o que fica escolhido até fechar o separador: o que não tiver o formato certo volta ao de entrar', () => {
  vm.runInContext('var keepToday = todayISO; todayISO = () => "2026-11-22"', ctx);
  try {
    const base = { mode: 'month', anchor: '2026-11', account: '', catIn: [], catOut: [], search: '' };
    assert.deepEqual(run('movView(null)'), base);
    assert.deepEqual(run('movView("texto")'), base);
    assert.deepEqual(run('movView(v)', { v: { mode: 'year', anchor: '2025-03', account: ACC, catIn: ['Salário'], catOut: ['Casa', 'Lazer'], search: 'renda' } }),
      { mode: 'year', anchor: '2025-03', account: ACC, catIn: ['Salário'], catOut: ['Casa', 'Lazer'], search: 'renda' });
    // um modo que não existe, um mês 13, uma conta que não é texto, categorias repetidas, vazias ou compridas de mais
    assert.deepEqual(run('movView(v)', { v: { mode: 'semana', anchor: '2026-13', account: 5, catIn: 'Salário',
      catOut: ['Casa', 'Casa', '', 7, 'x'.repeat(61)], search: 'a'.repeat(250) } }), { ...base, catOut: ['Casa'], search: 'a'.repeat(200) });
    assert.equal(run('movView({ anchor: "26-11" }).anchor'), '2026-11');
    assert.equal(run('movView({ catOut: v }).catOut.length', { v: Array.from({ length: 300 }, (_, i) => 'c' + i) }), 200);
  } finally {
    vm.runInContext('todayISO = keepToday', ctx);
  }
});

test('a grelha do período: os 12 meses com os que têm movimentos, o escolhido e o de hoje; os anos do 1.º movimento até hoje', () => {
  vm.runInContext('var keepToday = todayISO; todayISO = () => "2026-11-22"', ctx);
  try {
    run('D.transactions = txs', { txs: [...TXS, tx(90, '2024-05-10', 'out', 10, 'Casa', 'Antigo')] });
    const g = run('periodGrid("month", "2026-10")');
    assert.equal(g.year, 2026);
    assert.deepEqual([g.prev, g.next], [true, false]);   // há movimentos em 2024; o ano de hoje é o último
    assert.deepEqual(g.items.map(m => m.label), ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']);
    assert.deepEqual(g.items.filter(m => m.has).map(m => m.value), ['2026-09', '2026-10']);
    assert.deepEqual(g.items.filter(m => m.chosen).map(m => m.value), ['2026-10']);
    assert.deepEqual(g.items.filter(m => m.current).map(m => m.value), ['2026-11']);
    // outro ano (as setas da grelha), sem passar do 1.º movimento nem do ano de hoje
    const old = run('periodGrid("month", "2026-10", 2024)');
    assert.deepEqual([old.year, old.prev, old.next], [2024, false, true]);
    assert.deepEqual(old.items.filter(m => m.has).map(m => m.value), ['2024-05']);
    assert.equal(old.items.some(m => m.chosen || m.current), false);
    assert.equal(run('periodGrid("month", "2026-10", 2019).year'), 2024);
    assert.equal(run('periodGrid("month", "2026-10", 2031).year'), 2026);
    // os anos: o mês escolhido fica (ao trocar de ano no "Ano" só muda o ano); 2025 sem movimentos aparece na mesma
    assert.deepEqual(run('periodGrid("year", "2026-10").items'), [
      { value: '2024-10', label: '2024', has: true, chosen: false, current: false },
      { value: '2025-10', label: '2025', has: false, chosen: false, current: false },
      { value: '2026-10', label: '2026', has: true, chosen: true, current: true },
    ]);
    // sem movimentos: só o ano de hoje (e o do período escolhido, se for outro)
    run('D.transactions = []');
    assert.deepEqual(run('periodGrid("year", "2023-02").items.map(y => y.label)'), ['2023', '2024', '2025', '2026']);
    assert.deepEqual(run('[periodGrid("month", "2026-11").prev, periodGrid("month", "2026-11").next]'), [false, false]);
  } finally {
    vm.runInContext('todayISO = keepToday', ctx);
    run('D.transactions = txs', { txs: TXS });
  }
});
