// ── calc.js: todos os números que a app mostra são calculados aqui, a partir dos dados em bruto ──
// O backend só guarda e devolve os registos; saldos, ganhos e dívidas são calculados no browser.
// D = { accounts, transactions, investments, inv_moves, valuations, loans, loan_balances, properties, bank_formats, budgets, goals,
//       reservations, alloc_targets, mov_filters, layouts, month_closes }
// é a cópia local de tudo o que veio de GET /data (uma lista por tipo de item).

let D = emptyData();
function emptyData() {
  return { accounts: [], transactions: [], investments: [], inv_moves: [], valuations: [], loans: [], loan_balances: [], properties: [],
    bank_formats: [],   // bank_formats: colunas escolhidas para os CSV de cada banco (ver bank.js)
    budgets: [],        // budgets: orçamentos por categoria de saídas (limite por mês ou por ano; ver budgetStatus)
    goals: [],          // goals: metas de poupança (ver goalStatus)
    reservations: [],   // reservations: dinheiro de contas e investimentos posto de lado para as metas (ver reservedTotal)
    alloc_targets: [],  // alloc_targets: percentagem alvo de cada tipo de investimento (ver allocation)
    mov_filters: [],    // mov_filters: filtros guardados dos Movimentos (ver movFilterState)
    layouts: [],        // layouts: a página inicial à medida (um só, LAYOUT_home; ver homeLayout)
    month_closes: [] }; // month_closes: o fecho de cada mês (contas conferidas e se ficou fechado; ver monthClose)
}
// Tipo de item -> nome da lista em D (o mesmo mapa que existe no backend)
const COLLECTION_OF = {
  account: 'accounts', transaction: 'transactions', investment: 'investments', inv_move: 'inv_moves',
  valuation: 'valuations', loan: 'loans', loan_balance: 'loan_balances', property: 'properties', bank_format: 'bank_formats',
  budget: 'budgets', goal: 'goals', reservation: 'reservations', alloc_target: 'alloc_targets', mov_filter: 'mov_filters',
  layout: 'layouts', month_close: 'month_closes',
};

/**
 * Aplica a resposta de uma gravação/remoção à cópia local D, sem voltar a pedir tudo à API.
 * Remove os ids apagados (e as versões antigas dos gravados) e junta os itens gravados.
 */
function applyChanges({ saved = [], deleted = [] }) {
  const del = new Set(deleted);
  const byKind = {};
  for (const it of saved) { del.add(it.id); (byKind[COLLECTION_OF[it.kind]] ||= []).push(it); }
  for (const col of Object.keys(D)) {
    D[col] = D[col].filter(x => !del.has(x.id));
    if (byKind[col]) D[col].push(...byKind[col]);
  }
}
/** Os registos de D com estes ids (de todos os tipos). Guardados antes de se apagarem, servem para o "Anular" os voltar a gravar. */
function itemsWithIds(ids) {
  const want = new Set(ids);
  return Object.values(D).flat().filter(x => want.has(x.id));
}

// Procurar itens e nomes (com texto de recurso se o item já tiver sido apagado)
function findById(col, id) { return D[col].find(x => x.id === id); }
function accountName(id) { return findById('accounts', id)?.name ?? '(conta apagada)'; }
function investmentName(id) { return findById('investments', id)?.name ?? '(apagado)'; }
function loanName(id) { return findById('loans', id)?.name ?? '(apagado)'; }
// Ordena por nome, alfabeticamente em português (acentos no sítio certo)
function sortByName(list) { return [...list].sort((a, b) => a.name.localeCompare(b.name, 'pt')); }

/** Categorias sugeridas: as predefinidas + todas as que já usaste nesse sentido (entrada/saída). */
function knownCategories(direction) {
  const set = new Set(CATEGORIES[direction] || []);
  for (const t of D.transactions) if (t.direction === direction && t.category) set.add(t.category);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt'));
}

/**
 * Sugestões para o formulário do movimento, tiradas dos movimentos que já existem nesse sentido (in / out / transfer).
 * knownDescriptions: as descrições já usadas, das mais usadas para as menos (até limit); as que só diferem nas maiúsculas ou
 * nos acentos contam como uma, com a escrita mais recente.
 */
function knownDescriptions(direction, limit = 100) {
  const seen = Object.create(null);
  for (const t of D.transactions) {
    const text = String(t.description || '').trim();
    if (t.direction !== direction || !text) continue;
    const e = seen[norm(text)] ||= { text, date: '', n: 0 };
    e.n++;
    if (t.date >= e.date) { e.date = t.date; e.text = text; }
  }
  return Object.values(seen).sort((x, y) => y.n - x.n || y.date.localeCompare(x.date) || x.text.localeCompare(y.text, 'pt'))
    .slice(0, limit).map(e => e.text);
}
/**
 * A categoria que costumas dar a uma descrição ('' se não houver): 1) a do movimento mais recente com a mesma descrição;
 * 2) senão, com 3 letras ou mais, a mais usada entre os movimentos que têm esse texto na descrição (no empate, a do mais
 * recente). «Outros» não conta (é o "ainda não arrumei"), como na importação (learnedCategories no bank.js).
 */
function suggestCategory(direction, description) {
  const q = norm(description);
  if (!q || direction === 'transfer') return '';
  let exact = null;
  const partial = Object.create(null);
  for (const t of D.transactions) {
    if (t.direction !== direction || !t.category || t.category === 'Outros') continue;
    const d = norm(t.description);
    if (d === q) { if (!exact || t.date >= exact.date) exact = t; }
    else if (q.length >= 3 && d.includes(q)) {
      const c = partial[t.category] ||= { category: t.category, n: 0, date: '' };
      c.n++;
      if (t.date > c.date) c.date = t.date;
    }
  }
  if (exact) return exact.category;
  const best = Object.values(partial).sort((x, y) => y.n - x.n || y.date.localeCompare(x.date))[0];
  return best ? best.category : '';
}

// ════════ CONTAS / MOVIMENTOS ════════

/**
 * Contas fechadas (archived): a conta de um banco que se fechou. Guarda o histórico todo (os movimentos e as transferências
 * continuam a contar nos saldos, nos gráficos e no Resumo do ano), mas deixa de aparecer ao registar movimentos novos.
 * accountOptions: as contas para escolher num formulário ({ value, label }, por nome): as abertas e, das fechadas, só as que
 * se pedirem (keepIds: a conta de um movimento antigo que se está a editar); com all, todas (com " (fechada)" no nome).
 */
function accountOptions(keepIds = [], all = false) {
  const keep = new Set(keepIds.filter(Boolean));
  return sortByName(D.accounts.filter(a => all || !a.archived || keep.has(a.id)))
    .map(a => ({ value: a.id, label: a.archived ? `${a.name} (fechada)` : a.name }));
}
/**
 * A conta principal (marcada no formulário da conta, "main"): a que vem escolhida nos movimentos novos. Só há uma (marcar uma
 * tira a marca às outras); se, por algum motivo, houver mais, vale a 1.ª por nome. Uma conta fechada nunca é a principal.
 * '' se não houver.
 */
function mainAccountId() {
  return sortByName(D.accounts.filter(a => a.main && !a.archived))[0]?.id || '';
}
/**
 * A conta que vem escolhida num movimento novo, entre as opções de accountOptions: a que está filtrada nos Movimentos, senão a
 * principal (main = mainAccountId()), senão a 1.ª da lista. Uma conta que entretanto foi apagada ou fechada não está nas opções
 * e passa à seguinte.
 */
function defaultAccount(options, filtered, main) {
  const has = id => id && options.some(o => o.value === id);
  return has(filtered) ? filtered : has(main) ? main : options[0]?.value;
}
/**
 * Ao fechar uma conta com dinheiro: a transferência que a deixa a 0 € (o saldo final, com todos os movimentos) para a conta
 * targetId, com a data date. Com saldo negativo, o dinheiro vem da targetId. null se o saldo já for 0 ou sem targetId.
 * edit = o que muda na conta na mesma gravação ({ opening_balance, name }): o saldo inicial novo entra na conta (senão a conta
 * ficava com a diferença) e o nome novo vai na descrição.
 */
function closingTransfer(accountId, targetId, date, edit = {}) {
  const acc = findById('accounts', accountId);
  if (!acc || !targetId || targetId === accountId) return null;
  const b = round2(accountBalance(accountId) + (edit.opening_balance ?? acc.opening_balance) - acc.opening_balance);
  if (!b) return null;
  return { kind: 'transaction', direction: 'transfer', date, amount: Math.abs(b), category: 'Transferência',
    account_id: b > 0 ? accountId : targetId, to_account_id: b > 0 ? targetId : accountId,
    description: `Fecho da conta ${edit.name || acc.name}`, approx: false, tags: [] };
}

/**
 * Quanto um movimento muda o saldo de uma conta (+ entra, − sai),
 * ou o total de todas as contas quando accountId é vazio.
 */
function txEffect(t, accountId) {
  if (t.direction === 'in') return !accountId || t.account_id === accountId ? t.amount : 0;
  if (t.direction === 'out') return !accountId || t.account_id === accountId ? -t.amount : 0;
  if (!accountId) return 0; // transferência entre contas próprias: o total não muda
  if (t.account_id === accountId) return -t.amount;
  if (t.to_account_id === accountId) return t.amount;
  return 0;
}

// Saldo de uma conta numa data: saldo inicial + efeito de todos os movimentos até essa data
function accountBalance(accountId, upToDate = '9999-12-31') {
  const acc = findById('accounts', accountId);
  let b = acc ? acc.opening_balance : 0;
  for (const t of D.transactions) if (t.date <= upToDate) b += txEffect(t, accountId);
  return round2(b);
}

/**
 * Conferir o saldo de uma conta com o do banco: o saldo da app no fim do dia `date` (accountBalance) e a diferença para o
 * que o banco mostra (bank). diff = app − banco: positivo, a app tem a mais (ex.: falta uma saída ou há uma entrada repetida);
 * negativo, tem a menos. last = data do último movimento da conta até esse dia (null sem nenhum), para ver se falta importar
 * alguma coisa. { app, bank, diff, ok, last }
 */
function balanceCheck(accountId, date, bank) {
  const app = accountBalance(accountId, date);
  let last = null;
  for (const t of D.transactions) {
    if (t.date <= date && (t.account_id === accountId || t.to_account_id === accountId) && (!last || t.date > last)) last = t.date;
  }
  const diff = round2(app - bank);
  return { app, bank: round2(bank), diff, ok: diff === 0, last };
}

// Soma dos saldos de todas as contas numa data
function totalAccountsBalance(upToDate = '9999-12-31') {
  let b = D.accounts.reduce((s, a) => s + a.opening_balance, 0);
  for (const t of D.transactions) if (t.date <= upToDate) b += txEffect(t, '');
  return round2(b);
}

/** Meses a mostrar no separador Movimentos. mode: month (um mês) | year (um ano) | all (desde o 1.º movimento) */
function periodBounds(mode, anchor) {
  if (mode === 'month') return { from: anchor, to: anchor };
  if (mode === 'year') { const y = anchor.slice(0, 4); return { from: `${y}-01`, to: `${y}-12` }; }
  const first = firstTxMonth() || thisMonth();
  return { from: first, to: thisMonth() > first ? thisMonth() : first };
}

// Mês do movimento mais antigo (null se ainda não houver movimentos)
function firstTxMonth() {
  let m = null;
  for (const t of D.transactions) if (!m || t.date < m) m = t.date;
  return m ? ymOf(m) : null;
}

// Movimentos entre os meses from e to, opcionalmente só de uma conta e/ou de algumas categorias.
// catIn / catOut = categorias de entrada / de saída escolhidas (listas). Sem nenhuma escolhida,
// não se filtra por categoria; com alguma, só ficam as entradas e saídas dessas categorias.
// text = o que se escreveu na pesquisa (vazio = sem pesquisa; ver matchesSearch).
function filterTx({ from, to, account = '', catIn = [], catOut = [], text = '' }) {
  const byCategory = catIn.length || catOut.length;
  const words = norm(text).split(/\s+/).filter(Boolean);
  return D.transactions.filter(t => {
    const ym = ymOf(t.date);
    if (from && ym < from) return false;
    if (to && ym > to) return false;
    if (account && t.account_id !== account && t.to_account_id !== account) return false;
    if (byCategory && !(t.direction === 'in' ? catIn : t.direction === 'out' ? catOut : []).includes(t.category)) return false;
    if (words.length && !matchesSearch(t, words)) return false;
    return true;
  });
}

/** Pesquisa nos movimentos: cada palavra tem de aparecer na descrição, na categoria, no valor ou nas etiquetas (como
 *  "#etiqueta"; sem distinguir maiúsculas nem acentos; "agua" encontra "Água", "45,9" encontra 45,90 €, "#ferias" as
 *  etiquetadas "Férias 2026"). */
function matchesSearch(t, words) {
  const tags = (t.tags || []).map(x => '#' + x).join(' ');
  const text = norm(`${t.description || ''} ${t.category || ''} ${String(t.amount).replace('.', ',')} ${tags}`);
  return words.every(w => text.includes(w));
}

// ════════ ETIQUETAS EM LOTE ════════
// Quantas etiquetas cabem num movimento e quantos caracteres cada uma, como no servidor (MAX_TAGS e MAX_TAG no backend/app.py)
const MAX_TAGS = 5, MAX_TAG = 30;

/** Uma etiqueta escrita à mão, como o servidor a guarda: sem espaços nas pontas, sem o "#" do início (que a pesquisa já põe) e
 *  com até MAX_TAG caracteres. As vírgulas não se tiram aqui: o servidor dividia-a em duas, por isso a janela recusa-as. */
function cleanTag(text) {
  return String(text ?? '').trim().replace(/^#+/, '').trim().slice(0, MAX_TAG).trim();
}

/** As etiquetas já usadas nos movimentos, a do mais recente primeiro, sem repetidas (sem ligar a maiúsculas nem acentos). */
function knownTags() {
  const seen = new Set(), out = [];
  for (const t of [...D.transactions].sort((a, b) => b.date.localeCompare(a.date))) {
    for (const x of t.tags || []) if (!seen.has(norm(x))) { seen.add(norm(x)); out.push(x); }
  }
  return out;
}

/**
 * Juntar a etiqueta tag (já limpa, com cleanTag) a vários movimentos de uma vez, entradas e saídas juntas (a barra dos movimentos
 * marcados). Devolve { items, had, full }: items = os movimentos a gravar, com a etiqueta no fim das que já tinham; had = quantos
 * já a tinham (sem ligar a maiúsculas, como o servidor compara as repetidas); full = quantos ficam sem ela por já terem MAX_TAGS.
 */
function addTagTo(txs, tag) {
  const key = tag.toLowerCase(), items = [];
  let had = 0, full = 0;
  for (const t of txs) {
    const tags = t.tags || [];
    if (tags.some(x => x.toLowerCase() === key)) had++;
    else if (tags.length >= MAX_TAGS) full++;
    else items.push({ ...t, tags: [...tags, tag] });
  }
  return { items, had, full };
}

/**
 * Reembolsos: uma entrada com refund_of (o id de um gasto com "a receber") é o dinheiro que te devolveram. Não conta como
 * entrada nem como nada no mês em que chega: abate ao gasto, na data e na categoria dele, até ao valor do gasto (flowTotals,
 * monthlyFlows, categoryTotals, budgetStatus). O saldo (txEffect e o net) é o dinheiro a sério, por isso o MB WAY conta lá
 * no dia em que chega. Se o gasto já não existir, volta a ser uma entrada normal. refundTargets() = Map id → gasto.
 */
function refundTargets() {
  const m = new Map();
  for (const t of D.transactions) if (t.direction === 'out' && t.due > 0) m.set(t.id, t);
  return m;
}
function refundOf(t, targets = refundTargets()) { return t.direction === 'in' && t.refund_of ? targets.get(t.refund_of) || null : null; }
/** Os reembolsos de uma vez, para se consultarem muitas vezes: { targets (refundTargets), got (refundsReceived) } */
function refundCtx() { return { targets: refundTargets(), got: refundsReceived() }; }
/** A parte de um gasto que já foi devolvida (os reembolsos associados, até ao valor do gasto); 0 nos outros movimentos. */
function refundedPart(t, ctx) { return t.direction === 'out' && ctx.targets.has(t.id) ? Math.min(ctx.got.get(t.id) || 0, t.amount) : 0; }
/** O que um movimento conta para os gastos por categoria: { category, amount } (um gasto, menos o que já foi devolvido) ou
 *  null (as entradas, os reembolsos e as transferências). */
function spendEntry(t, ctx) {
  return t.direction === 'out' ? { category: t.category, amount: round2(t.amount - refundedPart(t, ctx)) } : null;
}
/** Quanto já foi devolvido de cada gasto (soma dos reembolsos): Map id → €. */
function refundsReceived() {
  const m = new Map();
  for (const r of D.transactions) if (r.direction === 'in' && r.refund_of) m.set(r.refund_of, round2((m.get(r.refund_of) || 0) + r.amount));
  return m;
}

/** Dinheiro a receber: os gastos com uma parte a devolver (due) por receber, do mais antigo para o mais recente. Saem quando
 *  são marcados como recebidos (due_paid) ou quando os reembolsos associados chegam ao due. { list: [{ t, received, left }],
 *  total (o que falta) } */
function receivables() {
  const got = refundsReceived();
  const list = D.transactions.filter(t => t.direction === 'out' && t.due > 0 && !t.due_paid)
    .map(t => ({ t, received: got.get(t.id) || 0, left: round2(t.due - (got.get(t.id) || 0)) }))
    .filter(x => x.left > 0).sort((a, b) => a.t.date.localeCompare(b.t.date));
  return { list, total: round2(list.reduce((s, x) => s + x.left, 0)) };
}

/** As entradas que podem ser o reembolso de um gasto: sem ligação, de 3 dias antes do gasto até 90 dias depois. Primeiro as
 *  que falam de quem deve (mentionsPerson, com o "De quem" do gasto), depois as de valor mais perto do que falta receber e
 *  depois as mais antigas. */
function refundCandidates(id) {
  const o = findById('transactions', id);
  if (!o) return [];
  const left = o.due - (refundsReceived().get(o.id) || 0), from = addDays(o.date, -3), to = addDays(o.date, 90), targets = refundTargets();
  const person = o.due_from || '', near = t => Math.abs(t.amount - left);
  // sem ligação, ou ligadas a um gasto que já não existe (refundOf null)
  return D.transactions.filter(t => t.direction === 'in' && !refundOf(t, targets) && t.date >= from && t.date <= to)
    .sort((a, b) => (person ? mentionsPerson(b, person) - mentionsPerson(a, person) : 0) || near(a) - near(b) || a.date.localeCompare(b.date));
}

/** Se a descrição de um movimento fala de uma pessoa do "De quem": uma palavra inteira do nome, com 3 letras ou mais, sem ligar
 *  a acentos nem maiúsculas ("MB WAY de JOAO S." fala de "João Silva"). Os MB WAY costumam trazer o nome de quem mandou. */
function mentionsPerson(t, person) {
  const words = norm(person).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !['dos', 'das'].includes(w));
  const desc = ` ${norm(t.description).replace(/[^a-z0-9]+/g, ' ')} `;
  return words.some(w => desc.includes(` ${w} `));
}

/** Os nomes já usados no "De quem", do gasto mais recente para o mais antigo, sem repetir (sem ligar a acentos nem
 *  maiúsculas): as sugestões do campo no formulário do movimento. */
function knownPeople() {
  const seen = new Set(), out = [];
  for (const t of [...D.transactions].sort((a, b) => b.date.localeCompare(a.date))) {
    const k = norm(t.due_from);
    if (t.due > 0 && k && !seen.has(k)) { seen.add(k); out.push(t.due_from.trim()); }
  }
  return out;
}

/** O que falta receber, por pessoa (o "De quem", sem ligar a acentos nem maiúsculas, escrito como no gasto mais recente):
 *  [{ person, total, list }], primeiro quem deve mais; os gastos sem nome ficam no fim, com person ''. list é a do
 *  receivables() (por data), total a soma do que falta. */
function receivablesByPerson(r = receivables()) {
  const groups = new Map();
  for (const x of r.list) {
    const k = norm(x.t.due_from);
    if (!groups.has(k)) groups.set(k, { person: '', total: 0, list: [] });
    const g = groups.get(k);
    if (k) g.person = x.t.due_from.trim();
    g.list.push(x);
    g.total = round2(g.total + x.left);
  }
  return [...groups.values()].sort((a, b) => (!a.person) - (!b.person) || b.total - a.total || a.person.localeCompare(b.person, 'pt'));
}

/** "Dividir por N" (N pessoas, contigo): a parte dos outros num gasto de amount €, para o "A receber" (80 € por 4 → 60 €). */
function splitDue(amount, n) {
  return round2(amount - round2(amount / n));
}

/** Totais de entradas e saídas. As transferências só contam quando se olha para uma conta.
 *  out = gasto real; invested = saídas para investimentos; amortized = amortizações de crédito;
 *  net = variação do dinheiro (a soma de tudo o que entrou e saiu, também os reembolsos); saved = in − out (o que não foi
 *  gasto). Um gasto conta menos o que já foi devolvido (refundedPart) e os reembolsos não contam em in nem em out. */
function flowTotals(txs, account = '') {
  let inn = 0, out = 0, inv = 0, am = 0, net = 0;
  const ctx = refundCtx();
  for (const t of txs) {
    const e = txEffect(t, account);
    net += e;
    if (refundOf(t, ctx.targets)) continue;   // abate ao gasto, no mês dele (refundedPart)
    if (e > 0) inn += e;
    else if (e < 0 && isAmortizationOut(t)) am -= e;
    else if (e < 0 && isInvestmentOut(t)) inv -= e;
    else if (e < 0) out += -e - refundedPart(t, ctx);
  }
  return { in: round2(inn), out: round2(out), invested: round2(inv), amortized: round2(am),
           net: round2(net), saved: round2(inn - out) };
}

// Como flowTotals, mas mês a mês (para o gráfico de barras de entradas/saídas)
function monthlyFlows(months, filters) {
  const idx = Object.fromEntries(months.map((m, i) => [m, i]));
  const inn = months.map(() => 0), out = months.map(() => 0), inv = months.map(() => 0), am = months.map(() => 0);
  const ctx = refundCtx();
  for (const t of filterTx({ ...filters, from: months[0], to: months[months.length - 1] })) {
    const i = idx[ymOf(t.date)];
    if (i === undefined || refundOf(t, ctx.targets)) continue;   // um reembolso abate ao gasto, no mês dele
    const e = txEffect(t, filters.account);
    if (e > 0) inn[i] += e;
    else if (e < 0 && isAmortizationOut(t)) am[i] -= e;
    else if (e < 0 && isInvestmentOut(t)) inv[i] -= e;
    else if (e < 0) out[i] += -e - refundedPart(t, ctx);
  }
  return { in: inn.map(round2), out: out.map(round2), invested: inv.map(round2), amortized: am.map(round2) };
}

/** Totais por categoria, do maior para o menor. As categorias de poupança ficam de fora das despesas. Cada gasto conta menos
 *  o que já foi devolvido (spendEntry) e os reembolsos não contam nas entradas. */
function categoryTotals(txs, direction = 'out') {
  const map = Object.create(null);   // sem protótipo: uma categoria chamada "constructor" ou "toString" conta como as outras
  const ctx = refundCtx();
  for (const t of txs) {
    if (direction === 'out') {
      const s = spendEntry(t, ctx);
      if (s && !isSavingOut(t)) map[s.category] = (map[s.category] || 0) + s.amount;
    } else if (t.direction === direction && !refundOf(t, ctx.targets)) map[t.category] = (map[t.category] || 0) + t.amount;
  }
  return Object.entries(map).map(([k, v]) => [k, round2(v)]).sort((a, b) => b[1] - a[1]);
}

/** Saldo no fim de cada mês de uma conta (ou de todas), desde o primeiro movimento até hoje. */
function balanceSeries(accountId = '') {
  const first = firstTxMonth();
  if (!first) return { months: [], values: [] };
  const months = monthRange(first, thisMonth() > first ? thisMonth() : first);
  const perMonth = {};
  for (const t of D.transactions) {
    const m = ymOf(t.date);
    perMonth[m] = (perMonth[m] || 0) + txEffect(t, accountId);
  }
  let b = accountId ? (findById('accounts', accountId)?.opening_balance || 0)
                    : D.accounts.reduce((s, a) => s + a.opening_balance, 0);
  const values = months.map(m => (b += perMonth[m] || 0, round2(b)));
  return { months, values };
}

// ════════ FILTROS GUARDADOS DOS MOVIMENTOS ════════
// Um filtro guardado (mov_filter) é um nome para a conta, as categorias de entradas e de saídas e a pesquisa dos Movimentos
// (vazias = todas). O período não: o filtro aplica-se ao mês ou ao ano que estiver escolhido.

/** Os campos a gravar de um filtro, a partir dos filtros de agora ({ account, catIn, catOut, search }). */
function movFilterFields({ account = '', catIn = [], catOut = [], search = '' }) {
  return { account_id: account || undefined, cat_in: [...catIn], cat_out: [...catOut], search: String(search).trim() };
}
/** Os filtros a pôr ao aplicar um filtro guardado ({ account, catIn, catOut, search }); uma conta que já não existe fica
 *  "Todas as contas". */
function movFilterState(f) {
  return { account: f.account_id && findById('accounts', f.account_id) ? f.account_id : '', catIn: [...(f.cat_in || [])],
           catOut: [...(f.cat_out || [])], search: f.search || '' };
}
/** Se os filtros de agora não filtram nada (todas as contas e categorias, sem pesquisa): aí não há nada para guardar. */
function movFilterEmpty({ account = '', catIn = [], catOut = [], search = '' }) {
  return !account && !catIn.length && !catOut.length && !String(search).trim();
}
/** O filtro guardado igual aos filtros de agora (as categorias por qualquer ordem, a pesquisa sem espaços nas pontas), ou
 *  null: o que a app mostra como escolhido. Com dois iguais, o primeiro por nome. */
function currentMovFilter(state) {
  const key = x => JSON.stringify([x.account || '', [...x.catIn].sort(), [...x.catOut].sort(), String(x.search || '').trim()]);
  if (movFilterEmpty(state)) return null;
  const k = key(state);
  return sortByName(D.mov_filters).find(f => key(movFilterState(f)) === k) || null;
}
/** O filtro guardado com este nome (sem ligar a maiúsculas nem acentos), para gravar por cima em vez de criar outro. */
function movFilterNamed(name) {
  return D.mov_filters.find(f => norm(f.name) === norm(name)) || null;
}
/** O filtro guardado de uma etiqueta (depois de a juntar a vários movimentos): a pesquisa "#etiqueta", sem conta nem categorias,
 *  com o nome "#etiqueta" (o "#" não deixa que tome o lugar de um filtro com o nome de uma categoria). Com o mesmo nome de um
 *  que já existe, fica no lugar dele, como no "Guardar o filtro atual…"; se já houver um filtro igual (com qualquer nome),
 *  devolve null: não é preciso outro. */
function tagFilter(tag) {
  const state = { account: '', catIn: [], catOut: [], search: '#' + tag };
  if (currentMovFilter(state)) return null;
  const name = '#' + tag;
  return { kind: 'mov_filter', id: movFilterNamed(name)?.id, name, ...movFilterFields(state) };
}

// ════════ O QUE ESTÁ ESCOLHIDO NOS MOVIMENTOS (até fechar o separador) ════════
const MOV_MODES = ['month', 'year', 'all'];

/**
 * O período, a conta, as categorias e a pesquisa dos Movimentos guardados no separador do browser (sessionStorage, ver o app.js),
 * já conferidos: vêm de um texto que se pode estragar ou mudar à mão, por isso o que não tiver o formato certo fica como ao
 * entrar (Mês, o atual, sem filtros). Uma conta ou uma categoria que já não existam saem no renderMovements, como antes.
 * { mode, anchor, account, catIn, catOut, search }
 */
function movView(saved) {
  const v = saved && typeof saved === 'object' ? saved : {};
  const cats = x => (Array.isArray(x) ? [...new Set(x.filter(c => typeof c === 'string' && c && c.length <= 60))].slice(0, 200) : []);
  return {
    mode: MOV_MODES.includes(v.mode) ? v.mode : 'month',
    anchor: typeof v.anchor === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v.anchor) ? v.anchor : thisMonth(),
    account: typeof v.account === 'string' && v.account.length <= 100 ? v.account : '',
    catIn: cats(v.catIn), catOut: cats(v.catOut),
    search: typeof v.search === 'string' ? v.search.slice(0, 200) : '',
  };
}

/**
 * A grelha que abre ao carregar no período dos Movimentos, para saltar para um mês ou um ano sem andar com o ‹ ›.
 * mode 'month': os 12 meses de um ano (year; por omissão o do mês escolhido), com o ano anterior e o seguinte (prev, next)
 * enquanto houver movimentos (ou o ano de hoje) para esse lado. mode 'year': os anos, do 1.º movimento até ao último (ou até
 * hoje). Cada um: value (o mês a pôr no período, AAAA-MM; nos anos fica o mês do escolhido), label, has (tem movimentos: os
 * outros aparecem mais claros, mas escolhem-se na mesma), chosen (o escolhido) e current (o de hoje). months: os meses com
 * movimentos (por omissão, os dos Movimentos; nos Investimentos, investmentMonths).
 */
function periodGrid(mode, anchor, year = Number(anchor.slice(0, 4)), months = new Set(D.transactions.map(t => ymOf(t.date)))) {
  const years = [...months].map(m => Number(m.slice(0, 4)));
  const now = thisMonth(), nowYear = Number(now.slice(0, 4)), anchorYear = Number(anchor.slice(0, 4));
  const min = Math.min(nowYear, anchorYear, ...years), max = Math.max(nowYear, anchorYear, ...years);
  if (mode === 'year') {
    const items = [];
    for (let y = min; y <= max; y++) {
      items.push({ value: `${y}-${anchor.slice(5)}`, label: String(y), has: years.includes(y), chosen: y === anchorYear, current: y === nowYear });
    }
    return { items };
  }
  const y = Math.min(max, Math.max(min, year));
  const items = MONTHS_SHORT.map((label, i) => {
    const value = `${y}-${String(i + 1).padStart(2, '0')}`;
    return { value, label, has: months.has(value), chosen: value === anchor, current: value === now };
  });
  return { year: y, prev: y > min, next: y < max, items };
}

// ════════ COMPARAÇÃO NOS CARTÕES DOS MOVIMENTOS ════════

// Totais de vários meses, já com a taxa de poupança (saved / in), como nos cartões
function totalsWithRate(txs, account) {
  const t = flowTotals(txs, account);
  return { ...t, rate: t.in > 0 ? t.saved / t.in : NaN };
}

/** Os meses da média com que se compara um mês: os 12 anteriores, só desde o primeiro movimento. { from, to, months } ou null
 *  se não houver nenhum. É a mesma nos cartões (movComparison) e em "Porque é que este mês foi diferente?" (monthReasons). */
function averageWindow(month) {
  const first = firstTxMonth(), to = addMonths(month, -1);
  if (!first || first > to) return null;
  const from = [addMonths(month, -12), first].sort().pop();
  return { from, to, months: monthRange(from, to).length };
}

/**
 * Com que se comparam os cartões dos Movimentos (com os mesmos filtros de conta, categorias e pesquisa):
 *   mês    -> avg: a média por mês dos 12 meses anteriores (só desde o primeiro movimento) e
 *             lastYear: o mesmo mês do ano anterior (se já havia movimentos nesse mês)
 *   ano    -> lastYear: o mesmo período do ano anterior (no ano atual, de janeiro até ao mesmo mês)
 *   sempre -> nada
 * No mês atual (ou no último mês do ano atual), os meses com que se compara só contam até ao mesmo dia do mês,
 * para não comparar meio mês com meses inteiros. Cada comparação é { short, of, title, totals } (short = texto curto
 * para o cartão, "face à média"; of = o mesmo para "16× a média", ver changeLabel; title = a explicação completa; na média,
 * os totais são por mês) ou null.
 */
function movComparison(mode, anchor, filters) {
  const first = firstTxMonth(), now = thisMonth(), out = { avg: null, lastYear: null };
  if (!first || mode === 'all') return out;
  const day = Number(todayISO().slice(8, 10));
  const current = mode === 'month' ? anchor === now : anchor.slice(0, 4) === now.slice(0, 4);
  const sum = (from, to, keep) => totalsWithRate(filterTx({ ...filters, from, to }).filter(keep), filters.account);
  const upToDay = t => !current || Number(t.date.slice(8, 10)) <= day;
  if (mode === 'month') {
    const upTo = current ? ` (até ao dia ${day})` : '';
    const w = averageWindow(anchor);
    if (w) {
      const { months } = w, t = sum(w.from, w.to, upToDay);
      out.avg = { short: 'à média', of: 'a média', title: `${months === 1 ? 'O mês anterior' : `Média dos ${months} meses anteriores`}${upTo}`,
        totals: { ...t, in: t.in / months, out: t.out / months, net: t.net / months } };
    }
    const ly = addMonths(anchor, -12);
    if (ly >= first) out.lastYear = { short: `a ${monthShort(ly)}`, of: `o de ${monthShort(ly)}`, title: `${monthLabel(ly)}${upTo}`, totals: sum(ly, ly, upToDay) };
  } else {
    const y = Number(anchor.slice(0, 4)) - 1, end = current ? Number(now.slice(5)) : 12;
    const from = `${y}-01`, to = `${y}-${String(end).padStart(2, '0')}`;
    if (from >= first) {
      const period = end === 12 ? y : `jan–${MONTHS_SHORT[end - 1]} ${y}`;
      out.lastYear = {
        short: `a ${period}`, of: `o de ${period}`,
        title: end === 12 ? String(y) : `De janeiro a ${MONTHS_PT[end - 1]} de ${y} (${MONTHS_PT[end - 1]} só até ao dia ${day})`,
        totals: sum(from, to, t => ymOf(t.date) < to || upToDay(t)),
      };
    }
  }
  return out;
}

/**
 * O texto da variação num cartão dos Movimentos, face a uma comparação c de movComparison. x = (atual − base) / base. Até
 * +200%, a percentagem ("+35%" e "face à média"); acima disso, quantas vezes é ("16×" e "a média", "3,4×" e "o de out 25"),
 * que se lê melhor do que "+1566%". { value, rest }
 */
function changeLabel(x, c) {
  if (!(x > 2)) return { value: pct(x, 0), rest: `face ${c.short}` };
  const r = 1 + x;
  return { value: `${r < 10 ? String(Math.round(r * 10) / 10).replace('.', ',') : Math.round(r)}×`, rest: c.of };
}

// ════════ PORQUE É QUE O MÊS FOI DIFERENTE ════════

// As entradas e os gastos por categoria, com as mesmas regras do flowTotals (a soma dá o in e o out dele). Numa só conta, as
// transferências de e para as outras contas também contam lá: ficam juntas na chave null, que não é uma categoria.
function flowsByCategory(txs, account = '') {
  const out = { in: new Map(), out: new Map() }, ctx = refundCtx();
  for (const t of txs) {
    const e = txEffect(t, account);
    if (!e || refundOf(t, ctx.targets) || (e < 0 && isSavingOut(t))) continue;
    const map = e > 0 ? out.in : out.out, key = t.direction === 'transfer' ? null : t.category;
    map.set(key, (map.get(key) || 0) + (e > 0 ? e : -e - refundedPart(t, ctx)));
  }
  return out;
}

const REASON_MIN = 50, REASON_SHARE = 0.1, REASON_ROWS = 5;

/**
 * "Porque é que este mês foi diferente?" (Movimentos, num mês): as categorias que explicam a diferença entre o mês e a média
 * por mês dos 12 anteriores (averageWindow, a dos cartões), com os mesmos filtros. No mês atual, os dois lados só contam até
 * hoje: o mês sem o já registado para os próximos dias (later = há disso) e os outros até ao mesmo dia. Com menos de 3 meses
 * antes não se sabe o que é normal, e um mês que ainda não chegou não tem nada para explicar: null.
 * { month, months (os da média), day (o dia até onde se conta; null num mês que já acabou), later, out, in }. out (gastos) e in
 * (entradas) são null se a diferença for pequena (menos de 50 € ou de 10% da média) ou se só houver uma categoria (não há nada
 * para explicar); senão { total, avg, diff, rows, rest }: rows = as 5 categorias com a maior diferença, para cima ou para
 * baixo ({ category, amount, avg, diff }; category null = transferências entre contas), e rest = as outras juntas
 * ({ count, diff }; null se não sobrar nenhuma). As diferenças somam o diff. Sem out nem in, null.
 */
function monthReasons(month, filters = {}) {
  const w = averageWindow(month), today = todayISO();
  if (!w || w.months < 3 || month > ymOf(today)) return null;
  const day = month === ymOf(today) ? Number(today.slice(8, 10)) : null, upTo = t => day === null || Number(t.date.slice(8, 10)) <= day;
  const inMonth = filterTx({ ...filters, from: month, to: month }), current = inMonth.filter(upTo);
  const cur = flowsByCategory(current, filters.account), old = flowsByCategory(filterTx({ ...filters, from: w.from, to: w.to }).filter(upTo), filters.account);
  const side = dir => {
    const all = [...new Set([...cur[dir].keys(), ...old[dir].keys()])].map(category => {
      const amount = round2(cur[dir].get(category) || 0), avg = round2((old[dir].get(category) || 0) / w.months);
      return { category, amount, avg, diff: round2(amount - avg) };
    });
    const sum = (key, list = all) => round2(list.reduce((s, x) => s + x[key], 0));
    const total = sum('amount'), avg = sum('avg'), diff = sum('diff');
    if (all.length < 2 || Math.abs(diff) < REASON_MIN || Math.abs(diff) < avg * REASON_SHARE) return null;
    // as que ficaram a menos de 1 € da média não explicam nada: vão para as outras. Uma só a sobrar mostra-se pelo nome
    const ranked = all.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || String(a.category).localeCompare(String(b.category), 'pt'));
    const big = ranked.filter(x => Math.abs(x.diff) >= 1);
    const rows = big.slice(0, big.length === REASON_ROWS + 1 ? REASON_ROWS + 1 : REASON_ROWS), others = ranked.slice(rows.length);
    return { total, avg, diff, rows, rest: others.length ? { count: others.length, diff: sum('diff', others) } : null };
  };
  const out = side('out'), inn = side('in');
  return out || inn ? { month, months: w.months, day, later: current.length < inMonth.length, out, in: inn } : null;
}

// ════════ ORÇAMENTOS ════════

/**
 * Como estão os orçamentos num período (meses from a to): para cada categoria com orçamento, quanto se gastou
 * (saídas dessa categoria, em todas as contas) e o limite. Um orçamento é por mês ou por ano (period 'year'; sem
 * period, é por mês, como os mais antigos):
 *   - por mês: o gasto do período e o limite = orçamento × número de meses do período (num ano, sempre × 12, mesmo
 *     no ano atual);
 *   - por ano (gastos que vêm de uma vez, como férias ou seguros): num período dentro de um só ano (um mês ou o ano),
 *     o gasto desde janeiro até ao fim do período e o limite do ano; num período de vários anos ("Sempre"), o gasto do
 *     período e o limite × número de anos (cada um conta inteiro, também o atual).
 * from = o primeiro mês que conta no gasto; times = por quantos meses (ou anos) se multiplicou o orçamento.
 * state: 'ok', 'near' (80% ou mais) ou 'over' (passou). Se houver dois orçamentos da mesma categoria, conta o mais
 * recente. Ordem: os mais gastos (em %) primeiro.
 */
function budgetStatus(from, to) {
  const range = monthRange(from, to), months = Math.max(1, range.length);
  const years = Math.max(1, new Set(range.map(m => m.slice(0, 4))).size);
  const yearFrom = years === 1 ? `${to.slice(0, 4)}-01` : from;
  // dicionários sem protótipo: uma categoria chamada "constructor" ou "toString" conta como as outras
  const latest = Object.create(null);
  for (const b of D.budgets) if (!latest[b.category] || (b.updated_at || '') > (latest[b.category].updated_at || '')) latest[b.category] = b;
  const spentIn = (a, z) => {
    const by = Object.create(null);
    const ctx = refundCtx();
    for (const t of filterTx({ from: a, to: z })) {
      const s = spendEntry(t, ctx);   // os gastos, menos o que já foi devolvido
      if (s) by[s.category] = (by[s.category] || 0) + s.amount;
    }
    return by;
  };
  const spentBy = spentIn(from, to);
  const spentYear = yearFrom === from || !Object.values(latest).some(b => b.period === 'year') ? spentBy : spentIn(yearFrom, to);
  return Object.values(latest).map(b => {
    const yearly = b.period === 'year', times = yearly ? years : months;
    const limit = round2(b.amount * times), spent = round2((yearly ? spentYear : spentBy)[b.category] || 0);
    const ratio = spent / limit;
    return { id: b.id, category: b.category, amount: b.amount, period: yearly ? 'year' : 'month', months, times,
      from: yearly ? yearFrom : from, limit, spent, ratio, left: round2(limit - spent), state: ratio > 1 ? 'over' : ratio >= 0.8 ? 'near' : 'ok' };
  }).sort((a, b) => b.ratio - a.ratio || a.category.localeCompare(b.category, 'pt'));
}

// ════════ DESPESAS FIXAS ════════

// Chave para juntar os movimentos da mesma despesa: a descrição sem acentos, números nem pontuação
// (nos extratos mudam de mês para mês: datas, referências) — "COMPRA 0000 NETFLIX.COM 05/09" -> "compra netflix com"
function recurringKey(description) {
  return norm(description).replace(/[^a-z]+/g, ' ').trim();
}

/**
 * Despesas que se repetem todos os meses (renda, luz, telemóvel, ginásio, subscrições…), encontradas nas saídas
 * dos últimos 12 meses e do mês atual, em todas as contas. Juntam-se pela descrição (recurringKey) e ficam as que:
 *   - aparecem em pelo menos 3 meses diferentes, quase sempre uma vez por mês (no máximo 1,5 vezes por mês, em média;
 *     o supermercado ou a gasolina, várias vezes por mês, ficam de fora);
 *   - aparecem em pelo menos 60% dos meses entre a primeira e a última vez (regulares, não de vez em quando);
 *   - ainda estão ativas: a última foi no mês atual ou no anterior.
 * Os investimentos e as amortizações (dinheiro posto de lado) e as transferências entre contas não contam.
 * Devolve [{ key, description, category, account_id, amount, min, max, variable, months, last, amounts }], do maior valor
 * para o menor: amount = valor habitual (a mediana); variable = o valor muda mais de 10% (ex.: luz, água);
 * description, category e account_id são os do movimento mais recente; months = em quantos meses apareceu;
 * amounts = os valores por ordem de data (ver priceRises).
 */
function recurringExpenses() {
  const now = thisMonth(), from = addMonths(now, -12), entries = [];
  for (const t of D.transactions) {
    const ym = ymOf(t.date);
    if (t.direction !== 'out' || isSavingOut(t) || ym < from || ym > now) continue;
    const key = recurringKey(t.description);
    if (key.length >= 3) entries.push({ t, key, value: t.amount });
  }
  return recurringGroups(entries);
}

// Junta os movimentos que se repetem todos os meses, com as regras do recurringExpenses. entries = [{ t, key, value }]: o
// movimento, a chave do grupo e o valor que conta (positivo). Devolve um elemento por grupo, como o recurringExpenses.
function recurringGroups(entries) {
  const recent = addMonths(thisMonth(), -1);
  const groups = Object.create(null);   // sem protótipo: uma descrição como "constructor" é uma chave como as outras
  for (const e of entries) (groups[e.key] ||= []).push(e);
  const out = [];
  for (const [key, list] of Object.entries(groups)) {
    const months = [...new Set(list.map(e => ymOf(e.t.date)))].sort();
    const first = months[0], last = months[months.length - 1];
    if (months.length < 3 || list.length > months.length * 1.5 || last < recent) continue;
    if (months.length < 0.6 * (monthsDiff(first, last) + 1)) continue;
    const amounts = list.map(e => e.value).sort((a, b) => a - b);
    const mid = amounts.length >> 1;
    const amount = round2(amounts.length % 2 ? amounts[mid] : (amounts[mid - 1] + amounts[mid]) / 2);
    const min = amounts[0], max = amounts[amounts.length - 1];
    const latest = list.reduce((a, b) => (b.t.date > a.t.date ? b : a)).t;
    out.push({ key, description: latest.description, category: latest.category, account_id: latest.account_id, amount, min, max,
      variable: max - min > amount * 0.1, months: months.length, last: latest.date,
      amounts: [...list].sort((a, b) => a.t.date.localeCompare(b.t.date)).map(e => e.value) });
  }
  return out.sort((a, b) => b.amount - a.amount || a.description.localeCompare(b.description, 'pt'));
}

/**
 * Despesas fixas que subiram de preço (ex.: uma subscrição que passou de 11,99 € para 13,99 €): o último valor é mais de 2%
 * acima de todos os anteriores, que eram sempre os mesmos (±1%; pelo menos 2). Quando o valor novo se repete, os anteriores
 * deixam de ser todos iguais e o aviso desaparece sozinho. [{ key, description, from, to, date }]
 */
function priceRises(list = recurringExpenses()) {
  return list.flatMap(x => {
    const before = x.amounts.slice(0, -1), to = x.amounts[x.amounts.length - 1];
    if (before.length < 2) return [];
    const lo = Math.min(...before), from = Math.max(...before);
    if (from - lo > from * 0.01 || to <= from * 1.02) return [];
    return [{ key: x.key, description: x.description, from, to, date: x.last }];
  });
}

// ════════ UMA CATEGORIA A FUNDO ════════
/**
 * A janela de uma categoria: os 12 meses até to (AAAA-MM; por omissão, o atual), em todas as contas. direction 'out' (gastos)
 * ou 'in' (entradas). Cada gasto conta menos o que já foi devolvido e os reembolsos não contam nas entradas, como no
 * categoryTotals; um gasto todo devolvido fica de fora. Como nos orçamentos, os meses contam inteiros, também o já registado
 * para os próximos dias.
 *   months   os 12 meses: { month, amount, partial (o atual, que ainda vai a meio, ou um que ainda não chegou) }
 *   total, count   a soma e o número de movimentos dos 12 meses
 *   avg      a média por mês, só com os avgMonths meses completos (os que já acabaram) desde o primeiro movimento da app, a
 *            contar os que não tiveram nada (null sem nenhum mês completo)
 *   top      o mês com mais, { month, amount } (null sem nada)
 *   places   onde se gasta mais (ou de onde vem): os movimentos juntos pela descrição (recurringKey: sem números, datas nem
 *            pontuação), do maior total para o menor, até maxPlaces: { description (a do mais recente), amount, count, share };
 *            morePlaces = quantos ficaram de fora
 *   biggest  os maiores movimentos, até maxMoves: { t, amount }
 *   budget   o orçamento da categoria, { amount, period } (null sem orçamento; só nos gastos)
 */
function categoryDetail(category, direction = 'out', to = thisMonth(), maxPlaces = 6, maxMoves = 5) {
  const now = thisMonth(), from = addMonths(to, -11), first = firstTxMonth(), ctx = refundCtx();
  const list = [];
  for (const t of filterTx({ from, to })) {
    if (t.category !== category || t.direction !== direction || refundOf(t, ctx.targets)) continue;
    const amount = direction === 'out' ? spendEntry(t, ctx).amount : t.amount;
    if (amount > 0) list.push({ t, amount });
  }
  const sum = xs => round2(xs.reduce((s, x) => s + x.amount, 0));
  const total = sum(list);
  const months = monthRange(from, to).map(m => ({ month: m, amount: sum(list.filter(x => ymOf(x.t.date) === m)), partial: m >= now }));
  const full = months.filter(m => !m.partial && first && m.month >= first);

  const groups = new Map();
  for (const x of [...list].sort((a, b) => a.t.date.localeCompare(b.t.date))) {
    const key = recurringKey(x.t.description) || norm(x.t.description);
    if (!groups.has(key)) groups.set(key, { description: '', amount: 0, count: 0 });
    const g = groups.get(key);
    g.description = (x.t.description || '').trim();   // por ordem de data: fica a do mais recente
    g.amount = round2(g.amount + x.amount);
    g.count++;
  }
  const places = [...groups.values()].sort((a, b) => b.amount - a.amount || b.count - a.count || a.description.localeCompare(b.description, 'pt'))
    .map(g => ({ ...g, share: g.amount / total }));
  const b = direction === 'out' ? budgetStatus(to, to).find(x => x.category === category) : null;
  return {
    category, direction, from, to, months, total, count: list.length,
    avg: full.length ? round2(sum(full) / full.length) : null, avgMonths: full.length,
    top: total > 0 ? months.reduce((a, m) => (m.amount > a.amount ? m : a)) : null,
    places: places.slice(0, maxPlaces), morePlaces: Math.max(0, places.length - maxPlaces),
    biggest: [...list].sort((x, y) => y.amount - x.amount || y.t.date.localeCompare(x.t.date)).slice(0, maxMoves),
    budget: b ? { amount: b.amount, period: b.period } : null,
  };
}

// ════════ SALDO PREVISTO E FUNDO DE EMERGÊNCIA ════════

/**
 * Entradas e saídas que se repetem todos os meses numa conta (ou em todas, sem account; aí as transferências entre contas
 * próprias não contam), com as regras das despesas fixas, mas a contar tudo o que mexe no saldo: também os aportes, as
 * amortizações e as transferências. Cada uma com sign (+1 entra, −1 sai) e pending = ainda não apareceu este mês e o dia do
 * mês em que apareceu da última vez ainda não chegou (ex.: a internet a 28, vista a 19). As saídas atrasadas (o dia já passou)
 * também contam, por prudência; as entradas atrasadas não (um ordenado pago uns dias antes, no fim do mês anterior, não conta
 * a dobrar).
 */
function recurringFlows(account = '') {
  const now = thisMonth(), from = addMonths(now, -12), today = todayISO(), entries = [], targets = refundTargets();
  for (const t of D.transactions) {
    const ym = ymOf(t.date);
    if (ym < from || ym > now || refundOf(t, targets)) continue;   // um reembolso não é uma entrada habitual
    const e = txEffect(t, account), key = recurringKey(t.description);
    if (e && key.length >= 3) entries.push({ t, key: (e > 0 ? '+' : '−') + key, value: Math.abs(e) });
  }
  const day = Number(today.slice(8, 10));
  return recurringGroups(entries).map(x => {
    const sign = x.key[0] === '+' ? 1 : -1;
    return { ...x, sign, pending: ymOf(x.last) !== now && (Number(x.last.slice(8, 10)) > day || sign < 0) };
  });
}

/**
 * Saldo previsto no fim do mês atual, numa conta ou em todas: o saldo de hoje
 *   + os movimentos já registados com data entre amanhã e o fim do mês (scheduled)
 *   + as entradas habituais que ainda não chegaram este mês (incoming) − as saídas habituais que ainda não saíram (outgoing),
 *     cada uma com o último valor (amount; se o preço mudou, já conta o novo)
 *   − os gastos do dia a dia que ainda faltam (daily): o que costuma sair por mês em saídas que não se repetem (média dos
 *     3 meses completos antes deste, só desde o primeiro movimento) menos o que já saiu este mês; nunca negativo.
 * É uma estimativa. { balance, scheduled, incoming, outgoing, daily, total, end } (incoming e outgoing são do recurringFlows)
 */
function monthForecast(account = '') {
  const today = todayISO(), now = thisMonth(), end = lastDayOf(now);
  const balance = account ? accountBalance(account, today) : totalAccountsBalance(today);
  let scheduled = 0;
  for (const t of D.transactions) if (t.date > today && t.date <= end) scheduled += txEffect(t, account);
  const flows = recurringFlows(account);
  const pending = flows.filter(x => x.pending).map(x => ({ ...x, amount: x.amounts[x.amounts.length - 1] }));
  const incoming = pending.filter(x => x.sign > 0), outgoing = pending.filter(x => x.sign < 0);
  // gastos do dia a dia: saídas que não pertencem a nenhum grupo habitual
  const habitual = new Set(flows.map(x => x.key));
  const dailyOut = t => { const e = txEffect(t, account); return e < 0 && !habitual.has('−' + recurringKey(t.description)) ? -e : 0; };
  const first = firstTxMonth(), from = first && [addMonths(now, -3), first].sort().pop(), to = addMonths(now, -1);
  const n = from && from <= to ? monthRange(from, to).length : 0;
  let before = 0, sofar = 0;
  for (const t of D.transactions) {
    const ym = ymOf(t.date);
    if (n && ym >= from && ym <= to) before += dailyOut(t);
    else if (ym === now && t.date <= today) sofar += dailyOut(t);
  }
  const daily = n ? round2(Math.max(0, before / n - sofar)) : 0;
  const sum = list => list.reduce((s2, x) => s2 + x.amount, 0);
  return { balance, scheduled: round2(scheduled), incoming, outgoing, daily, end,
    total: round2(balance + scheduled + sum(incoming) - sum(outgoing) - daily) };
}

/**
 * Calendário do mês atual, numa conta ou em todas: em cada dia, as entradas e saídas habituais (recurringFlows) no dia do mês
 * em que apareceram da última vez (num mês mais curto, no último dia) e os movimentos já registados para os próximos dias.
 * Cada item é { description, amount, sign, state }, com state:
 *   done       habitual que já aconteceu este mês (no dia em que aconteceu)
 *   due        habitual por vir
 *   late       saída habitual cujo dia já passou e ainda não saiu: fica hoje, porque pode sair a qualquer momento
 *   missed     entrada habitual cujo dia já passou e ainda não veio (como na previsão, não conta)
 *   scheduled  movimento já registado com data entre amanhã e o fim do mês
 * balance = saldo previsto no fim de cada dia, de hoje até ao fim do mês (null antes de hoje): o de hoje + o que está registado
 * e as habituais por vir até esse dia − os gastos do dia a dia que faltam (monthForecast.daily), repartidos por igual pelos
 * dias que faltam (hoje incluído). No último dia dá o mesmo que monthForecast().total.
 * { month, today, days: [{ date, day, weekday (0 = segunda … 6 = domingo), items, balance }], low: o dia com o saldo previsto
 * mais baixo, total }
 */
function monthCalendar(account = '') {
  const now = thisMonth(), today = todayISO(), f = monthForecast(account);
  const nDays = Number(lastDayOf(now).slice(8, 10)), todayDay = Number(today.slice(8, 10));
  const dateOf = d => `${now}-${String(d).padStart(2, '0')}`;
  const byDate = Object.create(null);
  const add = (date, item) => (byDate[date] ||= []).push(item);
  for (const x of recurringFlows(account)) {
    const amount = x.amounts[x.amounts.length - 1], base = { description: x.description, amount, sign: x.sign };
    // já apareceu este mês: no dia em que aconteceu (se foi registada para um dia que ainda não chegou, entra como 'scheduled', abaixo)
    if (ymOf(x.last) === now) { if (x.last <= today) add(x.last, { ...base, state: 'done' }); continue; }
    const date = dateOf(Math.min(Number(x.last.slice(8, 10)), nDays));
    if (!x.pending) add(date, { ...base, state: 'missed' });
    else if (date >= today) add(date, { ...base, state: 'due' });
    else add(today, { ...base, state: 'late' });   // só as saídas: uma entrada cujo dia passou já não conta (pending)
  }
  for (const t of D.transactions) {
    const e = t.date > today && ymOf(t.date) === now ? txEffect(t, account) : 0;
    if (e) add(t.date, { description: t.description || t.category, amount: Math.abs(e), sign: Math.sign(e), state: 'scheduled' });
  }
  const left = nDays - todayDay + 1;
  let moved = 0, low = null;
  const days = [];
  for (let d = 1; d <= nDays; d++) {
    const date = dateOf(d), items = byDate[date] || [];
    let balance = null;
    if (d >= todayDay) {
      for (const it of items) if (it.state === 'due' || it.state === 'late' || it.state === 'scheduled') moved += it.sign * it.amount;
      balance = round2(f.balance + moved - f.daily * (d - todayDay + 1) / left);
      if (!low || balance < low.balance) low = { date, balance };
    }
    days.push({ date, day: d, weekday: weekdayOf(date), items, balance });
  }
  return { month: now, today, days, low, total: f.total };
}

/**
 * Para quantos meses de gastos dá o dinheiro nas contas (o "fundo de emergência"): o saldo de hoje em todas as contas a
 * dividir pela média dos gastos por mês (flowTotals: sem investimentos nem amortizações) dos 12 meses completos antes do atual,
 * só desde o primeiro movimento. null sem um mês completo ou sem gastos. { months, avg, cash, n }
 */
function emergencyMonths() {
  const first = firstTxMonth(), now = thisMonth(), to = addMonths(now, -1);
  if (!first || first > to) return null;
  const from = [addMonths(now, -12), first].sort().pop(), n = monthRange(from, to).length;
  const avg = round2(flowTotals(filterTx({ from, to })).out / n);
  if (!(avg > 0)) return null;
  const cash = totalAccountsBalance(todayISO());
  return { months: Math.max(0, cash) / avg, avg, cash, n };
}

// ════════ INVESTIMENTOS ════════

// Um investimento só (se filterId) ou todos
function investmentIds(filterId) {
  return filterId ? [filterId] : D.investments.map(i => i.id);
}

/**
 * Os investimentos para escolher num aporte ou resgate: só os abertos, mais os de keepIds (o do aporte que se edita), com
 * " (fechado)" no nome dos fechados ("archived": já se vendeu tudo); com all, todos (no filtro dos Investimentos). Como o
 * accountOptions das contas.
 */
function investmentOptions(keepIds = [], all = false) {
  const keep = new Set(keepIds.filter(Boolean));
  return sortByName(D.investments.filter(i => all || !i.archived || keep.has(i.id)))
    .map(i => ({ value: i.id, label: i.archived ? `${i.name} (fechado)` : i.name }));
}

// Se o investimento tem aportes, resgates ou valores registados: com algum, não se apaga (fecha-se; o servidor recusa também)
function investmentHasHistory(id) {
  return D.inv_moves.some(x => x.investment_id === id) || D.valuations.some(v => v.investment_id === id);
}

// As linhas do "Atualizar mês" de um mês: os investimentos abertos e os fechados com um aporte, um resgate ou um valor nesse mês
// (para o poder corrigir sem o reabrir), por nome
function monthGridInvestments(month) {
  return sortByName(D.investments.filter(i => !i.archived || D.valuations.some(v => v.investment_id === i.id && v.month === month)
    || D.inv_moves.some(x => x.investment_id === i.id && ymOf(x.date) === month)));
}

// Primeiro mês com aportes ou valores registados nestes investimentos
function firstInvestmentMonth(ids) {
  let m = null;
  for (const x of D.inv_moves) if (ids.includes(x.investment_id) && (!m || ymOf(x.date) < m)) m = ymOf(x.date);
  for (const v of D.valuations) if (ids.includes(v.investment_id) && (!m || v.month < m)) m = v.month;
  return m;
}

/**
 * Séries mensais de "investido" e "valor" (fim de cada mês).
 * Valor = último valor de fim de mês registado + dinheiro posto/retirado desde então
 * (antes de haver algum valor registado, valor = dinheiro investido).
  * Assim não é preciso registar o valor todos os meses: os meses em falta são estimados.
 */
function investmentSeries(filterId = '') {
  const ids = investmentIds(filterId);
  const first = firstInvestmentMonth(ids);
  if (!first) return { months: [], invested: [], value: [] };
  const months = monthRange(first, thisMonth() > first ? thisMonth() : first);
  const invested = months.map(() => 0), value = months.map(() => 0);

  for (const id of ids) {
    const netByMonth = {};
    for (const x of D.inv_moves) if (x.investment_id === id) {
      const m = ymOf(x.date);
      netByMonth[m] = (netByMonth[m] || 0) + (x.move === 'contribution' ? x.amount : -x.amount);
    }
    const valByMonth = {};
    for (const v of D.valuations) if (v.investment_id === id) valByMonth[v.month] = v.value;

    // cum = total investido até ao mês; lastVal = último valor registado; netAtVal = investido nesse mês
    let cum = 0, lastVal = null, netAtVal = 0;
    months.forEach((m, i) => {
      cum += netByMonth[m] || 0;
      if (valByMonth[m] !== undefined) { lastVal = valByMonth[m]; netAtVal = cum; }
      invested[i] += cum;
      value[i] += Math.max(0, lastVal === null ? cum : lastVal + (cum - netAtVal));
    });
  }
  return { months, invested: invested.map(round2), value: value.map(round2) };
}

// Resumo de um investimento hoje: investido, valor, ganho (€ e %) e mês do último valor registado
function investmentSummary(id) {
  const s = investmentSeries(id);
  const n = s.months.length;
  const invested = n ? s.invested[n - 1] : 0;
  const value = n ? s.value[n - 1] : 0;
  const vals = D.valuations.filter(v => v.investment_id === id).sort((a, b) => b.month.localeCompare(a.month));
  const gain = round2(value - invested);
  return { invested, value, gain, gainPct: invested > 0 ? gain / invested : NaN, lastValMonth: vals[0]?.month || null };
}

/**
 * O custo do que ainda se tem num investimento, pelo custo médio: cada aporte soma; cada resgate tira ao custo a mesma parte que
 * tirou ao valor (o resgate ÷ o valor antes dele: o valor no fim desse mês em investmentSeries, mais este resgate e os
 * seguintes do mesmo mês, menos os aportes depois dele nesse mês). Ao contrário do investido (aportes − resgates), um resgate
 * com ganho não deixa o resto com custo a menos. Os movimentos depois do mês atual ainda não contam (como no valor). É uma
 * estimativa, ao mês.
 */
function averageCost(id) { return costTrail(id).cost; }

/**
 * O custo médio passo a passo (averageCost): cost, o custo do que ainda se tem, e sales, cada resgate com a parte do custo que
 * saiu com ele ({ date, amount, cost }; o ganho dessa venda é amount − cost, ver investmentPeriod).
 */
function costTrail(id) {
  const s = investmentSeries(id), valAt = Object.fromEntries(s.months.map((m, i) => [m, s.value[i]]));
  const last = s.months[s.months.length - 1] || '';
  const moves = D.inv_moves.filter(x => x.investment_id === id && ymOf(x.date) <= last).sort((a, b) => a.date.localeCompare(b.date));
  let cost = 0;
  const sales = [];
  moves.forEach((x, i) => {
    if (x.move === 'contribution') { cost += x.amount; return; }
    const m = ymOf(x.date);
    const after = moves.slice(i + 1).filter(y => ymOf(y.date) === m)
      .reduce((sum, y) => sum + (y.move === 'contribution' ? -y.amount : y.amount), 0);
    const before = (valAt[m] || 0) + x.amount + after;
    const part = before > 0 ? cost * Math.min(1, x.amount / before) : cost;
    sales.push({ date: x.date, amount: x.amount, cost: part });
    cost -= part;
  });
  return { cost: round2(Math.max(0, cost)), sales };
}

/**
 * Simular a venda de amount € de um investimento ao valor de hoje (investmentSummary; sem amount, tudo): a parte do custo é
 * proporcional ao que se vende (o custo médio × amount / valor, averageCost), o ganho é o resto e o imposto (taxPct %) só se
 * paga sobre um ganho. É uma estimativa: sem comissões. null sem valor.
 * { value, amount, cost, gain, tax, net }
 */
function saleSimulation(id, amount = null, taxPct = 28) {
  const s = investmentSummary(id);
  if (!(s.value > 0)) return null;
  const amt = Math.min(amount === null ? s.value : amount, s.value);
  const cost = round2(averageCost(id) * amt / s.value);
  const gain = round2(amt - cost);
  const tax = gain > 0 ? round2(gain * taxPct / 100) : 0;
  return { value: s.value, amount: round2(amt), cost, gain, tax, net: round2(amt - tax) };
}

// O mesmo resumo para a carteira toda
function portfolioSummary() {
  const s = investmentSeries('');
  const n = s.months.length;
  const invested = n ? s.invested[n - 1] : 0, value = n ? s.value[n - 1] : 0;
  const gain = round2(value - invested);
  return { invested, value, gain, gainPct: invested > 0 ? gain / invested : NaN };
}

/**
 * Rentabilidade anual de um investimento (ou da carteira toda, sem id): a taxa por ano que, aplicada a cada aporte
 * e resgate desde a data em que foi feito, dá o último valor registado (a TIR, como a função XIRR do Excel).
 * Ao contrário do ganho em %, conta com o tempo que o dinheiro esteve investido: +10% num ano não é o mesmo que
 * +10% em cinco. NaN sem valores registados, sem aportes, ou com menos de 1 ano entre o primeiro aporte e o último
 * valor (com menos tempo, passar o ganho para "ao ano" dava números exagerados).
 */
function annualReturn(filterId = '') {
  const ids = new Set(investmentIds(filterId));
  // o último mês com um valor registado (na carteira, o mais recente de todos os investimentos)
  const lastMonth = D.valuations.reduce((m, v) => (ids.has(v.investment_id) && v.month > m ? v.month : m), '');
  if (!lastMonth) return NaN;
  const s = investmentSeries(filterId);
  const k = s.months.indexOf(lastMonth);
  if (k < 0) return NaN;
  const end = lastDayOf(lastMonth) < todayISO() ? lastDayOf(lastMonth) : todayISO();
  // aportes saem do bolso (negativos), resgates e o valor no fim entram (positivos)
  const flows = D.inv_moves.filter(x => ids.has(x.investment_id) && ymOf(x.date) <= lastMonth)
    .map(x => ({ date: x.date, amount: x.move === 'contribution' ? -x.amount : x.amount }));
  if (!flows.some(f => f.amount < 0)) return NaN;
  flows.push({ date: end, amount: s.value[k] });
  const start = flows.reduce((m, f) => (f.date < m ? f.date : m), end);
  if (daysBetween(start, end) < 365) return NaN;
  return xirr(flows);
}

// Dias entre duas datas AAAA-MM-DD (em UTC, para a mudança de hora não tirar nem pôr uma hora)
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

/**
 * A taxa anual r em que a soma de cada fluxo [{ date, amount }] a dividir por (1 + r)^(anos desde o primeiro fluxo) dá zero.
 * Procura-a por bissecção entre −99% e +10 000% ao ano (mais lento do que outros métodos, mas converge sempre);
 * NaN se não houver solução nesse intervalo.
 */
function xirr(flows) {
  const t0 = flows.reduce((m, f) => (f.date < m ? f.date : m), flows[0].date);
  const cf = flows.map(f => ({ t: daysBetween(t0, f.date) / 365, a: f.amount }));
  const npv = r => cf.reduce((sum, f) => sum + f.a / Math.pow(1 + r, f.t), 0);
  let lo = -0.99, hi = 100, fLo = npv(lo);
  if (!(fLo * npv(hi) < 0)) return NaN;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2, fMid = npv(mid);
    if (fMid === 0) return mid;
    if (fLo * fMid < 0) hi = mid; else { lo = mid; fLo = fMid; }
  }
  return (lo + hi) / 2;
}

/**
 * Alocação da carteira por tipo de investimento (ETF, PPR, Cripto…): o valor de cada tipo hoje e o peso (share, de 0 a 1) e,
 * se houver alvos (D.alloc_targets: percentagem por tipo; com dois do mesmo tipo, conta o mais recente), o alvo (target, em %)
 * e quanto falta (+) ou sobra (−) nesse tipo para chegar ao alvo com o valor de hoje (diff). Os tipos com alvo e sem
 * investimentos aparecem com valor 0. [{ type, value, share, target, diff }], do maior valor para o menor.
 */
function allocation() {
  const by = Object.create(null), targets = Object.create(null);
  for (const i of D.investments) {
    const v = investmentSummary(i.id).value;
    if (v > 0) by[i.inv_type || 'Outro'] = (by[i.inv_type || 'Outro'] || 0) + v;
  }
  for (const t of D.alloc_targets) if (!targets[t.inv_type] || (t.updated_at || '') > (targets[t.inv_type].updated_at || '')) targets[t.inv_type] = t;
  for (const type of Object.keys(targets)) by[type] ||= 0;
  const total = Object.values(by).reduce((s2, v) => s2 + v, 0);
  return Object.entries(by).map(([type, value]) => {
    const target = targets[type] ? targets[type].pct : null;
    return { type, value: round2(value), share: total > 0 ? value / total : 0, target,
      diff: target === null ? null : round2(total * target / 100 - value) };
  }).sort((a, b) => b.value - a.value || a.type.localeCompare(b.type, 'pt'));
}

// Aportes líquidos (aportes − resgates) em cada mês
function netContributions(months, filterId = '') {
  const ids = new Set(investmentIds(filterId));
  const idx = Object.fromEntries(months.map((m, i) => [m, i]));
  const out = months.map(() => 0);
  for (const x of D.inv_moves) {
    if (!ids.has(x.investment_id)) continue;
    const i = idx[ymOf(x.date)];
    if (i !== undefined) out[i] += x.move === 'contribution' ? x.amount : -x.amount;
  }
  return out.map(round2);
}

// Os meses com aportes, resgates ou valores registados, em todos os investimentos, até ao mês de hoje (na grelha dos anos dos
// Investimentos, os anos sem nenhum ficam mais claros). Os de depois ainda não contam, como no investmentSeries: um ano futuro
// teria o valor no fim a 0 e o ganho errado.
function investmentMonths() {
  const now = thisMonth();
  return new Set([...D.inv_moves.map(x => ymOf(x.date)), ...D.valuations.map(v => v.month)].filter(m => m <= now));
}

// Os anos que se podem escolher nos Investimentos: do primeiro com aportes, resgates ou valores até ao de hoje (nunca um futuro,
// como no summaryYears); sem investimentos, só o de hoje
function investmentYears() {
  const now = Number(thisMonth().slice(0, 4)), years = [...investmentMonths()].map(m => Number(m.slice(0, 4)));
  const out = [];
  for (let y = Math.min(now, ...years); y <= now; y++) out.push(String(y));
  return out;
}

const INV_MODES = ['year', 'all'];

/**
 * O que fica escolhido nos Investimentos até fechar o separador (sessionStorage, ver o app.js), já conferido como no movView: o
 * modo ('year' ou 'all', "Sempre", o de entrar), o ano (AAAA; por omissão o atual; um fora dos anos com dados volta ao atual no
 * renderInvestments) e o investimento do filtro (um que já não exista sai no renderInvestments). { mode, year, filter }
 */
function invView(saved) {
  const v = saved && typeof saved === 'object' ? saved : {};
  return {
    mode: INV_MODES.includes(v.mode) ? v.mode : 'all',
    year: typeof v.year === 'string' && /^\d{4}$/.test(v.year) ? v.year : thisMonth().slice(0, 4),
    filter: typeof v.filter === 'string' && v.filter.length <= 100 ? v.filter : '',
  };
}

/** Dinheiro investido num investimento até ao fim de um mês. */
function investedUpTo(id, ym) {
  let s = 0;
  for (const x of D.inv_moves) if (x.investment_id === id && ymOf(x.date) <= ym) s += x.move === 'contribution' ? x.amount : -x.amount;
  return round2(s);
}

// Valor registado de um investimento num mês / último valor registado antes de um mês
function valuationFor(id, ym) { return D.valuations.find(v => v.investment_id === id && v.month === ym); }
function lastValuationBefore(id, ym) {
  return D.valuations.filter(v => v.investment_id === id && v.month < ym).sort((a, b) => b.month.localeCompare(a.month))[0];
}

// ════════ CRÉDITOS ════════

// Saldo em dívida num mês: o último saldo registado até esse mês, ou o montante inicial
// se ainda não houver nenhum (0 antes de o crédito começar).
function loanBalanceAt(loan, ym) {
  if (ym < ymOf(loan.start_date)) return 0;
  const bs = D.loan_balances.filter(b => b.loan_id === loan.id && b.month <= ym).sort((a, b) => b.month.localeCompare(a.month));
  return bs.length ? bs[0].balance : loan.principal;
}
// Saldo em dívida atual / saldo registado para um mês exato
function loanCurrent(loan) { return loanBalanceAt(loan, thisMonth() > ymOf(loan.start_date) ? thisMonth() : ymOf(loan.start_date)); }
function loanBalanceFor(loanId, ym) { return D.loan_balances.find(b => b.loan_id === loanId && b.month === ym); }

// Saldo em dívida mês a mês, por crédito e no total (para o gráfico)
function loanSeries() {
  if (!D.loans.length) return { months: [], perLoan: [], total: [] };
  const first = D.loans.reduce((m, l) => (ymOf(l.start_date) < m ? ymOf(l.start_date) : m), '9999-12');
  const firstBal = D.loan_balances.reduce((m, b) => (b.month < m ? b.month : m), first);
  const start = firstBal < first ? firstBal : first;
  const months = monthRange(start, thisMonth() > start ? thisMonth() : start);
  const perLoan = sortByName(D.loans).map(l => ({ loan: l, values: months.map(m => loanBalanceAt(l, m)) }));
  const total = months.map((_, i) => round2(perLoan.reduce((s, p) => s + p.values[i], 0)));
  return { months, perLoan, total };
}

/**
 * Meses que faltam para pagar um crédito (0 se já está pago).
 * 1) Se o crédito tem "fim do contrato" (end_date), usa essa data: num crédito de taxa variável o
 *    banco ajusta a prestação a cada revisão da taxa para manter o prazo, por isso é o valor mais fiável.
 * 2) Senão, com prestação (P) e taxa anual conhecidas usa a fórmula da amortização francesa:
 *   n = −ln(1 − r·B/P) / ln(1 + r), com r = taxa mensal e B = saldo em dívida.
 * Sem prestação, usa a descida média do saldo nos últimos 12 registos.
 * Devolve null se não der para estimar.
 */
function loanMonthsLeft(loan) {
  const B = loanCurrent(loan);
  if (B <= 0) return 0;
  if (loan.end_date) return Math.max(0, monthsDiff(thisMonth(), ymOf(loan.end_date)));
  const P = loan.payment, r = (loan.rate || 0) / 1200;
  if (P > 0) {
    if (r === 0) return Math.ceil(B / P);
    if (P > r * B) return Math.ceil(-Math.log(1 - (r * B) / P) / Math.log(1 + r));
    return null; // a prestação nem chega para pagar os juros
  }
  const bs = D.loan_balances.filter(b => b.loan_id === loan.id).sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
  if (bs.length < 2) return null;
  // as amortizações extraordinárias não contam para o ritmo normal de descida
  const extras = bs.slice(1).reduce((s, b) => s + (b.extra || 0), 0);
  const drop = (bs[0].balance - bs[bs.length - 1].balance - extras) / monthsDiff(bs[0].month, bs[bs.length - 1].month);
  return drop > 0 ? Math.ceil(B / drop) : null;
}

/**
 * Histórico mês a mês de um crédito, a partir dos saldos registados (do mais antigo para o mais recente).
 * Cada linha: { month, before, balance, drop, payment, extra, interest, principal, estimated }
 *   before    saldo em dívida no fim do mês anterior
 *   drop      quanto a dívida baixou no mês (before − balance)
 *   payment   prestação paga · extra = amortização extraordinária
 *   interest  juros do mês = prestação + extra − descida da dívida
 *             (o que pagaste e não abateu à dívida foram juros, e encargos se vierem na prestação)
 *   principal capital amortizado pela prestação = prestação − juros
 * Sem prestação registada, os juros são estimados com a taxa: saldo anterior × TAN / 12 (estimated = true).
 * Se faltar o mês anterior, não dá para saber quanto baixou num só mês: drop e juros ficam null.
 */
function loanHistory(loan) {
  const bs = D.loan_balances.filter(b => b.loan_id === loan.id).sort((a, b) => a.month.localeCompare(b.month));
  const rows = [];
  let prev = null;
  for (const b of bs) {
    const consecutive = prev && monthsDiff(prev.month, b.month) === 1;
    const before = consecutive ? prev.balance : null;
    const payment = b.payment ?? null, extra = b.extra || 0;
    const drop = before !== null ? round2(before - b.balance) : null;
    let interest = null, estimated = false;
    if (drop !== null && payment !== null) interest = round2(payment + extra - drop);
    else if (before !== null && loan.rate) { interest = round2(before * loan.rate / 1200); estimated = true; }
    const principal = interest !== null && payment !== null ? round2(payment - interest)
      : drop !== null ? round2(drop - extra) : null;
    rows.push({ month: b.month, before, balance: b.balance, drop, payment, extra, interest, principal, estimated });
    prev = b;
  }
  return rows;
}

/** Totais do histórico: prestações pagas, juros, capital, amortizações extra (e juros de um ano, se year). */
function loanTotals(rows, year = '') {
  const sum = (key, list = rows) => round2(list.reduce((s, r) => s + (r[key] || 0), 0));
  const inYear = year ? rows.filter(r => r.month.startsWith(year)) : [];
  return { payments: sum('payment'), interest: sum('interest'), principal: sum('principal'), extra: sum('extra'),
           yearInterest: sum('interest', inYear), yearPayments: sum('payment', inYear) };
}

/**
 * Taxa de esforço: quanto das entradas vai para as prestações dos créditos. payments = a soma das prestações dos créditos ainda
 * com dívida (como o cartão "Prestações mensais"); income = a média mensal das entradas dos últimos 12 meses completos (sem o mês
 * atual e sem os reembolsos, que não são entradas), em months meses. O 1.º mês com movimentos não conta: quase sempre se começou
 * a registar a meio dele (sem o ordenado, a média ficava baixa e dava um aviso falso); só com esse mês, não há taxa.
 * ratio = payments / income (null sem prestações ou sem entradas). level: 'ok' até 35%, 'high' até 50% e 'over' acima de 50%,
 * o limite que o Banco de Portugal usa para os créditos novos.
 */
function debtBurden() {
  const payments = round2(D.loans.filter(l => loanCurrent(l) > 0).reduce((s, l) => s + (l.payment || 0), 0));
  const first = firstTxMonth(), now = thisMonth(), to = addMonths(now, -1), start = first && addMonths(first, 1);
  let income = 0, months = 0;
  if (start && start <= to) {
    const from = [addMonths(now, -12), start].sort().pop();
    months = monthRange(from, to).length;
    income = round2(flowTotals(filterTx({ from, to })).in / months);
  }
  const ratio = payments > 0 && income > 0 ? payments / income : null;
  return { payments, income, months, ratio, level: burdenLevel(ratio) };
}
// O nível de uma taxa de esforço (ver o debtBurden): 'ok' até 35%, 'high' até 50% e 'over' acima; null sem taxa
function burdenLevel(ratio) { return ratio === null ? null : ratio > 0.5 ? 'over' : ratio > 0.35 ? 'high' : 'ok'; }

// ════════ SIMULADOR DE AMORTIZAÇÃO ANTECIPADA ════════

// Prestação (capital + juros) que paga `balance` em n meses à taxa mensal r (amortização francesa)
function annuityPayment(balance, r, n) {
  if (n <= 0) return balance;
  return r === 0 ? balance / n : balance * r / (1 - Math.pow(1 + r, -n));
}
// Paga `balance` com prestações `payment` à taxa mensal r, mês a mês (a última é só o que falta):
// devolve quantos meses leva e quanto se paga de juros
function payoff(balance, r, payment) {
  let b = balance, months = 0, interest = 0;
  while (b > 0.005 && months < 1200) {
    const i = b * r;
    interest += i;
    b += i - Math.min(payment, b + i);
    months++;
  }
  return { months, interest: round2(interest) };
}

/**
 * O que acontece se hoje amortizares `amount` € de um crédito, com uma comissão de feePct % sobre o valor
 * amortizado. Contas com a taxa atual (TAN) e o prazo que falta (loanMonthsLeft), só com capital e juros (sem
 * seguros nem outras despesas que venham na prestação). Compara três casos, cada um com { payment, months, interest }:
 *   now        sem amortizar: a prestação que paga o saldo atual no prazo que falta
 *   byPayment  reduzir a prestação (o prazo fica igual)
 *   byTerm     reduzir o prazo (a prestação fica igual)
 * saved = juros que se poupam em relação a now; net = saved − comissão. Se o valor chegar para pagar tudo,
 * paidOff = true (e só há saved e net). Devolve null sem taxa, sem prazo conhecido (sem prestação nem fim do
 * contrato e sem saldos suficientes) ou com o crédito já pago.
 */
function simulateEarlyRepayment(loan, amount, feePct = 0) {
  const balance = loanCurrent(loan), n = loanMonthsLeft(loan);
  if (!(balance > 0) || !n || loan.rate === undefined || loan.rate === null) return null;
  const r = loan.rate / 1200;
  const P = annuityPayment(balance, r, n);
  const now = { payment: round2(P), months: n, interest: payoff(balance, r, P).interest };
  const fee = round2(Math.max(0, amount) * (feePct || 0) / 100);
  const left = round2(balance - amount);
  if (left <= 0) return { balance, now, fee, paidOff: true, saved: now.interest, net: round2(now.interest - fee) };
  const Pa = annuityPayment(left, r, n);
  const byPayment = { payment: round2(Pa), months: n, interest: payoff(left, r, Pa).interest };
  const byTerm = { payment: round2(P), ...payoff(left, r, P) };
  for (const c of [byPayment, byTerm]) { c.saved = round2(now.interest - c.interest); c.net = round2(c.saved - fee); }
  return { balance, now, fee, paidOff: false, byPayment, byTerm };
}

/**
 * E se a taxa do crédito mudar (numa revisão da Euribor, por exemplo)? Com o que está em dívida hoje e o prazo que falta (os do
 * simulateEarlyRepayment), a prestação à taxa newRate (% por ano) com o mesmo prazo, como o banco faz numa revisão da taxa, e
 * os juros até ao fim com a taxa nova sempre igual; só capital e juros. Devolve null como o simulateEarlyRepayment (sem taxa,
 * sem prazo ou já pago) e com uma taxa inválida. Senão { balance, months, rate, newRate, now, next, diff, extraInterest, burden }:
 *   now / next     { payment, interest } com a taxa de hoje e com a nova
 *   diff           quanto muda a prestação por mês · extraInterest = os juros a mais até ao fim (negativos se a taxa descer)
 *   burden         a taxa de esforço hoje e com a prestação nova ({ now, next, level }, como no debtBurden), ou null sem
 *                  entradas. Conta a prestação registada deste crédito (a calculada, se não tiver) e junta-lhe diff.
 */
function rateChange(loan, newRate) {
  const s = simulateEarlyRepayment(loan, 0);
  if (!s || !(newRate >= 0 && newRate <= 100)) return null;
  const r = newRate / 1200, n = s.now.months, P = annuityPayment(s.balance, r, n);
  const next = { payment: round2(P), interest: payoff(s.balance, r, P).interest };
  const diff = round2(next.payment - s.now.payment);
  const b = debtBurden();
  let burden = null;
  if (b.income > 0) {
    // o debtBurden conta a prestação registada (ou 0 sem ela): sem prestação, conta aqui a calculada
    const paying = round2(b.payments - (loan.payment || 0) + (loan.payment > 0 ? loan.payment : s.now.payment));
    const now = paying / b.income, nextRatio = Math.max(0, paying + diff) / b.income;
    burden = { now, next: nextRatio, level: burdenLevel(nextRatio) };
  }
  return { balance: s.balance, months: n, rate: loan.rate, newRate, now: { payment: s.now.payment, interest: s.now.interest }, next,
    diff, extraInterest: round2(next.interest - s.now.interest), burden };
}

/**
 * Em vez de amortizar, investir: quanto `amount` € rendem investidos durante `months` meses (o prazo que falta do crédito) a
 * ret % por ano (juros compostos), com o imposto de tax % sobre o ganho, pago no fim (28% em Portugal, nas mais-valias e nos
 * juros). { gain, tax, net }
 */
function investInstead(amount, ret, months, tax = 28) {
  const gain = amount * (Math.pow(1 + ret / 100, months / 12) - 1), t = Math.max(0, gain) * tax / 100;
  return { gain: round2(gain), tax: round2(t), net: round2(gain - t) };
}
// A rentabilidade por ano (antes do imposto) a partir da qual investir `amount` € durante `months` meses rende mais do que os
// `saved` € líquidos que se poupam a amortizar (o investInstead ao contrário). 0 se amortizar não poupa nada.
function breakEvenReturn(saved, amount, months, tax = 28) {
  if (!(saved > 0)) return 0;
  return (Math.pow(1 + saved / (amount * (1 - tax / 100)), 12 / months) - 1) * 100;
}

/**
 * Amortizar ou investir, para o simulador (s = simulateEarlyRepayment de `amount` €): compara a poupança líquida de amortizar e
 * reduzir o prazo (amort) com o ganho líquido de investir o mesmo valor durante o prazo que falta a ret % por ano (invest; null
 * sem ret). A conta é justa assim: quem reduz o prazo deixa de pagar as últimas prestações, que somam o valor amortizado + os juros
 * poupados, e no fim do prazo tem isso; quem investe tem o valor + o ganho. breakEven = a rentabilidade a partir da qual investir
 * compensa. Devolve null se o valor pagar o crédito todo: aí as prestações deixam de sair logo no mês seguinte (não no fim), e
 * esta conta já não serve (pagar o crédito "rende" a taxa dele, sem risco e sem imposto).
 */
function investComparison(s, amount, ret, months, tax = 28) {
  if (!s || s.paidOff || !(amount > 0)) return null;
  const amort = s.byTerm.net, invest = Number.isFinite(ret) ? investInstead(amount, ret, months, tax) : null;
  return { amort, invest, breakEven: breakEvenReturn(amort, amount, months, tax), better: invest && (invest.net > amort ? 'invest' : 'amortize') };
}

// ════════ IMÓVEIS ════════

// Soma do valor atual de todos os imóveis
function propertiesTotal() { return round2(D.properties.reduce((s, p) => s + p.value, 0)); }

/**
 * Resumo de um imóvel hoje:
 *   gain   valorização = valor atual − preço de compra (null sem preço de compra)
 *   debt   o que ainda falta pagar do crédito associado (0 sem crédito)
 *   equity capital próprio = valor atual − dívida (a parte da casa que já é tua)
 */
function propertySummary(p) {
  const loan = p.loan_id ? findById('loans', p.loan_id) : null;
  const debt = loan ? loanCurrent(loan) : 0;
  const gain = p.purchase_price !== undefined && p.purchase_price !== null ? round2(p.value - p.purchase_price) : null;
  return { loan, debt, gain, gainPct: gain !== null && p.purchase_price > 0 ? gain / p.purchase_price : NaN, equity: round2(p.value - debt) };
}

// ════════ PATRIMÓNIO LÍQUIDO ════════
// O número principal da página inicial: dinheiro nas contas + investimentos + imóveis − dívidas
function netWorth() {
  const accounts = totalAccountsBalance(todayISO());
  const investments = portfolioSummary().value;
  const properties = propertiesTotal();
  const debt = round2(D.loans.reduce((s, l) => s + loanCurrent(l), 0));
  return { accounts, investments, properties, debt, total: round2(accounts + investments + properties - debt) };
}
/**
 * As barras do painel do património líquido (página inicial): "Tens" (imóveis, contas e investimentos) e "Deves" (os
 * créditos), à mesma escala (a maior das duas). have = o que tens (have − debt = total), arredondado ao cêntimo; grow = a parte
 * de cada pedaço na escala, de 0 a 1 (o flex-grow no app.js): prop, acc e inv (um valor negativo, como uma conta a descoberto,
 * conta no have mas não ocupa barra), debt, e haveRest e oweRest (o vazio de cada barra até à escala). Sem nada, tudo a 0.
 */
function netWorthBars(nw) {
  const parts = { prop: nw.properties, acc: nw.accounts, inv: nw.investments };
  const shown = Object.values(parts).reduce((sum, v) => sum + Math.max(v, 0), 0);
  const scale = Math.max(shown, nw.debt, 0);
  const share = v => (scale > 0 ? Math.max(v, 0) / scale : 0);
  return {
    have: round2(parts.prop + parts.acc + parts.inv),
    grow: { prop: share(parts.prop), acc: share(parts.acc), inv: share(parts.inv), haveRest: share(scale - shown),
      debt: share(nw.debt), oweRest: share(scale - nw.debt) },
  };
}

// ════════ SIMULADOR DO FUTURO ════════

/**
 * Valores para começar o simulador do futuro, tirados dos teus dados: start = contas + investimentos de hoje (o dinheiro que
 * pode render; sem imóveis nem créditos; nunca negativo); monthly = o que poupaste em média por mês (entradas − gastos: flowTotals.saved, onde
 * os aportes e as amortizações contam como poupança) nos 12 meses completos antes do atual, só desde o primeiro movimento (0
 * sem nenhum mês completo; nunca negativo), e months = por quantos meses; spend = os gastos médios por mês nesses meses
 * (flowTotals.out, sem os aportes nem as amortizações; para a independência financeira); ret = a rentabilidade por ano da
 * carteira (annualReturn, em %, a 0,1) ou null sem ela.
 */
function futureDefaults() {
  const nw = netWorth(), first = firstTxMonth(), now = thisMonth(), to = addMonths(now, -1);
  let monthly = 0, months = 0, spend = 0;
  if (first && first <= to) {
    const from = [addMonths(now, -12), first].sort().pop();
    months = monthRange(from, to).length;
    const f = flowTotals(filterTx({ from, to }));
    monthly = Math.max(0, round2(f.saved / months));
    spend = round2(f.out / months);
  }
  const r = annualReturn('');
  return { start: Math.max(0, round2(nw.accounts + nw.investments)), monthly, months, spend,
           ret: isFinite(r) ? Math.round(r * 1000) / 10 : null };
}

/**
 * Projeção mês a mês: começa com start €, junta monthly € no fim de cada mês e rende ret % por ano (juros compostos todos os
 * meses, (1 + ret)^(1/12) − 1), durante years anos. inflation % por ano dá também o valor em euros de hoje (real). Com
 * target, eta = em quantos meses se chega lá (0 se já lá está; procura até 100 anos, mesmo depois do prazo; null se nunca).
 * Com fire (a independência financeira: 25 × os gastos de um ano, a regra dos 4%), fireEta = o mesmo, mas com o valor em
 * euros de hoje, porque os gastos também sobem com a inflação.
 * Com oneOff = { month, amount }, uma compra grande (amount < 0) ou uma entrada pontual (amount > 0) daqui a month meses (pelo
 * menos 1), no fim desse mês, que também conta no contributed. Se a compra levar o valor abaixo de 0, short = o que faltou
 * nesse mês; enquanto o valor estiver abaixo de 0 não rende (é dinheiro que não há).
 * É uma simulação: rentabilidade igual todos os anos e sem impostos.
 * { rows: um por ano, a começar em hoje (year 0): { year, value, contributed, real }, end: a última, com gain = value −
 * contributed, eta, fireEta, short }; contributed = start + o que se juntou.
 */
function futureProjection({ start = 0, monthly = 0, ret = 0, years = 10, inflation = 0, target = null, fire = null, oneOff = null }) {
  const rm = Math.pow(1 + ret / 100, 1 / 12) - 1, horizon = years * 12, oneAt = oneOff ? Math.max(1, oneOff.month) : 0;
  let v = start, c = start, eta = target !== null && start >= target ? 0 : null, fireEta = fire !== null && start >= fire ? 0 : null, short = 0;
  const rows = [{ year: 0, value: round2(v), contributed: round2(c), real: round2(v) }];
  for (let m = 1; m <= Math.max(horizon, target === null && fire === null ? 0 : 1200); m++) {
    v = (v > 0 ? v * (1 + rm) : v) + monthly;
    c += monthly;
    if (m === oneAt) {
      v += oneOff.amount;
      c += oneOff.amount;
      if (v < 0) short = round2(-v);
    }
    if (eta === null && target !== null && v >= target) eta = m;
    if (fireEta === null && fire !== null && v / Math.pow(1 + inflation / 100, m / 12) >= fire) fireEta = m;
    if (m <= horizon && m % 12 === 0) {
      rows.push({ year: m / 12, value: round2(v), contributed: round2(c), real: round2(v / Math.pow(1 + inflation / 100, m / 12)) });
    }
    if (m >= horizon && (target === null || eta !== null) && (fire === null || fireEta !== null)) break;
  }
  const end = rows[rows.length - 1];
  return { rows, end: { ...end, gain: round2(end.value - end.contributed) }, eta, fireEta, short };
}

/**
 * Património líquido no fim de cada mês, para o gráfico da página inicial (e as partes: contas, investimentos,
 * imóveis e créditos). Começa no primeiro mês com movimentos ou investimentos (antes disso não se sabe quanto
 * havia nas contas) e acaba no mês atual, que dá os mesmos números que netWorth().
 */
function netWorthSeries() {
  const now = thisMonth();
  const first = [firstTxMonth(), firstInvestmentMonth(investmentIds(''))].filter(Boolean).sort()[0];
  if (!first || first > now) return { months: [], accounts: [], investments: [], properties: [], debt: [], total: [] };
  const months = monthRange(first, now);

  // contas: saldos iniciais + movimentos de cada mês (os de datas futuras ainda não contam, como em netWorth)
  const today = todayISO(), perMonth = {};
  for (const t of D.transactions) {
    if (t.date <= today) perMonth[ymOf(t.date)] = (perMonth[ymOf(t.date)] || 0) + txEffect(t, '');
  }
  let b = D.accounts.reduce((s, a) => s + a.opening_balance, 0);
  const accounts = months.map(m => (b += perMonth[m] || 0, round2(b)));

  // investimentos: o valor estimado por investmentSeries (0 antes do primeiro aporte ou valor registado)
  const inv = investmentSeries('');
  const invAt = Object.fromEntries(inv.months.map((m, i) => [m, inv.value[i]]));
  const investments = months.map(m => invAt[m] ?? 0);

  const properties = months.map(m => round2(D.properties.reduce((s, p) => s + propertyValueAt(p, m, now), 0)));
  // créditos: no mês atual, o saldo de loanCurrent (como em netWorth)
  const debt = months.map(m => round2(D.loans.reduce((s, l) => s + (m === now ? loanCurrent(l) : loanBalanceAt(l, m)), 0)));
  const total = months.map((_, i) => round2(accounts[i] + investments[i] + properties[i] - debt[i]));
  return { months, accounts, investments, properties, debt, total };
}

/**
 * Valor de um imóvel no fim de um mês (now = mês atual). A app só guarda o valor atual, por isso os meses
 * anteriores são estimados: desde a compra, em linha reta do preço de compra até ao valor atual.
 * Sem data de compra conta sempre com o valor atual; sem preço de compra, com o valor atual desde a compra.
 */
function propertyValueAt(p, ym, now) {
  if (ym >= now || !p.purchase_date) return p.value;
  const bought = ymOf(p.purchase_date);
  if (ym < bought) return 0;
  if (p.purchase_price === undefined || p.purchase_price === null) return p.value;
  return round2(p.purchase_price + (p.value - p.purchase_price) * monthsDiff(bought, ym) / monthsDiff(bought, now));
}

/**
 * De onde veio o crescimento do património líquido entre o fim do mês from e o fim do mês to (no mês atual, hoje), com os
 * números da netWorthSeries (s). As partes somam o diff ao cêntimo:
 *   saved      o que juntaste: a variação das contas (inAccounts) + os aportes − os resgates (inInvestments). O dinheiro que passa
 *              das contas para um investimento, ou ao contrário, não conta como ganho nem como perda
 *   gain       o que os investimentos renderam: a variação do valor − os aportes líquidos
 *   debtPaid   quanto baixou a dívida dos créditos (negativo se subiu), também com as amortizações extra
 *   homeGain   a valorização dos imóveis (propertyValueAt: em linha reta desde o preço de compra)
 *   bought     o preço dos imóveis comprados no período · newDebt = o montante dos créditos que começaram nele (negativo)
 *   catchUp    um crédito antigo cujo primeiro saldo só foi registado no período: até lá contava o montante inicial, e o que já
 *              estava pago antes não é deste período
 * amortized = as amortizações que saíram das contas no período (baixam o saved e estão no debtPaid). null se não houver dados
 * num dos dois meses ou se from não for antes de to.
 */
function netWorthGrowth(from, to, s = netWorthSeries()) {
  const a = s.months.indexOf(from), b = s.months.indexOf(to), now = thisMonth();
  if (a < 0 || b <= a) return null;
  const change = key => round2(s[key][b] - s[key][a]), within = ym => ym > from && ym <= to;
  const ids = new Set(investmentIds(''));
  const inInvestments = round2(D.inv_moves.filter(x => ids.has(x.investment_id) && within(ymOf(x.date)))
    .reduce((sum, x) => sum + (x.move === 'contribution' ? x.amount : -x.amount), 0));

  let homeGain = 0, bought = 0;
  for (const p of D.properties) {
    const before = propertyValueAt(p, from, now), end = propertyValueAt(p, to, now);
    const isNew = p.purchase_date && ymOf(p.purchase_date) > from && end > 0;   // antes da compra valia 0: o preço não é valorização
    const base = isNew ? p.purchase_price ?? end : before;
    if (isNew) bought += base;
    homeGain += end - base;
  }

  let debtPaid = 0, newDebt = 0, catchUp = 0;
  for (const l of D.loans) {
    const before = loanBalanceAt(l, from), end = to === now ? loanCurrent(l) : loanBalanceAt(l, to), start = ymOf(l.start_date);
    if (start > from) {   // começou no período (ou ainda não começou: 0 e 0)
      if (start <= to || to === now) { newDebt -= l.principal; debtPaid += l.principal - end; }
      continue;
    }
    const first = D.loan_balances.filter(x => x.loan_id === l.id).sort((x, y) => x.month.localeCompare(y.month))[0];
    const known = first && within(first.month) ? first.balance : before;
    catchUp += before - known;
    debtPaid += known - end;
  }

  const last = to === now ? todayISO() : `${to}-31`;
  const amortized = flowTotals(D.transactions.filter(t => ymOf(t.date) > from && t.date <= last)).amortized;
  const inAccounts = change('accounts');
  return { from, to, start: s.total[a], end: s.total[b], diff: change('total'), saved: round2(inAccounts + inInvestments), inAccounts, inInvestments,
    gain: round2(change('investments') - inInvestments), debtPaid: round2(debtPaid), homeGain: round2(homeGain), bought: round2(bought),
    newDebt: round2(newDebt), catchUp: round2(catchUp), amortized };
}

/** Os períodos da janela "De onde veio?" da página inicial: este ano, os últimos 12 meses e desde o início, até hoje. Se os
 *  dados começaram depois do início de um período, conta desde o primeiro mês com dados; os que ficarem iguais a outro não se
 *  repetem. [{ id, label, from, to }]; vazio com menos de dois meses de dados. */
function growthPeriods(s = netWorthSeries()) {
  const now = thisMonth(), first = s.months[0];
  if (s.months.length < 2) return [];
  const list = [['year', 'Este ano', `${Number(now.slice(0, 4)) - 1}-12`], ['12m', 'Últimos 12 meses', addMonths(now, -12)], ['all', 'Desde o início', first]]
    .map(([id, label, from]) => ({ id, label, from: from > first ? from : first, to: now }));
  return list.filter((x, i) => list.findIndex(y => y.from === x.from) === i);
}

// ════════ METAS DE POUPANÇA ════════
// Uma meta é um valor que se quer juntar (fundo de emergência, entrada da casa…), com ou sem prazo (um mês). Conta de uma
// de duas formas (source):
//   'reserve'  com reservas (D.reservations): partes do saldo de contas ou do valor de investimentos postas de lado para a
//              meta ('reserve') ou tiradas dela ('release'). O dinheiro não sai da conta: só fica a saber-se que tem destino,
//              e várias metas partilham a mesma conta sem contarem o mesmo dinheiro duas vezes.
//   'networth' o património líquido todo (ex.: "chegar aos 100 mil").
// As metas antigas com source 'selected' (contas inteiras, só no primeiro dia) contam como 'reserve'.

/** Quanto está reservado (reservas − o que se tirou) para uma meta e/ou numa conta ou investimento, até uma data. */
function reservedTotal({ goalId = '', sourceId = '', upTo = todayISO() } = {}) {
  let s = 0;
  for (const r of D.reservations) {
    if ((goalId && r.goal_id !== goalId) || (sourceId && r.source_id !== sourceId) || r.date > upTo) continue;
    s += r.move === 'reserve' ? r.amount : -r.amount;
  }
  return round2(s);
}

// Nome de uma conta ou de um investimento (as reservas podem ser feitas nos dois)
function sourceName(id) { return id.startsWith('INV_') ? investmentName(id) : accountName(id); }

/**
 * Contas e investimentos para as reservas: os que já têm dinheiro reservado e, com all, também os outros que não estão
 * arquivados. Cada um com value (saldo ou valor de hoje), reserved (o que as metas lá têm) e free (o que sobra para
 * reservar; negativo se se reservou mais do que lá há, ex.: gastou-se dinheiro que estava reservado).
 */
function reserveSources(all = false) {
  const used = new Set(D.reservations.map(r => r.source_id));
  const keep = x => used.has(x.id) || (all && !x.archived);
  return [
    ...sortByName(D.accounts.filter(keep)).map(a => ({ id: a.id, name: a.name, value: accountBalance(a.id, todayISO()) })),
    ...sortByName(D.investments.filter(keep)).map(i => ({ id: i.id, name: i.name, value: investmentSummary(i.id).value })),
  ].map(x => {
    const reserved = reservedTotal({ sourceId: x.id });
    return { ...x, reserved, free: round2(x.value - reserved) };
  });
}

/**
 * Como está uma meta hoje:
 *   current    quanto já há: o que está reservado para ela (sem as reservas com data futura) ou o património líquido (o
 *              mesmo da página inicial). sources = onde está reservado: [{ id, name, amount }] (só nas metas com reservas)
 *   left       quanto falta (0 se já lá chegou) · ratio = current / target, entre 0 e 1 (para a barra)
 *   rate       o ritmo: quanto se reservou (ou quanto o património subiu) por mês, em média, nos 12 meses completos antes do
 *              atual (o mês atual ainda vai a meio). Começa no primeiro mês com dados se for depois: o que já havia nesse mês
 *              (ex.: o que se reservou ao criar a meta) não conta como ritmo. null sem um mês completo depois desse.
 *              rateMonths = de quantos meses é a média
 *   eta        mês em que lá chega a este ritmo (null se já lá chegou ou se o valor não está a subir; far = mais de 50 anos)
 *   monthsLeft meses até ao prazo, sem contar o atual (de out 2026 a dez 2027 são 14); negativo se o prazo já passou
 *   perMonth   quanto é preciso juntar por mês para chegar a tempo = o que falta / monthsLeft (no mês do prazo, o que falta)
 *   state      'done' (chegou), 'ok' (a este ritmo chega a tempo), 'behind' (não chega, ou ainda não se sabe o ritmo),
 *              'late' (o prazo passou) ou '' (sem prazo)
 *   monthly    reserva mensal planeada (só nas metas com reservas; null sem plano) e monthlySource, de onde sai. Sem ritmo
 *              (ainda não há um mês completo), o eta e o state usam o plano (fromPlan = true).
 *              monthlyDue = há plano, a meta não está atingida e este mês ainda não se reservou nada para ela;
 *              monthlyAmount = o que reservar este mês (o plano, ou o que falta, se for menos)
 */
function goalStatus(goal) {
  const now = thisMonth(), end = addMonths(now, -1);
  const networth = goal.source === 'networth';
  let current, first, valueAt, sources = [];
  if (networth) {
    current = netWorth().total;
    const s = netWorthSeries();
    first = s.months[0];
    valueAt = m => s.total[s.months.indexOf(m)];
  } else {
    current = reservedTotal({ goalId: goal.id });
    const mine = D.reservations.filter(r => r.goal_id === goal.id);
    first = mine.reduce((m, r) => (!m || ymOf(r.date) < m ? ymOf(r.date) : m), null);
    valueAt = m => reservedTotal({ goalId: goal.id, upTo: lastDayOf(m) });
    sources = [...new Set(mine.map(r => r.source_id))]
      .map(id => ({ id, name: sourceName(id), amount: reservedTotal({ goalId: goal.id, sourceId: id }) }))
      .filter(x => x.amount !== 0).sort((a, b) => b.amount - a.amount);
  }
  let rate = null, rateMonths = 0;
  const start = first && [addMonths(end, -12), first].sort().pop();
  if (start && start < end) {
    rateMonths = monthsDiff(start, end);
    rate = round2((valueAt(end) - valueAt(start)) / rateMonths);
  }
  const done = current >= goal.target, left = done ? 0 : round2(goal.target - current);
  const monthly = !networth && goal.monthly > 0 ? goal.monthly : null;
  const fromPlan = rate === null && monthly !== null, pace = fromPlan ? monthly : rate;
  let eta = null, far = false;
  if (!done && pace > 0) {
    const n = Math.ceil(left / pace);
    if (n > 600) far = true; else eta = addMonths(now, n);
  }
  const monthlyDue = monthly !== null && !done
    && !D.reservations.some(r => r.goal_id === goal.id && r.move === 'reserve' && ymOf(r.date) === now);
  const deadline = goal.deadline || null;
  const monthsLeft = deadline ? monthsDiff(now, deadline) : null;
  const perMonth = deadline && !done && monthsLeft >= 0 ? round2(left / Math.max(1, monthsLeft)) : null;
  const state = done ? 'done' : !deadline ? '' : monthsLeft < 0 ? 'late' : eta && eta <= deadline ? 'ok' : 'behind';
  return { id: goal.id, name: goal.name, target: goal.target, deadline, source: networth ? 'networth' : 'reserve', sources,
    current, left, ratio: Math.min(1, Math.max(0, current / goal.target)), done, rate, rateMonths, eta, far, monthsLeft,
    perMonth, state, monthly, monthlySource: monthly !== null ? goal.monthly_source || null : null, fromPlan, monthlyDue,
    monthlyAmount: monthly !== null ? round2(Math.min(monthly, left)) : 0 };
}

/** Todas as metas: primeiro as que faltam, das de prazo mais próximo para as sem prazo, e por fim as atingidas. */
function goalsStatus() {
  return D.goals.map(goalStatus).sort((a, b) => a.done - b.done
    || (a.deadline || '9999-99').localeCompare(b.deadline || '9999-99') || a.name.localeCompare(b.name, 'pt'));
}

// ════════ AVISOS DA PÁGINA INICIAL ════════

/**
 * Gastos fora do normal num mês (por omissão, o atual; como nos orçamentos, o mês inteiro, também o já registado para os
 * próximos dias): as categorias sem orçamento (as que têm já levam o aviso dos orçamentos) em que o gasto do mês já vai em
 * pelo menos 2 × a média mensal dos 6 meses completos antes dele e 50 € acima dela. A média conta os meses sem gastos (a 0) e
 * só desde o primeiro movimento; com menos de 3 meses não se sabe o que é normal e não há avisos. Como no categoryTotals,
 * cada gasto conta menos o que já foi devolvido e os investimentos e as amortizações ficam de fora.
 * [{ category, spent, avg, months }], do maior excesso (spent − avg) para o menor; avg = 0 se não houve gastos nesses meses.
 */
function unusualSpending(month = thisMonth()) {
  const first = firstTxMonth(), to = addMonths(month, -1);
  if (!first || first > to) return [];
  const from = [addMonths(month, -6), first].sort().pop(), months = monthRange(from, to).length;
  if (months < 3) return [];
  const budgeted = new Set(D.budgets.map(b => b.category));
  const before = Object.create(null);   // sem protótipo: uma categoria chamada "constructor" conta como as outras
  for (const [c, v] of categoryTotals(filterTx({ from, to }))) before[c] = v;
  return categoryTotals(filterTx({ from: month, to: month })).filter(([c]) => !budgeted.has(c))
    .map(([category, spent]) => ({ category, spent, avg: round2((before[category] || 0) / months), months }))
    .filter(x => x.spent >= 2 * x.avg && x.spent - x.avg >= 50)
    .sort((a, b) => b.spent - b.avg - (a.spent - a.avg) || a.category.localeCompare(b.category, 'pt'));
}

/**
 * O que precisa de atenção, para o painel "A ver" da página inicial, dos mais graves para os menos:
 *   - reservou-se numa conta mais do que lá há; uma meta cujo prazo passou ou a que o ritmo já não chega a tempo
 *   - orçamentos deste mês a 80% ou mais
 *   - categorias sem orçamento com gastos fora do normal este mês (unusualSpending)
 *   - investimentos ainda com valor e créditos ainda por pagar sem o valor / saldo do mês passado
 *   - taxa de esforço acima de 50% (debtBurden)
 *   - reservas mensais das metas por fazer este mês; despesas fixas que subiram de preço (priceRises); tipos de investimento
 *     a mais de 5 pontos percentuais do alvo da alocação (allocation)
 * Cada aviso: { id, level ('bad' | 'warn' | 'info'), text (texto simples, sem HTML), action: { label, type, arg } }.
 * O id muda quando o aviso muda (ex.: inclui o mês), para um aviso dispensado voltar a aparecer quando houver outro igual.
 */
function homeAlerts() {
  const now = thisMonth(), prev = addMonths(now, -1), out = [];
  const add = (id, level, text, label, type, arg = '') => out.push({ id, level, text, action: { label, type, arg } });

  for (const x of reserveSources().filter(x => x.free < 0)) {
    add(`over:${x.id}:${now}`, 'bad', `Em ${x.name} reservaste ${eur(-x.free)} a mais do que lá tens (${eur(x.value)}): tira esse valor de alguma meta.`,
      'Ver metas', 'goals');
  }
  for (const g of goalsStatus()) {
    if (g.state === 'late') {
      add(`late:${g.id}:${now}`, 'bad', `${g.name}: o prazo acabou em ${monthLabel(g.deadline)} e faltam ${eur(g.left)}.`, 'Editar meta', 'goal-edit', g.id);
    } else if (g.state === 'behind' && (g.rate !== null || g.fromPlan)) {
      const pace = g.fromPlan ? `com os ${eurShort(g.monthly)}/mês planeados` : `ao ritmo atual (${eurSignedShort(g.rate)}/mês)`;
      add(`behind:${g.id}:${now}`, 'warn', g.eta
        ? `${g.name}: ${pace} só chegas lá em ${monthLabel(g.eta)}; o prazo é ${monthLabel(g.deadline)}. Precisas de ${eurShort(g.perMonth)}/mês.`
        : `${g.name}: ${pace} não chegas lá; para o prazo de ${monthLabel(g.deadline)} precisas de ${eurShort(g.perMonth)}/mês.`,
        'Editar meta', 'goal-edit', g.id);
    }
    if (g.monthlyDue) {
      if (!g.monthlySource || !(findById('accounts', g.monthlySource) || findById('investments', g.monthlySource))) {
        add(`monthly:${g.id}:${now}`, 'warn', `${g.name}: a conta das reservas mensais foi apagada; escolhe outra.`, 'Editar meta', 'goal-edit', g.id);
      } else {
        add(`monthly:${g.id}:${now}`, 'info', `${g.name}: ainda não reservaste os ${eur(g.monthlyAmount)} deste mês (de ${sourceName(g.monthlySource)}).`,
          `Reservar ${eur(g.monthlyAmount)}`, 'goal-monthly', g.id);
      }
    }
  }

  const tight = budgetStatus(now, now).filter(b => b.state !== 'ok');
  if (tight.length) {
    add(`budget:${now}:${tight.map(b => b.category).join('|')}`, tight.some(b => b.state === 'over') ? 'bad' : 'warn',
      `Orçamentos de ${monthLabel(now)}: ${tight.map(b => {
        const ofYear = b.period === 'year' ? ' do ano' : '';   // os anuais contam desde janeiro (budgetStatus)
        return b.state === 'over' ? `${b.category} ${eur(-b.left)} acima do limite${ofYear}`
          : `${b.category} a ${Math.round(b.ratio * 100)}%${ofYear ? ' do limite do ano' : ''}`;
      }).join(', ')}.`, 'Ver movimentos', 'mov');
  }
  // categorias sem orçamento muito acima do costume (unusualSpending); o id leva as categorias: uma nova volta a avisar
  const unusual = unusualSpending(now);
  if (unusual.length) {
    add(`unusual:${now}:${unusual.map(x => x.category).join('|')}`, 'warn', `Gastos fora do normal em ${monthLabel(now)}: ${unusual.map(x =>
      `${x.category} ${eur(x.spent)} (${x.avg > 0 ? `${String(Math.round(x.spent / x.avg * 10) / 10).replace('.', ',')}× a média de ${eur(x.avg)}/mês`
        : `sem gastos nos ${x.months} meses antes`})`).join(', ')}.`, 'Ver movimentos', 'mov');
  }

  const invs = D.investments.filter(i => !i.archived && (firstInvestmentMonth([i.id]) || now) < now && investmentSummary(i.id).value > 0)
    .map(i => ({ i, last: investmentSummary(i.id).lastValMonth })).filter(x => !x.last || x.last < prev);
  if (invs.length) {
    add(`inv:${prev}:${invs.map(x => x.i.id).join('|')}`, 'warn', `Investimentos sem o valor de ${monthLabel(prev)}: ${invs.map(x =>
      `${x.i.name} (${x.last ? `último: ${monthLabel(x.last)}` : 'nenhum valor'})`).join(', ')}.`, 'Atualizar mês', 'inv-month');
  }
  const loans = D.loans.filter(l => !l.archived && ymOf(l.start_date) < now && loanCurrent(l) > 0).map(l => ({ l,
    last: D.loan_balances.reduce((m, b) => (b.loan_id === l.id && b.month > m ? b.month : m), '') || null })).filter(x => !x.last || x.last < prev);
  if (loans.length) {
    add(`loan:${prev}:${loans.map(x => x.l.id).join('|')}`, 'warn', `Créditos sem o saldo de ${monthLabel(prev)}: ${loans.map(x =>
      `${x.l.name} (${x.last ? `último: ${monthLabel(x.last)}` : 'nenhum saldo'})`).join(', ')}.`, 'Atualizar mês', 'loan-month');
  }
  // taxa de esforço acima dos 50% (debtBurden); volta todos os meses enquanto lá estiver
  const burden = debtBurden();
  if (burden.level === 'over') {
    add(`burden:${now}`, 'warn', `Taxa de esforço de ${Math.round(burden.ratio * 100)}%: as prestações dos créditos (${eur(burden.payments)}/mês) passam metade `
      + `das tuas entradas (média de ${eur(burden.income)}/mês). O Banco de Portugal usa 50% como limite nos créditos novos.`, 'Ver créditos', 'loan');
  }

  const drift = allocation().filter(a => a.target !== null && Math.abs(a.share * 100 - a.target) > 5);
  if (drift.length) {
    add(`alloc:${now}:${drift.map(a => a.type).join('|')}`, 'info', `Alocação dos investimentos fora do alvo: ${drift.map(a =>
      `${a.type} ${Math.round(a.share * 100)}% (alvo ${a.target}%)`).join(', ')}.`, 'Ver investimentos', 'inv');
  }
  for (const r of priceRises()) {
    add(`rise:${r.key}:${r.date}`, 'info', `${r.description}: passou de ${eur(r.from)} para ${eur(r.to)} (${eurSigned(round2(r.to - r.from))}/mês).`,
      'Ver despesas fixas', 'recurring');
  }
  const order = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

// ════════ FECHO DO MÊS ════════

/** O mês a fechar: o que acabou (o anterior ao atual). */
function closeMonth() { return addMonths(thisMonth(), -1); }

/**
 * O fecho de um mês (por omissão o que acabou): o que falta para o dar por fechado e o resumo dele. É o cartão "Fecho do mês" da
 * página inicial e a janela do "Fecho do mês" nas ações dos Movimentos. Os passos (só os que se aplicam; done = já está):
 *   - accounts: as contas abertas que já existiam no fim do mês, cada uma com a data do último movimento até lá (last, para se
 *     ver se falta importar o extrato) e se já foi dada por conferida (ok: extrato importado e saldo batido com o banco; marca-se
 *     à mão e fica no registo MCL_<mês>, igual em todos os aparelhos)
 *   - investments: os investimentos com valor, já começados nesse mês, sem o valor dele (missing; como o aviso do "A ver")
 *   - loans: os créditos por pagar, já começados nesse mês, sem o saldo dele (missing)
 *   - receivables: o "a receber" de gastos até ao fim do mês ainda por receber (list, total); sempre, feito se não houver
 *   - others: os movimentos do mês na categoria "Outros", a que a importação usa quando não sabe a categoria (count); sempre
 * summary: os totais do mês (flowTotals: in, out, saved), a taxa de poupança (rate, null sem entradas), a média dos gastos por mês
 * dos 12 meses antes (avgOut, null sem meses antes), as 3 categorias com mais gastos (top: [categoria, valor]), os gastos fora do
 * normal (unusualSpending) e os orçamentos passados (over).
 * show: se o cartão da página inicial aparece (já havia contas ou movimentos nesse mês e ainda não foi fechado).
 */
function monthClose(month = closeMonth()) {
  const end = lastDayOf(month);
  const record = D.month_closes.find(c => c.month === month) || null;
  const okIds = new Set(record?.accounts_ok || []);
  const lastMove = Object.create(null);   // conta -> data do último movimento até ao fim do mês
  for (const t of D.transactions) {
    if (t.date > end) continue;
    for (const id of [t.account_id, t.to_account_id]) if (id && !(lastMove[id] >= t.date)) lastMove[id] = t.date;
  }
  const accounts = sortByName(D.accounts.filter(a => !a.archived && (!a.opening_date || a.opening_date <= end)))
    .map(a => ({ id: a.id, name: a.name, last: lastMove[a.id] || null, ok: okIds.has(a.id) }));
  const invs = D.investments.filter(i => !i.archived && (firstInvestmentMonth([i.id]) || '9999-12') <= month && investmentSummary(i.id).value > 0)
    .map(i => ({ id: i.id, name: i.name, last: investmentSummary(i.id).lastValMonth || null }));
  const loans = D.loans.filter(l => !l.archived && ymOf(l.start_date) <= month && loanCurrent(l) > 0).map(l => ({ id: l.id, name: l.name,
    last: D.loan_balances.reduce((m, b) => (b.loan_id === l.id && b.month > m ? b.month : m), '') || null }));
  const due = receivables().list.filter(x => x.t.date <= end);
  const monthTx = filterTx({ from: month, to: month });
  const others = monthTx.filter(t => t.direction !== 'transfer' && t.category === 'Outros').length;

  const steps = [];
  if (accounts.length) steps.push({ key: 'accounts', done: accounts.every(a => a.ok) });
  const missingInv = invs.filter(i => !(i.last >= month)), missingLoans = loans.filter(l => !(l.last >= month));
  if (invs.length) steps.push({ key: 'investments', done: !missingInv.length });
  if (loans.length) steps.push({ key: 'loans', done: !missingLoans.length });
  steps.push({ key: 'receivables', done: !due.length });
  steps.push({ key: 'others', done: !others });

  const totals = flowTotals(monthTx);
  const avg = movComparison('month', month, {}).avg;
  const first = firstTxMonth();
  return {
    month, record, closed: !!record?.closed,
    show: !record?.closed && ((first && first <= month) || accounts.length > 0),
    accounts, investments: missingInv, loans: missingLoans,
    receivables: { list: due, total: round2(due.reduce((s, x) => s + x.left, 0)) }, others,
    steps, done: steps.filter(x => x.done).length,
    summary: { ...totals, rate: totals.in > 0 ? totals.saved / totals.in : null, avgOut: avg ? round2(avg.totals.out) : null,
      top: categoryTotals(monthTx).slice(0, 3), unusual: unusualSpending(month), over: budgetStatus(month, month).filter(b => b.state === 'over') },
  };
}

/** O registo do fecho de um mês a gravar, com as contas conferidas (accountsOk) e se ficou fechado (closed). */
function monthCloseItem(month, { accountsOk, closed } = {}) {
  const rec = D.month_closes.find(c => c.month === month);
  return { kind: 'month_close', id: rec?.id, month, accounts_ok: accountsOk ?? rec?.accounts_ok ?? [], closed: closed ?? !!rec?.closed };
}

// ════════ PÁGINA INICIAL À MEDIDA ════════
// Os blocos da página inicial (por baixo do património líquido, que fica sempre no topo) e os cartões dos separadores, pela
// ordem de origem. O cartão Utilizadores (só para administradores) fica sempre no fim e não entra na lista. below: o cartão fica
// por baixo das linhas dos separadores (no .home-links do index.html); a ordem escolhida só vale dentro de cada grupo.
const HOME_BLOCKS = [
  { id: 'alerts', label: 'A ver (avisos)' },
  { id: 'close', label: 'Fecho do mês' },
  { id: 'cards', label: 'Cartões dos separadores' },
  { id: 'goals', label: 'Metas de poupança' },
  { id: 'chart', label: 'Evolução do património líquido' },
];
const HOME_CARDS = [
  { id: 'mov', label: 'Movimentos' },
  { id: 'inv', label: 'Investimentos' },
  { id: 'loan', label: 'Créditos' },
  { id: 'prop', label: 'Património' },
  { id: 'year', label: 'Resumo do ano', below: true },
];
/**
 * A página inicial à medida (o registo LAYOUT_home, gravado na janela "Personalizar"): os blocos e os cartões pela ordem
 * escolhida, cada um com hidden (escondido). Os ids que a app já não conhece são ignorados e os que não estavam na lista (um
 * bloco novo numa versão seguinte) ficam no fim, à vista. Sem registo: a ordem de origem, tudo à vista.
 * { blocks: [{ id, label, hidden }], cards: [...] }
 */
function homeLayout(saved = D.layouts[0]) {
  const hidden = new Set(saved?.hidden || []);
  const order = (all, ids = []) => {
    const out = [];
    for (const id of ids) { const x = all.find(y => y.id === id); if (x && !out.includes(x)) out.push(x); }
    for (const x of all) if (!out.includes(x)) out.push(x);
    return out.map(x => ({ ...x, hidden: hidden.has(x.id) }));
  };
  return { blocks: order(HOME_BLOCKS, saved?.blocks), cards: order(HOME_CARDS, saved?.cards) };
}
/** O registo a gravar para uma página inicial ({ blocks, cards } como os de homeLayout). */
function homeLayoutItem({ blocks, cards }) {
  return { kind: 'layout', id: 'LAYOUT_home', blocks: blocks.map(x => x.id), cards: cards.map(x => x.id),
    hidden: [...blocks, ...cards].filter(x => x.hidden).map(x => x.id) };
}

/**
 * Quantas coisas há por ver na página inicial: o número ao lado do "Início" na barra lateral e no ☰ do telemóvel. Conta o que
 * lá se vê: os avisos do "A ver" que não foram dispensados neste aparelho (dismissed, os ids) e os passos do fecho do mês que
 * faltam, quando o cartão dele aparece. Um bloco escondido no "Personalizar" não conta. { alerts, close, total }
 */
function homeAttention(dismissed = []) {
  const off = new Set(homeLayout().blocks.filter(b => b.hidden).map(b => b.id)), gone = new Set(dismissed);
  const alerts = off.has('alerts') ? 0 : homeAlerts().filter(a => !gone.has(a.id)).length;
  const c = off.has('close') ? null : monthClose();
  const close = c?.show ? c.steps.length - c.done : 0;
  return { alerts, close, total: alerts + close };
}

// ════════ REGISTO RÁPIDO ════════
/**
 * O registo rápido dos Movimentos: um texto como "almoço 12,5 revolut #trabalho" passa a valores para o formulário do movimento,
 * que abre preenchido (a pessoa confirma e grava). Lê, por qualquer ordem:
 *   - o valor: um número (12 | 12,5 | 12.50 | 1.234,56 | 12€). Com vários números, o que tiver sinal, € ou casas decimais (ou
 *     então o último); os outros ficam na descrição ("2 cafés 1,60" = 1,60 €). Com "+" à frente é uma entrada ("+1800 salário"),
 *     senão uma saída
 *   - a data: "hoje", "ontem", "anteontem" ou um dia ("21/11", "21-11", "21/11/2026"); sem ano, o deste ano (ou do anterior, se
 *     ficasse no futuro). Sem data, fica a de hoje (a do formulário)
 *   - a conta: uma palavra com 3 letras ou mais que é o início do nome de uma conta aberta, ou de uma palavra dele (sem maiúsculas
 *     nem acentos: "rev" = "Revolut", "ordem" = "Conta à ordem"). Se servir a mais do que uma, fica na descrição
 *   - as etiquetas: as palavras com "#" (até MAX_TAGS, sem repetidas)
 *   - a descrição: as outras palavras, pela ordem em que foram escritas
 * A categoria fica a cargo do formulário (sugerida pela descrição, como sempre). Devolve só o que percebeu:
 * { direction, amount?, date?, account_id?, tags: [], description }.
 */
function parseQuickEntry(text, today = todayISO()) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const NUM = /^([+-])?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(€|eur|euros?)?$/i;
  const nums = words.map((w, i) => ({ w, i, m: w.match(NUM) })).filter(x => x.m);
  const strong = nums.filter(x => x.m[1] || x.m[3] || /[.,]\d{1,2}$/.test(x.m[2]));
  const pick = (strong.length ? strong : nums).at(-1);
  const out = { direction: pick?.m[1] === '+' ? 'in' : 'out', tags: [], description: '' };
  if (pick) out.amount = parseMoney(pick.m[2]);
  const used = new Set(pick ? [pick.i] : []);

  const year = today.slice(0, 4);
  const dateOf = w => {
    const k = norm(w);
    if (k === 'hoje') return today;
    if (k === 'ontem') return addDays(today, -1);
    if (k === 'anteontem') return addDays(today, -2);
    const m = w.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/);
    if (!m) return null;
    const y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : year;
    const iso = parseDateFlexible(`${m[1]}/${m[2]}/${y}`);
    return iso && !m[3] && iso > today ? parseDateFlexible(`${m[1]}/${m[2]}/${Number(y) - 1}`) : iso;
  };
  const accounts = D.accounts.filter(a => !a.archived);
  const accountOf = w => {
    const k = norm(w);
    if (k.length < 3) return null;
    const hits = accounts.filter(a => norm(a.name).startsWith(k) || norm(a.name).split(/\s+/).some(p => p.startsWith(k)));
    return hits.length === 1 ? hits[0].id : null;
  };
  const rest = [];
  words.forEach((w, i) => {
    if (used.has(i)) return;
    if (w.startsWith('#')) {
      const tag = cleanTag(w);
      if (tag && out.tags.length < MAX_TAGS && !out.tags.some(x => x.toLowerCase() === tag.toLowerCase())) out.tags.push(tag);
      return;
    }
    const d = !out.date && dateOf(w);
    if (d) { out.date = d; return; }
    const acc = !out.account_id && accountOf(w);
    if (acc) { out.account_id = acc; return; }
    rest.push(w);
  });
  out.description = rest.join(' ');
  return out;
}

// ════════ RESUMO DO ANO ════════

/** Anos que o resumo pode mostrar: do primeiro com movimentos, investimentos ou saldos de créditos até ao atual. */
function summaryYears() {
  const now = thisMonth().slice(0, 4);
  const firsts = [firstTxMonth(), firstInvestmentMonth(investmentIds('')),
    D.loan_balances.reduce((m, b) => (!m || b.month < m ? b.month : m), null)].filter(Boolean).map(m => m.slice(0, 4)).sort();
  const first = firsts.length && firsts[0] < now ? Number(firsts[0]) : Number(now);
  const out = [];
  for (let y = first; y <= Number(now); y++) out.push(String(y));
  return out;
}

/**
 * O período do resumo de um ano: num ano que já acabou, o ano inteiro; no ano atual, de 1 de janeiro até hoje
 * (current = true). { year, from, to (meses), start, end (datas), current }
 */
function yearPeriod(year) {
  const y = String(year), now = thisMonth(), current = y === now.slice(0, 4);
  return { year: y, from: `${y}-01`, to: current ? now : `${y}-12`, start: `${y}-01-01`, end: current ? todayISO() : `${y}-12-31`, current };
}

// Os movimentos de um período, pela data (no ano atual, os já registados com data futura ainda não contam, como no
// património líquido)
function periodTx(p) { return D.transactions.filter(t => t.date >= p.start && t.date <= p.end); }

/**
 * Os investimentos num período (o yearPeriod de um ano), no Resumo do ano e nos Investimentos com um ano escolhido: um por
 * investimento com valor ou aportes nesse ano (com filterId, só esse). O valor no fim de cada mês vem do investmentSeries (o
 * último valor registado + os aportes desde então): start = no fim do ano anterior, end = no fim (no ano atual, hoje). in = os
 * aportes, out = os resgates (o vendido), net = in − out, gain = end − start − net e ret = a rentabilidade no período (Modified
 * Dietz: o ganho a dividir pelo valor no início + cada aporte líquido × a fração do período em que esteve investido; não é ao
 * ano; NaN se essa base for < 1 €). soldGain = o ganho das vendas do período pelo custo médio (cada resgate − a parte do custo
 * que saiu com ele, costTrail). { rows, total }, com o total das mesmas contas.
 */
function investmentPeriod(p, filterId = '') {
  const before = addMonths(p.from, -1), span = daysBetween(addDays(p.start, -1), p.end);
  const dietz = (v0, moves, gain) => {
    let base = v0;
    for (const x of moves) base += (x.move === 'contribution' ? x.amount : -x.amount) * Math.max(0, daysBetween(x.date < p.end ? x.date : p.end, p.end)) / span;
    return base >= 1 ? gain / base : NaN;
  };
  const inPeriod = x => ymOf(x.date) >= p.from && ymOf(x.date) <= p.to;
  const ids = new Set(investmentIds(filterId)), allMoves = [];
  const rows = sortByName(D.investments).filter(i => ids.has(i.id)).map(i => {
    const ser = investmentSeries(i.id);
    const valAt = m => { const k = ser.months.indexOf(m); return k < 0 ? 0 : ser.value[k]; };
    const moves = D.inv_moves.filter(x => x.investment_id === i.id && inPeriod(x));
    allMoves.push(...moves);
    const start = valAt(before), end = valAt(p.to);
    const sumOf = kind => round2(moves.reduce((sum, x) => sum + (x.move === kind ? x.amount : 0), 0));
    const net = round2(moves.reduce((sum, x) => sum + (x.move === 'contribution' ? x.amount : -x.amount), 0));
    const gain = round2(end - start - net);
    const soldGain = round2(costTrail(i.id).sales.filter(inPeriod).reduce((sum, x) => sum + x.amount - x.cost, 0));
    return { id: i.id, name: i.name, type: i.inv_type, start, in: sumOf('contribution'), out: sumOf('withdrawal'), net, end, gain,
      ret: dietz(start, moves, gain), soldGain, moves: moves.length };
  }).filter(r => r.start || r.end || r.moves);
  const total = ['start', 'in', 'out', 'net', 'end', 'gain', 'soldGain'].reduce((o, k) => ({ ...o, [k]: round2(rows.reduce((sum, r) => sum + r[k], 0)) }), {});
  total.ret = dietz(total.start, allMoves, total.gain);
  return { rows, total };
}

/**
 * "Para onde foi o dinheiro" (o diagrama de fluxo do Resumo do ano): de onde veio o dinheiro e para onde foi. totals é o
 * flowTotals do período; inCats e outCats as categorias das entradas e dos gastos ({ category, amount }, do maior para o menor,
 * como as do yearSummary). À esquerda (sources), as entradas por categoria (até maxIn; com mais, as mais pequenas juntas em
 * "Outras entradas") e, se os gastos, o investido e o amortizado passaram o que entrou, "Do que já tinhas" (o que saiu das
 * contas); à direita (targets), os gastos por categoria (o mesmo com maxOut, em "Outros gastos"), o investido, o amortizado e
 * "Ficou nas contas" (o que sobrou). Os limites são altos para quase todas as categorias aparecerem uma a uma, mesmo as de
 * valores baixos, e o "Outros gastos" ficar só com as mais pequenas (com 5, escondia demais); o diagrama cresce em altura.
 * Os dois lados somam total. Cada um: { label, amount, kind }, com kind in, stock, out, invested, amortized ou kept. Sem
 * entradas nem gastos, null.
 */
function moneyFlow(totals, inCats, outCats, maxIn = 8, maxOut = 15) {
  const top = (cats, max, kind, rest) => {
    const list = cats.filter(c => c.amount > 0), shown = list.length > max ? list.slice(0, max - 1) : list;
    const other = round2(list.slice(shown.length).reduce((sum, c) => sum + c.amount, 0));
    return [...shown.map(c => ({ label: c.category, amount: c.amount, kind })), ...(other > 0 ? [{ label: rest, amount: other, kind }] : [])];
  };
  const used = round2(totals.out + totals.invested + totals.amortized), left = round2(totals.in - used);
  const sources = [...top(inCats, maxIn, 'in', 'Outras entradas'), ...(left < 0 ? [{ label: 'Do que já tinhas', amount: -left, kind: 'stock' }] : [])];
  const targets = [...top(outCats, maxOut, 'out', 'Outros gastos'),
    ...(totals.invested > 0 ? [{ label: 'Investido', amount: totals.invested, kind: 'invested' }] : []),
    ...(totals.amortized > 0 ? [{ label: 'Amortizado', amount: totals.amortized, kind: 'amortized' }] : []),
    ...(left > 0 ? [{ label: 'Ficou nas contas', amount: left, kind: 'kept' }] : [])];
  const total = round2(Math.max(totals.in, used));
  return total > 0 ? { sources, targets, total } : null;
}

/**
 * Resumo de um ano, para a página "Resumo do ano" (que também se imprime), com o período de yearPeriod. Compara com o
 * mesmo período do ano anterior (no ano atual, até ao mesmo dia), se já havia movimentos desde janeiro desse ano (como
 * nos cartões dos Movimentos).
 *   period       o de yearPeriod, com prev = { year, start, end } (o período do ano anterior com que se compara, ou null),
 *                months (meses do período) e dataFrom / dataMonths (o mês do primeiro movimento, se for durante o período, ou o
 *                início do período, e quantos meses vão daí até ao fim: é por eles que se divide nas médias por mês; null / 0
 *                se os movimentos só começam depois)
 *   totals       flowTotals do período, com rate (taxa de poupança) e count (movimentos); prev = o mesmo do ano anterior
 *   months       mês a mês: os mesmos totais e partial (o mês atual, que ainda vai a meio) e networth (no fim do mês)
 *   networth     { start, end, startMonth }, cada um com { accounts, investments, properties, debt, total }: no fim de
 *                dezembro do ano anterior (ou do primeiro mês com dados, startMonth, se for durante o ano e antes do último
 *                mês; senão null) e no fim do período (no ano atual, o de hoje)
 *   growth       de onde veio a variação do património entre o start e o end do networth (netWorthGrowth); null sem os dois
 *   outCats, inCats  gastos e entradas por categoria, do maior para o menor: { category, amount, share (do total),
 *                prev (no mesmo período do ano anterior; null sem comparação), budget (o limite do ano: o orçamento por
 *                mês × 12 ou o orçamento por ano; só nos gastos) }
 *   investments  { rows, total }: valor no início (start) e no fim (end), aportes − resgates (net) e ganho = end − start −
 *                net, de cada investimento com algum valor ou aporte no ano; ret = rentabilidade do período (Modified
 *                Dietz: o ganho a dividir pelo valor do início mais cada aporte líquido a contar só pela parte do período
 *                em que esteve investido; não é ao ano; NaN sem dinheiro investido)
 *   loans        { rows, total }: dívida no início e no fim, prestações, juros, capital e amortizações extra do ano
 *                (loanHistory), de cada crédito com dívida ou prestações no ano; startedNow = começou durante o período;
 *                start = null sem nenhum saldo registado até ao fim do ano anterior
 *   highlights   biggest (o maior gasto), topMonth / lowMonth (os meses completos com mais / menos gastos), bestRate (o
 *                mês completo com a maior taxa de poupança) e, com comparação, up / down (as categorias de gastos que
 *                mais subiram / desceram, em €, também as que deixaram de ter gastos)
 */
function yearSummary(year) {
  const p = yearPeriod(year), now = thisMonth();
  const months = monthRange(p.from, p.to), before = addMonths(p.from, -1);
  const txs = periodTx(p);
  const totalsOf = list => { const t = flowTotals(list); return { ...t, rate: t.in > 0 ? t.saved / t.in : NaN, count: list.length }; };

  // o mesmo período do ano anterior (no ano atual, até ao mesmo dia), se já havia movimentos desde janeiro desse ano
  const py = String(Number(p.year) - 1), first = firstTxMonth();
  const prevPeriod = first && first <= `${py}-01` ? { year: py, start: `${py}-01-01`, end: py + p.end.slice(4) } : null;
  const prevTxs = prevPeriod ? periodTx(prevPeriod) : null;

  // património líquido no fim de cada mês (netWorthSeries: o mês atual é o de hoje)
  const s = netWorthSeries();
  const nwAt = m => {
    const i = s.months.indexOf(m);
    return i < 0 ? null : { accounts: s.accounts[i], investments: s.investments[i], properties: s.properties[i], debt: s.debt[i], total: s.total[i] };
  };
  let startMonth = before, nwStart = nwAt(before);
  // (se os dados só começam no último mês, o início seria igual ao fim: fica sem início)
  if (!nwStart && s.months.length && s.months[0] > before && s.months[0] < p.to) { startMonth = s.months[0]; nwStart = nwAt(startMonth); }

  const byMonth = Object.create(null);
  for (const t of txs) (byMonth[ymOf(t.date)] ||= []).push(t);
  // as médias por mês contam desde o primeiro movimento (no primeiro ano, os meses antes dele não têm dados)
  const dataFrom = first && first <= p.to ? (first > p.from ? first : p.from) : null;
  const dataSpan = { dataFrom, dataMonths: dataFrom ? monthRange(dataFrom, p.to).length : 0 };
  const monthRows = months.map(m => ({ month: m, ...totalsOf(byMonth[m] || []), partial: p.current && m === now, networth: nwAt(m)?.total ?? null }));

  // por categoria (dicionários sem protótipo: uma categoria chamada "constructor" conta como as outras)
  const budgetOf = Object.create(null);
  for (const b of budgetStatus(p.from, `${p.year}-12`)) budgetOf[b.category] = b.limit;
  const catsOf = (list, dir) => { const m = Object.create(null); for (const [c, v] of categoryTotals(list, dir)) m[c] = v; return m; };
  const cats = dir => {
    const cur = categoryTotals(txs, dir), old = prevTxs ? catsOf(prevTxs, dir) : null;
    const total = cur.reduce((sum, c) => sum + c[1], 0);
    return cur.map(([category, amount]) => ({ category, amount, share: total > 0 ? amount / total : 0,
      prev: old ? old[category] || 0 : null, budget: dir === 'out' && budgetOf[category] !== undefined ? budgetOf[category] : null }));
  };

  // créditos: saldos de loanBalanceAt (no mês atual, loanCurrent, como no património líquido) e o histórico do ano. A dívida
  // no início só se sabe com um saldo registado até lá (ou se o crédito começou depois: 0); senão fica null (o montante
  // inicial, de quando o crédito começou, não serve)
  const loanRows = sortByName(D.loans).map(l => {
    const rows = loanHistory(l).filter(r => r.month >= p.from && r.month <= p.to);
    const t = loanTotals(rows);
    const known = ymOf(l.start_date) > before || D.loan_balances.some(b => b.loan_id === l.id && b.month <= before);
    const start = known ? loanBalanceAt(l, before) : null, end = p.to === now ? loanCurrent(l) : loanBalanceAt(l, p.to);
    return { id: l.id, name: l.name, start, end, payments: t.payments, interest: t.interest, principal: t.principal, extra: t.extra,
      startedNow: ymOf(l.start_date) >= p.from && ymOf(l.start_date) <= p.to, estimated: rows.some(r => r.estimated), rows: rows.length };
  }).filter(r => r.start || r.end || r.rows);
  const loanTotal = ['start', 'end', 'payments', 'interest', 'principal', 'extra'].reduce((o, k) => ({ ...o, [k]: round2(loanRows.reduce((sum, r) => sum + r[k], 0)) }), {});
  if (loanRows.some(r => r.start === null)) loanTotal.start = null;

  // destaques
  const spent = txs.filter(t => t.direction === 'out' && !isSavingOut(t));
  const biggest = spent.reduce((a, t) => (!a || t.amount > a.amount ? t : a), null);
  const full = monthRows.filter(m => !m.partial && m.count > 0);
  const pick = (list, better) => (list.length >= 2 ? list.reduce((a, m) => (better(m, a) ? m : a)) : null);
  let up = null, down = null;
  if (prevTxs) {
    const cur = catsOf(txs, 'out'), old = catsOf(prevTxs, 'out');
    for (const c of new Set([...Object.keys(cur), ...Object.keys(old)])) {
      const diff = round2((cur[c] || 0) - (old[c] || 0)), x = { category: c, diff, amount: cur[c] || 0, prev: old[c] || 0 };
      if (diff > 0 && (!up || diff > up.diff)) up = x;
      if (diff < 0 && (!down || diff < down.diff)) down = x;
    }
  }
  return {
    period: { ...p, months: months.length, prev: prevPeriod, ...dataSpan },
    totals: totalsOf(txs), prev: prevTxs ? totalsOf(prevTxs) : null,
    months: monthRows,
    networth: { start: nwStart, end: nwAt(p.to), startMonth },
    growth: netWorthGrowth(startMonth, p.to, s),
    outCats: cats('out'), inCats: cats('in'),
    investments: investmentPeriod(p),
    loans: { rows: loanRows, total: loanTotal },
    highlights: { biggest, topMonth: pick(full, (m, a) => m.out > a.out), lowMonth: pick(full, (m, a) => m.out < a.out),
      bestRate: pick(full.filter(m => m.in > 0), (m, a) => m.rate > a.rate), up, down },
  };
}

// ════════ MAPA DO ANO ════════

/** O dia da semana de uma data: 0 = segunda … 6 = domingo. */
function weekdayOf(date) { return (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7; }

/**
 * O mapa do ano: os gastos de cada dia, pelas regras dos "Gastos" (sem investimentos, amortizações nem transferências, e cada
 * gasto menos o que já foi devolvido), no período de yearPeriod (no ano atual, até hoje).
 *   days    um por dia do ano: { date, weekday, spent, moves (movimentos desse dia, de todos os tipos), level, state }
 *           level  0 sem gastos; 1 a 4 pelos quartos dos dias com gastos (limits): assim a renda ou a prestação não deixam os
 *                  outros dias todos com a cor mais clara, como numa escala em linha reta até ao maior
 *           state  'none' (antes do primeiro movimento), 'later' (ainda não chegou) ou '' (conta)
 *   limits  até quanto vão os níveis 1, 2 e 3 ([] sem gastos); levels = os níveis que há no mapa
 *   total   os dias que contam; free = os que não tiveram gastos; streak = a maior série seguida deles, { days, from, to } (a
 *           mais recente, se houver várias iguais; null sem nenhum)
 *   top     o dia com mais gastos (null sem gastos)
 */
function yearMap(year) {
  const p = yearPeriod(year), ctx = refundCtx(), by = Object.create(null);
  for (const t of periodTx(p)) {
    const d = (by[t.date] ||= { spent: 0, moves: 0 });
    d.moves++;
    if (t.direction === 'out' && !isSavingOut(t)) d.spent = round2(d.spent + spendEntry(t, ctx).amount);
  }
  const first = D.transactions.reduce((m, t) => (!m || t.date < m ? t.date : m), null);
  const amounts = Object.values(by).map(d => d.spent).filter(v => v > 0).sort((a, b) => a - b);
  const limits = amounts.length ? [1, 2, 3].map(q => amounts[Math.ceil(amounts.length * q / 4) - 1]) : [];
  const days = [];
  for (let date = p.start; date.slice(0, 4) === p.year; date = addDays(date, 1)) {
    const d = by[date] || { spent: 0, moves: 0 };
    days.push({ date, weekday: weekdayOf(date), ...d, level: d.spent > 0 ? 1 + limits.filter(v => d.spent > v).length : 0,
      state: date > p.end ? 'later' : !first || date < first ? 'none' : '' });
  }
  const counted = days.filter(d => !d.state);
  let streak = null, run = null;
  for (const d of counted) {
    if (d.spent > 0) { run = null; continue; }
    run = run ? { ...run, days: run.days + 1, to: d.date } : { days: 1, from: d.date, to: d.date };
    if (!streak || run.days >= streak.days) streak = run;
  }
  return { year: p.year, current: p.current, days, limits, levels: [...new Set(counted.map(d => d.level))].sort((a, b) => a - b),
    total: counted.length, free: counted.filter(d => !d.level).length, streak,
    top: amounts.length ? counted.reduce((a, d) => (d.spent > a.spent ? d : a)) : null };
}

/** Os movimentos de um dia, para a janela que o mapa do ano abre: { date, spent (os gastos, como no yearMap), list: [{ t,
 *  amount (num gasto, menos o que já foi devolvido) }] }. Primeiro os gastos, do maior para o menor, depois o resto. */
function dayDetail(date) {
  const ctx = refundCtx(), isSpend = t => t.direction === 'out' && !isSavingOut(t);
  const list = D.transactions.filter(t => t.date === date).map(t => ({ t, amount: t.direction === 'out' ? spendEntry(t, ctx).amount : t.amount }))
    .sort((a, b) => isSpend(b.t) - isSpend(a.t) || b.amount - a.amount);
  return { date, spent: round2(list.reduce((s, x) => s + (isSpend(x.t) ? x.amount : 0), 0)), list };
}

// ════════ RETROSPETIVA DO ANO ════════

/**
 * A retrospetiva de um ano ("O teu 2026"): os ecrãs que se passam um a um, com os números do yearSummary (r), para nunca dizer
 * uma coisa diferente do Resumo do ano. Só entram os que têm o que mostrar:
 *   start        o ano e quantos movimentos (count)
 *   networth     quanto mudou o património líquido: diff, start, end, share (diff / start; NaN se start não for positivo),
 *                startMonth e series ([{ month, value }], do início ao fim)
 *   month        o mês em que se poupou mais (o bestRate dos destaques, se poupou alguma coisa): month, saved, rate e bars (a taxa
 *                de cada mês, 0 se foi negativa; null no mês a meio e nos meses sem entradas)
 *   category     a categoria do ano: a com mais gastos, com amount, share, perMonth e top (as 3 maiores)
 *   biggest      o maior gasto (t)
 *   investments  o ganho ou a perda do ano (gain, ret, net) e best (o que ganhou mais, se houver mais do que um)
 *   end          tudo num ecrã: in, out, saved, rate, networth (hoje ou no fim do ano) e gain (null sem investimentos)
 * { year, current, screens }, ou null se entre o primeiro e o último não houver nada para contar.
 */
function yearStory(year, r = yearSummary(year)) {
  const p = r.period, t = r.totals, nw = r.networth, h = r.highlights, inv = r.investments, mid = [];
  const diff = nw.start && nw.end ? round2(nw.end.total - nw.start.total) : 0;
  if (diff) {
    mid.push({ id: 'networth', diff, start: nw.start.total, end: nw.end.total, share: nw.start.total > 0 ? diff / nw.start.total : NaN,
      startMonth: nw.startMonth, series: [{ month: nw.startMonth, value: nw.start.total },
        ...r.months.filter(m => m.networth !== null && m.month > nw.startMonth).map(m => ({ month: m.month, value: m.networth }))] });
  }
  if (h.bestRate && h.bestRate.rate > 0) {
    mid.push({ id: 'month', month: h.bestRate.month, saved: h.bestRate.saved, rate: h.bestRate.rate,
      bars: r.months.map(m => ({ month: m.month, rate: m.partial || !(m.in > 0) ? null : Math.max(0, m.rate) })) });
  }
  const c = r.outCats[0];
  if (c && c.amount > 0) {
    mid.push({ id: 'category', category: c.category, amount: c.amount, share: c.share, perMonth: round2(c.amount / Math.max(1, p.dataMonths)),
      top: r.outCats.slice(0, 3).filter(x => x.amount > 0).map(x => ({ category: x.category, amount: x.amount, share: x.share })) });
  }
  if (h.biggest) mid.push({ id: 'biggest', t: h.biggest });
  if (inv.total.gain) {
    mid.push({ id: 'investments', gain: inv.total.gain, ret: inv.total.ret, net: inv.total.net,
      best: inv.rows.length > 1 ? inv.rows.reduce((a, x) => (x.gain > a.gain ? x : a)) : null });
  }
  if (!mid.length) return null;
  return { year: p.year, current: p.current, screens: [{ id: 'start', count: t.count }, ...mid,
    { id: 'end', in: t.in, out: t.out, saved: t.saved, rate: t.rate, networth: nw.end?.total ?? null, gain: inv.rows.length ? inv.total.gain : null }] };
}

/**
 * O cartão da retrospetiva na página inicial: só de 15 de dezembro a 31 de janeiro (em dezembro a do ano que está a acabar, em
 * janeiro a do que acabou), se houver o que contar e se não foi dispensado neste aparelho (dismissed, os ids). { id, year,
 * current }, ou null.
 */
function storyOffer(dismissed = []) {
  const today = todayISO(), y = Number(today.slice(0, 4)), day = today.slice(5);
  const year = day >= '12-15' ? String(y) : day <= '01-31' ? String(y - 1) : '', id = `story-${year}`;
  if (!year || dismissed.includes(id)) return null;
  const s = yearStory(year);
  return s && { id, year, current: s.current };
}
