// ── app.js: ecrãs, formulários e ligação dos botões ─────────────────────
// É o último ficheiro a carregar: usa as funções de todos os outros e arranca a app (init, no fim).

// Estado da interface (o que está escolhido no ecrã, não os dados):
// página aberta ('home' = página inicial, ou um separador), período e filtros de Movimentos, investimento filtrado
const S = {
  tab: 'home',
  movMode: 'month',
  movAnchor: thisMonth(),
  movAccount: '',
  movCatIn: [],      // categorias de entrada escolhidas no filtro (vazio = todas)
  movCatOut: [],     // categorias de saída escolhidas no filtro (vazio = todas)
  movSel: new Set(), // ids dos movimentos selecionados na tabela (para mudar a categoria de vários)
  movBulkCat: '',    // categoria escolhida para os selecionados
  movSearch: '',     // texto da caixa de pesquisa dos Movimentos
  invFilter: '',
  invMode: 'all',    // Investimentos: 'all' ("Sempre") ou 'year' (os cartões e as tabelas de um ano)
  invYear: thisMonth().slice(0, 4),   // o ano escolhido nos Investimentos (AAAA)
  loanHistory: '',   // crédito mostrado no histórico de prestações
  adminUser: '',     // utilizador escolhido no filtro dos logins (separador Utilizadores)
  year: '',          // ano mostrado no Resumo do ano (vazio = o atual)
};

// ════════ LOGIN / ARRANQUE ════════
// Mostrar / esconder o ecrã de login (volta sempre ao cartão de email + password)
function showLogin(msg = '') {
  $('#login-screen').classList.remove('hidden');
  $('#login-form').classList.remove('hidden');
  $('#newpw-form').classList.add('hidden');
  $('#login-error').textContent = msg;
  $('#login-password').value = '';
}
function hideLogin() {
  $('#login-screen').classList.add('hidden');
  const email = store.get('email') || '';
  $('#user-email').textContent = email;
  $('#user-email').title = email;   // na barra lateral o email pode aparecer cortado
  $('#side-avatar').textContent = email.charAt(0).toUpperCase();
  updateAdminUi();
}
// Selo "Admin" e separador Utilizadores (cartão na página inicial e opção da barra lateral): só para contas do
// grupo admin (ver isAdmin no auth.js). Quem não é administrador e abriu o endereço #admin vai para a página inicial.
function updateAdminUi() {
  const on = isAdmin();
  $('#admin-badge').classList.toggle('hidden', !on);
  $$('[data-admin-only]').forEach(el => el.classList.toggle('hidden', !on));
  if (!on && S.tab === 'admin') goHomeNow();
}
// Bolinha de estado na barra lateral: verde (ligado à API), vermelha (erro) ou neutra
function setStatus(ok) {
  $('#status-dot').className = 'status-dot' + (ok === true ? ' ok' : ok === false ? ' err' : '');
}
// Sair: apaga os tokens, limpa os dados da memória e volta ao login
function logout() {
  revokeSession();
  store.clear();
  D = emptyData();
  setStatus(null);
  $('#daily-backup').checked = false;
  $('#daily-backup').disabled = true;
  clearAdmin();
  forgetMovView();   // quem entrar a seguir começa nos Movimentos em "Mês", sem os filtros de quem saiu
  forgetInvView();   // e nos Investimentos em "Sempre", na carteira completa
  goHomeNow();       // quem entrar a seguir começa na página inicial
  renderNetWorth();  // com os dados já vazios: tira os números, as metas e os avisos de quem saiu (cartões e barra lateral)
  updateAdminUi();   // já sem sessão: esconde o selo e o separador Utilizadores
  modal.close();
  closeStory();
  hideToast();       // uma mensagem com "Anular" de quem saiu não fica por cima do login
  showPreviousLogin(null);   // o acesso anterior era de quem saiu
  showLogin();
}
// Quando o auth.js não consegue renovar a sessão, faz logout
onSessionExpired = () => logout();

// Formulário de login: autentica no Cognito e carrega os dados
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#login-btn');
  btn.disabled = true; btn.textContent = 'A entrar…';
  $('#login-error').textContent = '';
  try {
    const challenge = await login($('#login-email').value.trim(), $('#login-password').value);
    if (challenge) return showNewPassword(challenge);   // primeiro login: escolher a password
    goHomeNow();       // depois do login entra-se sempre na página inicial
    hideLogin();
    freshLogin = true; // acabou de entrar com a password: o acesso anterior aparece numa mensagem (showPreviousLogin)
    await loadData();
  } catch (err) {
    $('#login-error').textContent = err.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Entrar';
  }
});
// ── primeiro login: aviso + escolher a password definitiva ──
// O pedido do Cognito (challenge) fica guardado aqui até se submeter o formulário
let pendingChallenge = null;
function showNewPassword(challenge) {
  pendingChallenge = challenge;
  $('#login-form').classList.add('hidden');
  $('#newpw-form').classList.remove('hidden');
  $('#newpw-error').textContent = '';
  $('#login-password').value = '';
  $('#newpw-1').focus();
}
$('#newpw-form').addEventListener('submit', async e => {
  e.preventDefault();
  const pw = $('#newpw-1').value, err = $('#newpw-error');
  const problem = passwordProblem(pw, $('#newpw-2').value);
  if (problem) return (err.textContent = problem);
  const btn = $('#newpw-btn');
  btn.disabled = true; btn.textContent = 'A guardar…';
  err.textContent = '';
  try {
    await completeNewPassword(pendingChallenge.email, pendingChallenge.session, pw);
    pendingChallenge = null;
    $('#newpw-1').value = $('#newpw-2').value = '';
    goHomeNow();
    hideLogin();
    toast('Password guardada. Bem-vindo!');
    await loadData();
  } catch (x) {
    err.textContent = x.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Guardar e entrar';
  }
});

// ── mudar a password (botão "Password" na barra lateral; só para a própria conta) ──
function passwordForm() {
  formModal({
    title: 'Mudar password',
    intro: `Conta: <b>${esc(store.get('email') || '')}</b>. A password nova tem de ter ${PASSWORD_RULES}.`,
    submitLabel: 'Mudar password',
    values: {},
    fields: [
      { name: 'old', label: 'Password atual', type: 'password', required: true, autocomplete: 'current-password' },
      { name: 'pw', label: 'Nova password', type: 'password', required: true, autocomplete: 'new-password' },
      { name: 'pw2', label: 'Repete a nova password', type: 'password', required: true, autocomplete: 'new-password' },
    ],
    onSubmit: async v => {
      const problem = passwordProblem(v.pw, v.pw2);
      if (problem) throw new Error(problem);
      if (v.pw === v.old) throw new Error('A password nova tem de ser diferente da atual');
      await changePassword(v.old, v.pw);
      toast('Password alterada');
    },
  });
}

// ── sair em todos os aparelhos (botão "Sair em todos"; globalSignOut no auth.js) ──
// Para quando ficou uma sessão aberta noutro PC (o do trabalho, um emprestado). Se o Cognito falhar, não sai de lado nenhum.
async function logoutEverywhere() {
  if (!await confirmDialog('Sair deste aparelho e de todos os outros onde tens o Ledger aberto? Nos outros, a sessão acaba '
    + 'em cerca de 1 minuto.', 'Sair em todos')) return;
  try { await globalSignOut(); }
  catch (e) {
    if (!sessionIsOver(e)) return toast(e.message, true);   // uma falha passageira: não sai de lado nenhum
    logout();                                               // a sessão já tinha acabado (por exemplo, noutro "Sair em todos")
    return toast('A sessão já tinha terminado');
  }
  logout();
  toast('Saíste em todos os aparelhos');
}

// Botões fixos da barra lateral
$('#logout-btn').addEventListener('click', logout);
$('#logout-all-btn').addEventListener('click', logoutEverywhere);
$('#export-all-btn').addEventListener('click', exportAll);
$('#password-btn').addEventListener('click', passwordForm);

// Interruptor "Backup diário": liga/desliga o email automático com os CSV (todos os dias à meia-noite,
// hora de Portugal; o envio é feito pelo backend). Se a gravação falhar, volta ao estado anterior.
// Se o email da conta ainda não puder receber os CSV (por verificar), o backend liga na mesma e devolve
// um "warning", que aparece numa janela (é longo demais para a mensagem rápida do fundo do ecrã).
$('#daily-backup').addEventListener('change', async e => {
  const box = e.target, on = box.checked;
  box.disabled = true;
  try {
    const res = await api.saveSettings({ daily_backup: on });
    if (on && res?.warning) {
      modal.open({
        title: 'Backup diário',
        body: `<div class="modal-hint" style="font-size:14px;color:var(--text)">${esc(res.warning)}</div>`,
        footer: [{ label: 'OK', cls: 'primary', onClick: () => modal.close() }],
      });
    } else {
      toast(on ? 'Backup diário ligado: vais receber os CSV por email todos os dias à meia-noite' : 'Backup diário desligado');
    }
  } catch (err) {
    box.checked = !on;
    toast(err.message, true);
  }
  box.disabled = false;
});
// Mostra no interruptor se o backup diário está ligado (fica bloqueado se não for possível saber) e o acesso anterior
async function loadSettings() {
  try {
    const s = await api.getSettings();
    $('#daily-backup').checked = s.daily_backup;
    $('#daily-backup').disabled = false;
    showPreviousLogin(s.previous_login);
  } catch {
    $('#daily-backup').disabled = true;
    freshLogin = false;
  }
}

// ── o teu acesso anterior (GET /settings: previous_login, o login antes deste, em UTC) ──
// Fica por baixo do email na barra lateral e, logo a seguir a entrar com a password (não ao recarregar a página), numa
// mensagem com "Não fui eu". Se a hora não te diz nada, alguém entrou com a tua password.
let freshLogin = false;
function showPreviousLogin(iso) {
  const label = iso ? dateTimeLabel(iso, ' às ').replace('—', '') : '';
  $('#prev-login').textContent = label ? `Acesso anterior: ${label}` : '';
  $('#prev-login').classList.toggle('hidden', !label);
  if (freshLogin && label) toast(`O teu acesso anterior foi a ${label}`, false, { label: 'Não fui eu', onClick: notMeModal });
  freshLogin = false;
}
// "Não fui eu": o que fazer, com os dois botões que resolvem (a password nova e sair de todos os aparelhos)
function notMeModal() {
  modal.open({
    title: 'Não foste tu?',
    body: `<div class="modal-hint" style="font-size:14px;color:var(--text)">Se não reconheces o acesso anterior, alguém pode ter a tua
      password. Muda-a já e depois carrega em "Sair em todos", para acabar com as sessões abertas noutros aparelhos.
      Se não consegues mudar a password, fala com o administrador.</div>`,
    footer: [
      { label: 'Fechar', onClick: () => modal.close() },
      { label: 'Sair em todos', cls: 'danger', onClick: () => { modal.close(); logoutEverywhere(); } },
      { label: 'Mudar password', cls: 'primary', onClick: () => { modal.close(); passwordForm(); } },
    ],
  });
}

// Carrega tudo da API (GET /data) para D e desenha o ecrã (e, em paralelo, as definições)
async function loadData() {
  loadSettings();
  try {
    D = { ...emptyData(), ...(await api.loadAll()) };
    setStatus(true);
    if (!movViewReady) restoreMovView();   // o que estava escolhido nos Movimentos antes do F5 (já com as contas e as categorias)
    if (!invViewReady) restoreInvView();   // e nos Investimentos
    renderAll();
  } catch (e) {
    setStatus(false);
    toast(e.message, true);
  }
}

/** Usado por todos os formulários: envia para a API, junta a resposta a D e redesenha o ecrã. */
async function saveItems(items, deletes = []) {
  const res = await api.save(items, deletes);
  applyChanges(res);
  renderAll();
  return res;
}
// Apaga um item na API e mostra quantos registos associados também foram apagados (cascata). A mensagem traz um "Anular"
// (8 s), que volta a gravar tudo o que foi apagado: o backend reaproveita os ids, por isso as ligações entre registos
// (aportes de um investimento, reembolsos de um gasto) ficam como estavam.
async function removeItem(id, done) {   // done: a mensagem, ex.: 'Conta apagada'
  const res = await api.remove(id);
  const gone = itemsWithIds(res.deleted);   // antes do applyChanges, que os tira de D
  const session = store.get('refreshToken');
  applyChanges(res);
  renderAll();
  toast(`${done}${res.deleted.length > 1 ? ` (+${res.deleted.length - 1} registos associados)` : ''}`, false,
    gone.length ? { label: 'Anular', onClick: () => restoreItems(gone, session) } : null);
}
// Volta a gravar o que foi apagado. Só na mesma sessão (session = o refresh token de quando se apagou): se entretanto saíste
// (e entrou outra conta), não faz nada. Se falhar (sem rede, ou a meio de muitos registos), a mensagem de erro traz um
// "Tentar outra vez": gravar tudo de novo é seguro, porque os ids são os mesmos.
async function restoreItems(items, session) {
  if (!session || store.get('refreshToken') !== session) return;
  try {
    await saveItems(items);
    toast(items.length === 1 ? 'Anulado: está de volta' : `Anulado: ${items.length} registos de volta`);
  } catch (e) {
    toast(`Não deu para anular: ${e.message}`, true, { label: 'Tentar outra vez', onClick: () => restoreItems(items, session) });
  }
}

// ════════ PÁGINA INICIAL E SEPARADORES ════════
// A página inicial ('home', endereço #inicio) tem um cartão por separador. A barra lateral tem a página inicial e todos
// os separadores (no telemóvel abre no ☰ do topo). O endereço guarda onde se está (#inicio, #mov, #inv, #loan,
// #prop, #year, #admin), e o "voltar" do browser / telemóvel leva de um separador à página inicial.
const TABS = { mov: 'Movimentos', inv: 'Investimentos', loan: 'Créditos', prop: 'Património', year: 'Resumo do ano', admin: 'Utilizadores' };

// A página que o endereço pede ('home' se não for um separador; #admin só para administradores)
function tabFromHash() {
  const tab = location.hash.slice(1);
  return Object.hasOwn(TABS, tab) && (tab !== 'admin' || isAdmin()) ? tab : 'home';
}
// Mostra a página escolhida e esconde as outras; na barra lateral fica destacada e, no topo do telemóvel, aparece o nome
// do separador (na página inicial, só "Ledger")
function showTab(tab) {
  $$('.tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== 'tab-' + tab));
  $$('.side-link').forEach(b => {
    b.classList.toggle('active', b.dataset.go === tab);
    if (b.dataset.go === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#mobile-title').textContent = TABS[tab] || '';
  closePeriodGrid();   // a grelha do período fica fixa no ecrã: não pode ficar por cima de outra página (ex.: no "voltar")
  closeSidebar();
}
// Muda de página e desenha-a (render = false: só muda, sem desenhar). Não mexe no endereço: ver go().
function setTab(tab, render = true) {
  const changed = tab !== S.tab;
  S.tab = tab;
  showTab(tab);
  if (changed) window.scrollTo(0, 0);
  if (render) renderAll();
}
// Vai para a página inicial ou para um separador (cartões, barra lateral e o nome Ledger).
// Da página inicial para um separador junta-se uma entrada ao histórico do browser; entre separadores só se
// troca a atual. Assim, "voltar" num separador leva sempre à página inicial, e na página inicial sai do site.
function go(tab) {
  if (tab === S.tab) return closeSidebar();
  if (tab === 'home') {
    if (history.state?.ledgerTab) return history.back();   // a entrada de baixo é a página inicial (o popstate desenha-a)
    history.replaceState(null, '', '#inicio');
  } else if (S.tab === 'home') {
    history.pushState({ ledgerTab: true }, '', '#' + tab);
  } else {
    history.replaceState({ ledgerTab: true }, '', '#' + tab);
  }
  setTab(tab);
}
// Volta já à página inicial, sem passar pelo histórico (login, logout, #admin de quem não é administrador)
function goHomeNow() {
  history.replaceState(null, '', '#inicio');
  setTab('home', false);
}
// Botões "voltar" / "avançar" do browser (e o endereço mudado à mão): fecha a janela aberta, se houver,
// e mostra a página do endereço
addEventListener('popstate', () => {
  if ($('#modal').classList.contains('open')) modal.close();
  closeStory();
  setTab(tabFromHash());
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});

// Barra lateral no telemóvel (até 960 px; no PC está sempre à vista): o ☰ do topo abre-a por cima da página. Fecha ao
// escolher uma página, ao carregar fora, com Esc, ou ao abrir o backup ou a password. As definições começam fechadas.
function closeSidebar() {
  document.body.classList.remove('menu-open');
  $('#menu-btn').setAttribute('aria-expanded', 'false');
}
$('#menu-btn').addEventListener('click', () => {
  document.body.classList.add('menu-open');
  $('#menu-btn').setAttribute('aria-expanded', 'true');
  $('#side-settings').classList.remove('open');
  $('#settings-btn').setAttribute('aria-expanded', 'false');
});
$('#side-overlay').addEventListener('click', closeSidebar);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSidebar(); });
$('#settings-btn').addEventListener('click', () => {
  const open = $('#side-settings').classList.toggle('open');
  $('#settings-btn').setAttribute('aria-expanded', String(open));
});
$('#export-all-btn').addEventListener('click', closeSidebar);
$('#password-btn').addEventListener('click', closeSidebar);

// Valores em destaque (indicadores e património líquido, também o da barra lateral no telemóvel): o CSS diminui a letra
// quando o valor não cabe na largura dele sem partir a linha, e para isso precisa de saber quantos carateres tem (--chars).
// Numa faixa de indicadores conta o valor mais comprido (posto na faixa, que o passa aos indicadores), para ficarem todos do
// mesmo tamanho. Vê sempre que o conteúdo da página ou da barra lateral muda, para valer em todo o lado sem mexer em cada sítio.
function fitValues() {
  const longest = new Map();
  for (const el of $$('.stat-value, .home-total-value, .side-total-value')) {
    const box = el.closest('.stats') || el;
    longest.set(box, Math.max(longest.get(box) || 1, el.textContent.trim().length));
  }
  longest.forEach((n, box) => box.style.setProperty('--chars', n));
}
const valuesWatch = new MutationObserver(fitValues);
for (const el of [$('.main'), $('#sidebar')]) valuesWatch.observe(el, { subtree: true, childList: true, characterData: true });

// Redesenha os números da página inicial e o separador visível (os outros são desenhados quando se abrem)
function renderAll() {
  renderNetWorth();
  if (S.tab === 'mov') renderMovements();
  if (S.tab === 'inv') renderInvestments();
  if (S.tab === 'loan') renderLoans();
  if (S.tab === 'prop') renderProperties();
  if (S.tab === 'year') renderYear();
  if (S.tab === 'admin') renderAdmin();
}

// Os números da página inicial: contas, investimentos, imóveis, dívidas e o poupado este ano (nas linhas) e património líquido,
// com as barras do que tens e do que deves. Os avisos, as metas de poupança e o gráfico da evolução só são desenhados com a
// página inicial à vista (como os gráficos dos separadores).
function renderNetWorth() {
  const nw = netWorth();
  $('#nw-accounts').textContent = eur(nw.accounts);
  $('#nw-investments').textContent = eur(nw.investments);
  $('#nw-properties').textContent = eur(nw.properties);
  $('#nw-debt').textContent = nw.debt ? '−' + eur(nw.debt) : eur(0);
  $('#nw-debt').classList.toggle('neg', nw.debt > 0);
  $('#nw-total').textContent = eur(nw.total);
  $('#nw-total').classList.toggle('neg', nw.total < 0);
  renderNetWorthBars(nw);
  // no cartão dos Movimentos: o saldo previsto no fim do mês (se for diferente do de hoje) e para quantos meses de gastos dá
  const fc = monthForecast(), em = emergencyMonths();
  const extra = [];
  if (Math.abs(fc.total - fc.balance) >= 1) extra.push(`≈ ${eurShort(fc.total)} no fim do mês`);
  if (em) extra.push(`dá para ${em.months.toFixed(1).replace('.', ',')} ${em.months >= 0.95 && em.months < 1.05 ? 'mês' : 'meses'} de gastos`);
  $('#nw-accounts-extra').textContent = extra.join(' · ');
  $('#nw-accounts-extra').title = em ? `Saldo em contas a dividir pela média dos gastos por mês dos últimos ${em.n} ${em.n === 1 ? 'mês' : 'meses'} `
    + `(${eur(em.avg)}; sem investimentos nem amortizações). A previsão está nos Movimentos.` : '';
  // no cartão do Resumo do ano: o que não se gastou este ano, até hoje (entradas − gastos, como na taxa de poupança)
  const yp = yearPeriod(thisMonth().slice(0, 4)), yt = flowTotals(periodTx(yp));
  $('#nw-year').textContent = yt.in || yt.out ? eurSigned(yt.saved) : '—';
  $('#nw-year-sub').textContent = yt.saved < 0 ? `gastaste mais do que entrou em ${yp.year}`
    : `poupado em ${yp.year}` + (yt.in > 0 ? ` · ${Math.round(yt.saved / yt.in * 100)}% do que entrou` : '');
  // os mesmos números na barra lateral do telemóvel (data-copy = o id do número na página inicial)
  $$('[data-copy]').forEach(el => { el.textContent = $('#' + el.dataset.copy).textContent; });
  if (S.tab === 'home') {
    renderStoryCard();
    // os blocos escondidos na página inicial à medida não se desenham (voltam a ser desenhados quando se mostrarem)
    const off = new Set(applyHomeLayout().blocks.filter(b => b.hidden).map(b => b.id));
    if (!off.has('alerts')) renderAlerts();
    if (!off.has('goals')) renderGoals();
    if (!off.has('chart')) renderNetWorthChart();
  }
  renderClose();   // o cartão do fecho do mês (na página inicial) e a janela dele, se estiver aberta
  renderAttention();
}

// As barras do painel do património: "Tens" (imóveis, contas e investimentos) e "Deves" (créditos), à mesma escala (as
// contas em netWorthBars, no calc.js). Cada parte cresce na proporção do valor (flex-grow) e o .nw-rest fica com o que falta
// até à escala; uma parte sem nada esconde-se. Contas com saldo negativo aparecem com "−" na legenda. No modo privado as
// barras continuam (como as percentagens): só os valores ficam escondidos.
const NW_BAR_SEGS = { prop: 'nw-seg-prop', acc: 'nw-seg-acc', inv: 'nw-seg-inv', haveRest: 'nw-have-rest', debt: 'nw-seg-debt',
  oweRest: 'nw-owe-rest' };
function renderNetWorthBars(nw) {
  const { have, grow } = netWorthBars(nw);
  for (const [k, id] of Object.entries(NW_BAR_SEGS)) {
    $('#' + id).style.flexGrow = grow[k];
    $('#' + id).classList.toggle('hidden', grow[k] <= 0);
  }
  for (const [k, v] of [['prop', nw.properties], ['acc', nw.accounts], ['inv', nw.investments]]) {
    $('#nw-leg-' + k).textContent = eur(v);
    $('#nw-leg-' + k).classList.toggle('neg', v < 0);
  }
  $('#nw-have').textContent = eur(have);
  $('#nw-have').classList.toggle('neg', have < 0);
  $('#nw-owe').textContent = eur(nw.debt);
}

// Gráfico da página inicial: o património líquido no fim de cada mês; a tooltip mostra de que é feito
// (por baixo do total, com a letra normal)
function renderNetWorthChart() {
  const s = netWorthSeries();
  const enough = s.months.length > 1;   // com um só mês ainda não há evolução para mostrar
  drawChart('chart-nw', {
    type: 'line',
    data: { labels: s.months.map(monthShort), datasets: [lineDataset('Património líquido', enough ? s.total : [], SERIES[0])] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis({ grid: { color: c => (c.tick.value === 0 ? ZERO_LINE : GRID), drawTicks: false } }) },
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: i => monthLabel(s.months[i[0].dataIndex]),
        label: c => ` Património líquido: ${eur(c.parsed.y)}`,
        afterBody: i => {
          const k = i[0].dataIndex;
          return [`Contas: ${eur(s.accounts[k])}`, `Investimentos: ${eur(s.investments[k])}`, `Imóveis: ${eur(s.properties[k])}`,
            `Créditos: ${s.debt[k] ? '−' + eur(s.debt[k]) : eur(0)}`];
        },
      } } },
    },
  }, 'O gráfico aparece quando tiveres movimentos ou investimentos em mais de um mês.');
  // os valores antigos dos imóveis são estimados (ver propertyValueAt): diz-se por baixo do gráfico
  $('#nw-chart-note').classList.toggle('hidden', !enough || !D.properties.length);
  $('#nw-growth').classList.toggle('hidden', !enough);
}

// ── de onde veio o crescimento do património (netWorthGrowth no calc.js) ──
// No Resumo do ano (também no PDF) e na janela do botão "De onde veio?" do gráfico. Do que havia no início ao que há no fim, uma
// linha por parte; as que não tiverem nada não aparecem. As partes somam a variação ao cêntimo.
function growthBlock(g, startLabel, endLabel) {
  const where = g.inInvestments ? `${eurSigned(g.inAccounts)} nas contas e ${eurSigned(g.inInvestments)} nos investimentos`
    : g.saved >= 0 ? 'o que ficou nas contas' : 'o que saiu das contas';
  const parts = [
    [g.saved, g.saved >= 0 ? 'Poupaste' : 'Usaste do que já tinhas', where + (g.amortized ? `; sem os ${eur(g.amortized)} que amortizaste, que contam na dívida` : '')],
    [g.gain, g.gain >= 0 ? 'Os investimentos renderam' : 'Os investimentos perderam', 'sem contar com o que lá puseste ou tiraste'],
    [g.debtPaid, g.debtPaid >= 0 ? 'Dívida que pagaste' : 'A dívida subiu', g.debtPaid >= 0 ? 'sem os juros' : ''],
    [g.homeGain, g.homeGain >= 0 ? 'Os imóveis valorizaram' : 'Os imóveis desvalorizaram', 'estimativa, desde o preço de compra'],
    [g.bought, 'Imóveis que compraste', 'ao preço de compra'],
    [g.newDebt, 'Créditos novos', 'o que pediste emprestado'],
    [g.catchUp, 'Dívida já paga antes', 'não é deste período: só se soube com o primeiro saldo registado', true],
  ].filter(([v]) => Math.abs(v) >= 0.005);
  const rows = parts.map(([value, name, sub, neutral]) => ({ name, sub, value, text: eurSigned(value), cls: neutral ? '' : signClass(value) }));
  const edge = (label, value) => `<div class="diff-edge"><span>${esc(label)}</span><b class="num">${eur(value)}</b></div>`;
  return `<div class="growth">${edge(startLabel, g.start)}${diffRows(rows)}${edge(endLabel, g.end)}</div>`;
}
// "O teu património cresceu 1000 € (+10%)": a frase por cima das partes (HTML; a percentagem só faz sentido a partir de um
// valor positivo)
function growthText(g) {
  if (Math.abs(g.diff) < 0.005) return 'O teu património ficou igual.';
  return `O teu património ${g.diff > 0 ? 'cresceu' : 'desceu'} <b class="${signClass(g.diff)}">${eur(Math.abs(g.diff))}</b>${
    g.start > 0 ? ` (${pct(g.diff / g.start, 0)})` : ''}.`;
}
function growthModal() {
  const s = netWorthSeries(), periods = growthPeriods(s);
  if (!periods.length) return;
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  const draw = id => {
    const p = periods.find(x => x.id === id), g = netWorthGrowth(p.from, p.to, s);
    body.innerHTML = `${periods.length > 1 ? `<div class="seg growth-seg">${periods.map(x =>
      `<button type="button" data-growth="${x.id}" class="${x.id === id ? 'active' : ''}" aria-pressed="${x.id === id}">${x.label}</button>`).join('')}</div>` : ''}
      <div class="growth-text">${growthText(g)}</div>${growthBlock(g, `Fim de ${monthLabel(p.from)}`, 'Hoje')}`;
  };
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-growth]');
    if (!b) return;
    draw(b.dataset.growth);
    $(`[data-growth="${b.dataset.growth}"]`, body).focus();   // os botões foram desenhados outra vez: o foco fica no escolhido
  });
  draw(periods[0].id);
  modal.open({ title: 'O que mudou no património', body, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
}

// ── simulador do futuro (botão "Simular o futuro" no gráfico do património; futureProjection no calc.js) ──
// Começa com os teus números (futureDefaults) e mostra quanto terás daqui a uns anos e quando chegas a um objetivo.
// Não grava nada.
function futureModal() {
  const def = futureDefaults();
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  const field = (id, label, value, hint = '') => `<div class="field"><label for="${id}">${label}</label>
    <input id="${id}" inputmode="decimal" value="${value === null ? '' : numInput(value)}">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  body.innerHTML = `
    <div class="modal-hint">Quanto podes ter daqui a uns anos se continuares a poupar. Os valores já preenchidos vêm dos teus dados e podes
      mudá-los. A rentabilidade é igual todos os anos e não há impostos: é só uma simulação, não grava nada.</div>
    <div class="field-row">
      ${field('fut-start', 'Ponto de partida (€)', def.start, 'As tuas contas e investimentos de hoje.')}
      ${field('fut-monthly', 'Poupança por mês (€)', def.monthly, def.months
        ? `O que poupaste em média nos últimos ${def.months} ${def.months === 1 ? 'mês' : 'meses'} (entradas − gastos).` : '')}
    </div>
    <div class="field-row">
      ${field('fut-ret', 'Rentabilidade (% por ano)', def.ret ?? 4, def.ret !== null ? 'A da tua carteira até hoje.'
        : 'Exemplo. Uma conta a prazo dá pouco; uma carteira de ações, mais, mas com anos maus.')}
      ${field('fut-inf', 'Inflação (% por ano)', 2, 'Para veres quanto vale em euros de hoje.')}
    </div>
    <div class="field-row">
      ${field('fut-years', 'Prazo (anos)', 10)}
      ${field('fut-target', 'Objetivo (€, opcional)', null)}
    </div>
    ${field('fut-spend', 'Gastos por mês (€, opcional)', def.spend || null, `${def.months ? `A tua média dos últimos ${def.months} ${
      def.months === 1 ? 'mês' : 'meses'}. ` : ''}Para a independência financeira: quando tiveres 25 vezes os gastos de um ano, tirar
      4% por ano chega para os pagar (a regra dos 4%).`)}
    <div class="field-row three">
      <div class="field"><label for="fut-one-kind">E se… (opcional)</label>
        <select id="fut-one-kind"><option value="-1">Compra grande (sai)</option><option value="1">Entrada pontual (entra)</option></select></div>
      ${field('fut-one', 'Valor (€)', null, 'ex.: um carro, a entrada de uma casa, uma herança.')}
      <div class="field"><label for="fut-one-when">Quando</label>
        <input id="fut-one-when" type="month" min="${addMonths(thisMonth(), 1)}" value="${addMonths(thisMonth(), 12)}"></div>
    </div>
    <div id="fut-result"></div>
    <div class="chart-box"><canvas id="chart-future"></canvas></div>`;
  const val = id => $('#' + id, body).value.trim();
  const update = () => {
    const n = id => (val(id) ? parseMoney(val(id)) : NaN);
    const p = { start: n('fut-start'), monthly: n('fut-monthly'), ret: n('fut-ret'), inflation: n('fut-inf'), years: n('fut-years'),
      target: val('fut-target') ? n('fut-target') : null, spend: val('fut-spend') ? n('fut-spend') : null };
    // "E se…": uma compra grande ou uma entrada pontual num mês (daqui a quantos meses: oneOff.month no futureProjection)
    const one = val('fut-one') ? n('fut-one') : null, oneWhen = val('fut-one-when'), oneSign = Number(val('fut-one-kind'));
    const oneMonths = /^\d{4}-\d{2}$/.test(oneWhen) ? monthsDiff(thisMonth(), oneWhen) : NaN;
    const out = $('#fut-result', body);
    const bad = [!(p.start >= 0) && 'ponto de partida', !(p.monthly >= 0) && 'poupança por mês', !(p.ret > -100 && p.ret <= 100) && 'rentabilidade',
      !(p.inflation > -100 && p.inflation <= 100) && 'inflação', !(Number.isInteger(p.years) && p.years >= 1 && p.years <= 60) && 'prazo (1 a 60 anos)',
      p.target !== null && !(p.target > 0) && 'objetivo', p.spend !== null && !(p.spend >= 0) && 'gastos por mês',
      one !== null && !(one > 0) && 'valor da compra ou entrada',
      one !== null && !(oneMonths >= 1 && oneMonths <= 1200) && 'quando (a partir do próximo mês)'].filter(Boolean);
    if (bad.length) {
      drawChart('chart-future', { type: 'line', data: { labels: [], datasets: [] } }, 'Corrige os valores acima');
      return (out.innerHTML = `<div class="form-error">Valor inválido em: ${bad.join(', ')}</div>`);
    }
    const fire = p.spend > 0 ? round2(p.spend * 12 * 25) : null;   // a regra dos 4%: 25 × os gastos de um ano
    const oneOff = one !== null ? { month: oneMonths, amount: round2(oneSign * one) } : null;
    // com o "E se…", r é a simulação com a compra ou a entrada e base a mesma sem ela (para comparar)
    const r = futureProjection({ ...p, fire, oneOff }), base = oneOff && futureProjection({ ...p, fire });
    const span = m => `${m >= 12 ? `${Math.floor(m / 12)} ${m >= 24 ? 'anos' : 'ano'}` : ''}${
      m >= 12 && m % 12 ? ' e ' : ''}${m % 12 ? `${m % 12} ${m % 12 === 1 ? 'mês' : 'meses'}` : ''}`;
    const when = m => `${monthLabel(addMonths(thisMonth(), m))} (daqui a ${span(m)})`;
    // quanto a compra (ou a entrada) atrasa ou adianta o objetivo e a independência financeira
    const moved = (a, b, what) => (a === b || a === null && b === null ? '' : b === null ? ` Sem ela, não chegavas ${what}.`
      : a === null ? ` Com ela, deixas de chegar ${what}.` : ` Chegas ${what} ${span(Math.abs(a - b))} ${a > b ? 'mais tarde' : 'mais cedo'}.`);
    const oneText = !oneOff ? '' : `<br>${oneSign < 0 ? 'Com a compra' : 'Com a entrada'} de ${eur(one)} em ${monthLabel(oneWhen)}${
      oneMonths > p.years * 12 ? ' (depois do prazo, por isso só conta para o objetivo e a independência financeira)'
        : `, daqui a ${p.years} ${p.years === 1 ? 'ano' : 'anos'} tens <b class="${signClass(r.end.value - base.end.value)}">${
          r.end.value < base.end.value ? 'menos' : 'mais'} ${eur(Math.abs(round2(r.end.value - base.end.value)))}</b>`
        + ` do que sem ela (${oneSign < 0 ? 'o que gastas e o que esse dinheiro ia render' : 'o que entra e o que rende'})`}.${
      r.short ? ` Nesse mês <b class="neg">faltam ${eur(r.short)}</b>: não tens que chegue.` : ''}${
      p.target === null ? '' : moved(r.eta, base.eta, `aos ${eur(p.target)}`)}${fire === null ? '' : moved(r.fireEta, base.fireEta, 'à independência financeira')}`;
    out.innerHTML = `<div class="preview-box">Daqui a ${p.years} ${p.years === 1 ? 'ano' : 'anos'}: <b>${eur(r.end.value)}</b>
      (em euros de hoje, ${eur(r.end.real)}): ${eur(r.end.contributed)} do que juntaste ${r.end.gain >= 0
        ? `e <b class="pos">${eur(r.end.gain)}</b> do que rendeu` : `menos <b class="neg">${eur(-r.end.gain)}</b> que se perderam`}.
      ${p.target === null ? '' : r.eta === 0 ? `<br>Já tens o objetivo de ${eur(p.target)}.`
        : r.eta === null ? `<br>Com estes valores não chegas aos ${eur(p.target)}.`
        : `<br>Chegas aos ${eur(p.target)} em <b>${when(r.eta)}</b>.`}
      ${fire === null ? '' : `<br>Independência financeira (25 × os gastos de um ano, em euros de hoje: ${eur(fire)}): ${
        r.fireEta === 0 ? '<b>já lá estás</b>.' : r.fireEta === null ? 'com estes valores não chegas lá.' : `chegas lá em <b>${when(r.fireEta)}</b>.`}`}${oneText}</div>`;
    drawChart('chart-future', {
      type: 'line',
      data: { labels: r.rows.map(x => (x.year ? `${x.year} ${x.year === 1 ? 'ano' : 'anos'}` : 'Hoje')), datasets: [
        lineDataset('Valor', r.rows.map(x => x.value), SERIES[0]),
        lineDataset('Em euros de hoje', r.rows.map(x => x.real), SERIES[2], { borderDash: [5, 4] }),
        lineDataset('Dinheiro que juntaste', r.rows.map(x => x.contributed), SERIES[1]),
        ...(oneOff ? [lineDataset(oneSign < 0 ? 'Sem a compra' : 'Sem a entrada', base.rows.map(x => x.value), SERIES[3], { borderDash: [2, 3] })] : []),
      ] },
      options: { interaction: INDEX_HOVER, scales: { x: catAxis(), y: moneyAxis() },
        plugins: { tooltip: { callbacks: { label: tooltipMoney } } } },
    }, 'Sem valores para mostrar');
  };
  body.addEventListener('input', update);
  // o gráfico fica preso ao <canvas> desta janela: ao fechar, apaga-o (da próxima vez desenha-se num <canvas> novo)
  modal.open({ title: 'Simular o futuro', body, wide: true, footer: [{ label: 'Fechar', onClick: () => modal.close() }],
    onClose: () => dropChart('chart-future') });
  update();
}

// ── simular a venda de um investimento (botão € na tabela dos investimentos; saleSimulation no calc.js) ──
// Quanto se recebe ao vender hoje, já sem o imposto sobre o ganho. Não grava nada.
function saleModal(inv) {
  if (!inv) return;
  const s = investmentSummary(inv.id);
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Quanto recebes se venderes hoje, ao valor de hoje (${eur(s.value)}). O imposto é só sobre o ganho:
      em Portugal, 28% nas ações, ETF e fundos, a não ser que englobes os rendimentos; noutros produtos pode ser diferente. É uma
      estimativa: não conta com comissões e o custo é o custo médio (depois de um resgate, o resto fica com a mesma parte do custo).
      Não grava nada.</div>
    <div class="field-row">
      <div class="field"><label for="sell-amount">Quanto vendes (€)</label><input id="sell-amount" inputmode="decimal" value="${numInput(s.value)}"></div>
      <div class="field"><label for="sell-tax">Imposto sobre o ganho (%)</label><input id="sell-tax" inputmode="decimal" value="28"></div>
    </div>
    <div id="sell-result"></div>`;
  const update = () => {
    const amount = parseMoney($('#sell-amount', body).value.trim()), tax = parseMoney($('#sell-tax', body).value.trim());
    const out = $('#sell-result', body);
    const bad = [!(amount > 0 && amount <= s.value) && `quanto vendes (até ${eur(s.value)})`, !(tax >= 0 && tax <= 100) && 'imposto (0 a 100%)'].filter(Boolean);
    if (bad.length) return (out.innerHTML = `<div class="form-error">Valor inválido em: ${bad.join(', ')}</div>`);
    const r = saleSimulation(inv.id, amount, tax);
    out.innerHTML = `<div class="preview-box">Dos <b>${eur(r.amount)}</b> que vendes, ${eur(r.cost)} são o que investiste e ${r.gain >= 0
      ? `<b class="pos">${eur(r.gain)}</b> são ganho` : `há <b class="neg">${eur(-r.gain)}</b> de perda (sem imposto)`}.<br>
      Imposto: <b>${eur(r.tax)}</b> · Recebes: <b>${eur(r.net)}</b></div>`;
  };
  body.addEventListener('input', update);
  modal.open({ title: `Simular venda · ${inv.name}`, body, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
  update();
}

// Um texto com no máximo n caracteres (com "…" se for cortado), para os selos
const shortText = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1).trimEnd() + '…' : String(s));

// ── dinheiro a receber (painel dos Movimentos; receivables no calc.js) ──
// Os gastos com uma parte a devolver ainda por receber, de todas as contas e meses. "Recebido" (markReceived) associa as
// entradas com esse dinheiro (refund_of) ou só o marca como recebido (due_paid). Com algum "De quem", junta por pessoa
// (receivablesByPerson): uma linha com o nome e o total e, por baixo, os gastos dela.
function renderReceivables() {
  const r = receivables();
  $('#due-panel').classList.toggle('hidden', !r.list.length);
  if (!r.list.length) return;
  $('#due-total').textContent = eur(r.total);
  const groups = receivablesByPerson(r), named = groups.some(g => g.person);
  const rows = list => list.map(({ t, received, left }) => `<tr>
    <td class="date">${dateLabel(t.date)}</td>
    <td>${esc(t.description) || esc(t.category)}<div class="li-sub">pagaste ${eur(t.amount)}${received ? ` · já recebeste ${eur(received)}` : ''}</div></td>
    <td class="num">${eur(left)}</td>
    <td class="actions"><button class="btn" data-due-paid="${esc(t.id)}">Recebido</button></td>
  </tr>`).join('');
  $('#due-table').innerHTML = `<table class="data"><tbody>${named ? groups.map(g => `<tr class="due-person">
    <th colspan="2" scope="rowgroup">${g.person ? esc(g.person) : 'Sem nome'}<span class="li-sub"> · ${g.list.length} ${g.list.length === 1 ? 'gasto' : 'gastos'}</span></th>
    <th class="num">${eur(g.total)}</th><th></th></tr>${rows(g.list)}`).join('') : rows(r.list)}</tbody></table>`;
}
// "Recebido": escolher a(s) entrada(s) que são esse dinheiro (refundCandidates), que deixam de contar como entradas e abatem
// ao gasto; ou "Recebi sem movimento" (em mão), que só o marca como recebido.
function markReceived(id) {
  const o = findById('transactions', id);
  if (!o) return;
  const left = round2(o.due - (refundsReceived().get(o.id) || 0)), cands = refundCandidates(id).slice(0, 30);
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:12px';
  // com o "De quem", as entradas que falam dessa pessoa vêm primeiro (refundCandidates) e levam um selo
  const person = o.due_from || '', mention = t => person && mentionsPerson(t, person);
  body.innerHTML = `<div class="modal-hint">Falta receber <b>${eur(left)}</b>${person ? ` de ${esc(person)}` : ''}, de "${esc(o.description || o.category)}" (${dateLabel(o.date)}).
      Escolhe a entrada (ou as entradas, se cada pessoa mandou a sua parte) com esse dinheiro: deixa de contar como entrada e abate
      ao gasto. O saldo da conta não muda.</div>
    ${cands.length ? `<div class="table-wrap"><table class="data"><tbody>${cands.map(t => `<tr>
      <td class="sel"><input type="checkbox" data-refund="${esc(t.id)}" aria-label="Associar a entrada de ${eur(t.amount)} de ${dateLabel(t.date)}"></td>
      <td class="date">${dateLabel(t.date)}</td><td>${esc(t.description) || esc(t.category)}${mention(t) ? ` <span class="badge due">${esc(shortText(person, 20))}</span>` : ''}<div class="li-sub">${esc(accountName(t.account_id))}</div></td>
      <td class="num pos">${eur(t.amount)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Não há entradas por associar entre 3 dias antes e 90 dias depois do gasto.</div>'}`;
  const chosen = () => $$('[data-refund]:checked', body).map(x => findById('transactions', x.dataset.refund)).filter(Boolean);
  const save = async (refunds, paid) => {
    try {
      await saveItems([...refunds.map(r => ({ ...r, kind: 'transaction', refund_of: o.id })), ...(paid ? [{ ...o, kind: 'transaction', due_paid: true }] : [])]);
      modal.close();
      toast(refunds.length ? `${refunds.length === 1 ? 'Entrada associada' : 'Entradas associadas'}` : 'Marcado como recebido');
    } catch (e) { toast(e.message, true); }
  };
  modal.open({ title: 'Recebido', body, footer: [
    { label: 'Cancelar', onClick: () => modal.close() },
    { label: 'Recebi sem movimento', onClick: () => save([], true) },
    { label: 'Associar', cls: 'primary', onClick: () => {
      const refunds = chosen();
      if (!refunds.length) return toast('Escolhe pelo menos uma entrada', true);
      save(refunds, round2(refunds.reduce((s, r) => s + r.amount, 0)) >= left);
    } },
  ] });
}

// ── diferenças com uma barra: "Porque é que este mês foi diferente?" e "De onde veio o crescimento" ──
// Cada linha: { name (HTML já escapado), sub (texto), value, text (o valor escrito), cls (pos, neg ou nada) }. A barra maior é a do
// maior valor, sem o sinal, e as outras vão à mesma escala. No modo privado as barras continuam, como nos orçamentos.
function diffRows(rows) {
  const max = Math.max(0, ...rows.map(r => Math.abs(r.value)));
  return rows.map(r => `<div class="diff-row"><div class="diff-name"><div class="li-name">${r.name}</div>${r.sub ? `<div class="li-sub">${esc(r.sub)}</div>` : ''}</div>
    <div class="progress ${r.cls}"><div style="width:${max > 0 ? Math.max(1, Math.round(Math.abs(r.value) / max * 100)) : 0}%"></div></div>
    <div class="num ${r.cls}">${r.text}</div></div>`).join('');
}

// ── porque é que o mês foi diferente (painel dos Movimentos, só num mês; monthReasons no calc.js) ──
// As categorias que explicam a diferença dos cartões para a média, com os mesmos filtros. Num mês normal não aparece.
function renderReasons(filters) {
  const r = S.movMode === 'month' ? monthReasons(S.movAnchor, filters) : null;
  $('#why-panel').classList.toggle('hidden', !r);
  if (!r) return;
  const name = MONTHS_PT[Number(r.month.slice(5)) - 1] + (r.month.slice(0, 4) === thisMonth().slice(0, 4) ? '' : ` de ${r.month.slice(0, 4)}`);
  $('#why-title').textContent = r.day ? 'Porque é que este mês está a ser diferente?' : `Porque é que ${name} foi diferente?`;
  const filtered = filters.account || filters.catIn.length || filters.catOut.length || filters.text.trim();
  $('#why-sub').textContent = `face à média dos ${r.months} meses anteriores` + (r.day ? `, até ao dia ${r.day}` : '')
    + (r.later ? ', sem o que já registaste para os próximos dias' : '') + (filtered ? ' · com os filtros escolhidos' : '');
  // nos gastos, subir é mau (vermelho); nas entradas, é bom (verde), como nos cartões
  const side = (x, dir, verb) => {
    if (!x) return '';
    const cls = v => signClass(dir === 'out' ? -v : v);
    const rows = x.rows.map(c => ({ name: c.category === null ? 'Transferências entre contas' : catLink(c.category, dir, r.month),
      sub: `${eurShort(c.amount)} · média ${eurShort(c.avg)}`, value: c.diff, text: eurSignedShort(c.diff), cls: cls(c.diff) }));
    if (x.rest && Math.abs(x.rest.diff) >= 1) rows.push({ name: x.rest.count === 1 ? 'Outra categoria' : `Outras ${x.rest.count} categorias`, sub: '',
      value: x.rest.diff, text: eurSignedShort(x.rest.diff), cls: cls(x.rest.diff) });
    return `<div><div class="why-head">${verb} <b class="${cls(x.diff)}">${x.diff > 0 ? 'mais' : 'menos'} ${eurShort(Math.abs(x.diff))}</b> do que a média</div>
      ${diffRows(rows)}</div>`;
  };
  $('#why-body').innerHTML = side(r.out, 'out', 'Gastaste') + side(r.in, 'in', 'Entrou');
}

// ── previsão para o fim do mês (painel dos Movimentos; monthForecast no calc.js) ──
// Só no mês atual, com a conta escolhida no filtro (ou todas). As entradas e saídas habituais que ainda faltam vêm por nome;
// os gastos do dia a dia são a média dos últimos meses menos o que já se gastou este mês.
function renderForecast() {
  // numa conta fechada não há futuro a prever (sem movimentos novos)
  const show = S.movMode === 'month' && S.movAnchor === thisMonth() && !findById('accounts', S.movAccount)?.archived;
  const f = show && monthForecast(S.movAccount);
  const visible = f && (f.scheduled || f.incoming.length || f.outgoing.length || f.daily);
  $('#forecast-panel').classList.toggle('hidden', !visible);
  if (!visible) return;
  const list = items => items.map(x => `${esc(x.description)} <b>${eur(x.amount)}</b>`).join(' · ');
  $('#forecast-sub').textContent = `${S.movAccount ? accountName(S.movAccount) : 'todas as contas'} · a ${dateLabel(f.end)}, se tudo correr como costuma`;
  $('#forecast-total').innerHTML = `<span class="${f.total < 0 ? 'neg' : ''}">${eur(f.total)}</span>`;
  $('#forecast-body').innerHTML = [
    `<div class="forecast-row"><span>Saldo hoje</span><b>${eur(f.balance)}</b></div>`,
    f.scheduled ? `<div class="forecast-row"><span>Já registado para o resto do mês</span><b class="${signClass(f.scheduled)}">${eurSigned(f.scheduled)}</b></div>` : '',
    f.incoming.length ? `<div class="forecast-row"><span>Entradas habituais por chegar: ${list(f.incoming)}</span>
      <b class="pos">${eurSigned(f.incoming.reduce((s2, x) => s2 + x.amount, 0))}</b></div>` : '',
    f.outgoing.length ? `<div class="forecast-row"><span>Saídas habituais por sair: ${list(f.outgoing)}</span>
      <b class="neg">${eurSigned(-f.outgoing.reduce((s2, x) => s2 + x.amount, 0))}</b></div>` : '',
    f.daily ? `<div class="forecast-row"><span>Gastos do dia a dia que ainda faltam (média dos últimos meses menos o que já gastaste)</span>
      <b class="neg">${eurSigned(-f.daily)}</b></div>` : '',
  ].join('');
}

// ── avisos (painel "A ver" da página inicial; homeAlerts no calc.js) ──
// O que precisa de atenção, cada um com um botão para o resolver e ✕ para o dispensar. Um aviso dispensado fica guardado
// neste aparelho (localStorage "ledger.dismissed", os últimos 100) e só volta se mudar (ex.: no mês seguinte). Sem avisos,
// o painel não aparece.
const DISMISSED_KEY = 'ledger.dismissed';
function dismissedAlerts() {
  try { const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function rememberDismissed(id) {
  try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissedAlerts().filter(x => x !== id), id].slice(-100))); } catch { /* sem armazenamento */ }
}
function dismissAlert(id) {
  rememberDismissed(id);
  renderAlerts();
  renderAttention();
}
// O número de coisas por ver na página inicial (homeAttention no calc.js), ao lado do "Início" na barra lateral e no ☰ do
// telemóvel. Sem nada por ver, não aparece. O número está escondido dos leitores de ecrã: eles leem-no no nome do botão.
function renderAttention() {
  const n = homeAttention(dismissedAlerts()).total, what = `${n} ${n === 1 ? 'coisa' : 'coisas'} por ver no Início`;
  for (const id of ['#home-badge', '#menu-badge']) {
    $(id).textContent = n > 99 ? '99+' : String(n);
    $(id).classList.toggle('hidden', !n);
  }
  $('#home-badge').title = n ? what : '';
  if (n) $('#side-home').setAttribute('aria-label', `Início, ${what.replace(' no Início', '')}`);
  else $('#side-home').removeAttribute('aria-label');
  $('#menu-btn').setAttribute('aria-label', n ? `Abrir o menu (${what})` : 'Abrir o menu');
}
function renderAlerts() {
  const hidden = new Set(dismissedAlerts());
  const alerts = homeAlerts().filter(a => !hidden.has(a.id));
  $('#alerts-panel').classList.toggle('hidden', !alerts.length);
  $('#alerts').innerHTML = alerts.map(a => `<div class="alert ${a.level}">
    <span class="alert-dot" aria-hidden="true"></span><span class="alert-text">${esc(a.text)}</span>
    <span class="alert-actions"><button class="btn" data-alert-act="${esc(a.action.type)}" data-alert-arg="${esc(a.action.arg)}">${esc(a.action.label)}</button>
      <button class="icon-btn" data-alert-dismiss="${esc(a.id)}" aria-label="Dispensar este aviso" title="Dispensar (volta se mudar)">✕</button></span>
  </div>`).join('');
}
// O botão de cada aviso: abre o que resolve o aviso
function alertAction(type, arg) {
  if (type === 'inv-month') return investmentMonthGrid();
  if (type === 'loan-month') return loanMonthGrid();
  if (type === 'mov') return go('mov');
  if (type === 'inv') return go('inv');
  if (type === 'loan') return go('loan');
  if (type === 'recurring') { go('mov'); return recurringModal(); }
  if (type === 'goals') return $('#goals').closest('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const goal = findById('goals', arg);
  if (goal && type === 'goal-edit') return goalForm(goal);
  if (goal && type === 'goal-monthly') return reserveMonthly(goal);
}

// ── página inicial à medida (homeLayout no calc.js; janela "Personalizar a página inicial") ──
// Põe os blocos e os cartões pela ordem escolhida e esconde os escondidos (classe layout-off, à parte do hidden que cada bloco
// tem quando não há nada para mostrar). Os blocos ficam antes do botão "Personalizar". Os cartões estão em dois grupos: as 4
// linhas dos separadores num painel e, por baixo, o Resumo do ano antes do Utilizadores (sempre no fim); a ordem escolhida vale
// dentro de cada grupo. Só mexe na ordem se ela mudou: mudar um gráfico de sítio sem precisar fazia-o piscar.
function applyHomeLayout() {
  const lay = homeLayout(), home = $('#tab-home'), rows = $('.home-rows', home), links = $('.home-links', home);
  const place = (items, attr, parent, before) => {
    const els = items.map(x => $(`[${attr}="${x.id}"]`, parent));
    items.forEach((x, i) => els[i].classList.toggle('layout-off', x.hidden));
    const now = $$(`[${attr}]`, parent);
    if (els.some((el, i) => now[i] !== el)) for (const el of els) parent.insertBefore(el, before);
  };
  const inGroup = group => lay.cards.filter(c => $(`[data-home-card="${c.id}"]`, group));
  place(lay.blocks, 'data-home-block', home, $('#home-edit'));
  place(inGroup(rows), 'data-home-card', rows, null);
  place(inGroup(links), 'data-home-card', links, $('.home-card-admin', links));
  return lay;
}
// A janela "Personalizar a página inicial": uma caixa para mostrar ou esconder cada bloco e cada cartão e ↑ ↓ para os mudar de
// sítio. Grava o registo LAYOUT_home (igual em todos os aparelhos); "Repor" apaga-o e volta à ordem de origem.
function homeLayoutModal() {
  const lay = homeLayout();
  // Os cartões em dois grupos, como na página (applyHomeLayout): as linhas dos separadores e, por baixo, os que têm below (o
  // Resumo do ano). As ↑ ↓ só mudam um cartão de sítio dentro do grupo dele: entre grupos não mudava nada à vista.
  const lists = { blocks: lay.blocks, cards: [...lay.cards.filter(c => !c.below), ...lay.cards.filter(c => c.below)] };
  const sameGroup = (list, i, j) => j >= 0 && j < list.length && !list[i].below === !list[j].below;
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  const row = (key, x, i) => `
    <div class="layout-row">
      <label class="layout-show"><input type="checkbox" data-lay-show="${key}" data-lay-i="${i}"${x.hidden ? '' : ' checked'}> ${esc(x.label)}</label>
      <button class="icon-btn" type="button" data-lay-key="${key}" data-lay-i="${i}" data-lay-move="-1" aria-label="Subir: ${esc(x.label)}"${sameGroup(lists[key], i, i - 1) ? '' : ' disabled'}>↑</button>
      <button class="icon-btn" type="button" data-lay-key="${key}" data-lay-i="${i}" data-lay-move="1" aria-label="Descer: ${esc(x.label)}"${sameGroup(lists[key], i, i + 1) ? '' : ' disabled'}>↓</button>
    </div>`;
  const group = (key, title, keep = () => true) => `<div class="layout-group"><div class="layout-title">${title}</div>${
    lists[key].map((x, i) => (keep(x) ? row(key, x, i) : '')).join('')}</div>`;
  const draw = () => {
    body.innerHTML = `<div class="modal-hint">Escolhe o que aparece na página inicial e por que ordem (↑ ↓). O património líquido fica sempre
      no topo e o Resumo do ano e o separador Utilizadores, se o tiveres, por baixo dos outros cartões. Fica guardado na tua conta, igual em todos os aparelhos.</div>
      ${group('blocks', 'Blocos')}${group('cards', 'Cartões dos separadores', x => !x.below)}${group('cards', 'Por baixo dos cartões', x => x.below)}`;
  };
  body.addEventListener('change', e => {
    const box = e.target.closest('[data-lay-show]');
    if (box) lists[box.dataset.layShow][Number(box.dataset.layI)].hidden = !box.checked;
  });
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-lay-move]');
    if (!b) return;
    const { layKey: key, layMove: move } = b.dataset, list = lists[key], i = Number(b.dataset.layI), j = i + Number(move);
    if (!sameGroup(list, i, j)) return;
    [list[i], list[j]] = [list[j], list[i]];
    draw();
    // o foco segue o que se mudou de sítio, para se poder carregar outra vez (também só com o teclado)
    $(`[data-lay-key="${key}"][data-lay-i="${j}"][data-lay-move="${move}"]:not(:disabled)`, body)?.focus();
  });
  draw();
  const save = async (items, deletes, done) => {
    try { await saveItems(items, deletes); modal.close(); toast(done); } catch (e) { toast(e.message, true); }
  };
  modal.open({ title: 'Personalizar a página inicial', body, footer: [
    ...(D.layouts.length ? [{ label: 'Repor', style: 'margin-right:auto',
      onClick: () => save([], D.layouts.map(x => x.id), 'A página inicial voltou à ordem de origem') }] : []),
    { label: 'Cancelar', onClick: () => modal.close() },
    { label: 'Guardar', cls: 'primary', onClick: () => save([homeLayoutItem(lists)], [], 'Página inicial guardada') },
  ] });
}

// ── fecho do mês (cartão da página inicial e janela do "Fecho do mês" nas ações dos Movimentos; monthClose no calc.js) ──
// No início de cada mês, o que falta para dar por fechado o mês que acabou: marcar as contas com o extrato importado e o saldo
// conferido, os valores dos investimentos e os saldos dos créditos, o "a receber" e os movimentos em "Outros"; e o resumo do mês.
// O cartão aparece desde o dia 1 até se carregar em "Fechar <mês>" (o registo MCL_<mês> fica com closed); a janela abre qualquer
// mês que já acabou (o escolhido nos Movimentos ou o anterior) e reabre um mês fechado.
const CLOSE_STEP = {
  accounts: 'Extratos importados e saldos conferidos', investments: 'Valor dos investimentos no fim do mês',
  loans: 'Saldo dos créditos no fim do mês', receivables: 'A receber', others: 'Movimentos em "Outros"',
};
function closeHtml(c, summaryOpen = false) {
  const name = MONTHS_PT[Number(c.month.slice(5)) - 1], s = c.summary;
  const step = (key, text, actions = '') => {
    const st = c.steps.find(x => x.key === key);
    if (!st) return '';
    return `<div class="close-step${st.done ? ' done' : ''}">
      <span class="close-ico" aria-label="${st.done ? 'Feito' : 'Por fazer'}">${st.done ? '✓' : '•'}</span>
      <div class="close-main"><div class="close-name">${CLOSE_STEP[key]}</div><div class="close-text">${text}</div></div>
      ${actions && !st.done ? `<div class="close-actions">${actions}</div>` : ''}</div>`;
  };
  const lastOf = x => `${esc(x.name)} (${x.last ? `último: ${monthLabel(x.last)}` : 'nenhum'})`;
  const accounts = `Marca cada conta depois de importares o extrato de ${name} e de o saldo no fim do mês bater com o do banco.
    <div class="close-accounts">${c.accounts.map(a => `<div class="close-acc">
      <label><input type="checkbox" data-close-acc="${esc(a.id)}" data-close-month="${c.month}"${a.ok ? ' checked' : ''}> ${esc(a.name)}</label>
      <span class="li-sub">${a.last ? `último movimento a ${dateLabel(a.last)}` : 'sem movimentos'}</span>
      <button class="btn" data-close-check="${esc(a.id)}" data-close-month="${c.month}">Conferir</button></div>`).join('')}</div>`;
  const due = c.receivables.list;
  const avg = s.avgOut > 0 ? Math.round((s.out - s.avgOut) / s.avgOut * 100) : null;
  const lines = [
    avg !== null && `Gastaste <b>${Math.abs(avg)}% ${avg >= 0 ? 'acima' : 'abaixo'}</b> da média dos meses anteriores (${eur(s.avgOut)}/mês).`,
    s.top.length && `Onde gastaste mais: ${s.top.map(([cat, v]) => `${esc(cat)} <b>${eur(v)}</b>`).join(' · ')}.`,
    s.unusual.length && `Fora do normal: ${s.unusual.map(x => `${esc(x.category)} <b>${eur(x.spent)}</b>`).join(' · ')}.`,
    s.over.length && `Orçamentos passados: ${s.over.map(b => `${esc(b.category)} <b>${eur(-b.left)}</b> acima`).join(' · ')}.`,
  ].filter(Boolean);
  return `${step('accounts', accounts, '<button class="btn" data-action="import" data-format="mov"><svg class="ico" aria-hidden="true"><use href="#i-upload"/></svg>Importar</button>')}
    ${step('investments', c.investments.length ? `Sem o valor de ${name}: ${c.investments.map(lastOf).join(', ')}.` : `Todos têm o valor de ${name}.`,
      '<button class="btn" data-action="inv-month">Atualizar mês</button>')}
    ${step('loans', c.loans.length ? `Sem o saldo de ${name}: ${c.loans.map(lastOf).join(', ')}.` : `Todos têm o saldo de ${name}.`,
      '<button class="btn" data-action="loan-month">Atualizar mês</button>')}
    ${step('receivables', due.length ? `${due.length} ${due.length === 1 ? 'gasto' : 'gastos'} com <b>${eur(c.receivables.total)}</b> por receber
      (o mais antigo de ${dateLabel(due[0].t.date)}). Marca o que já recebeste.` : `Nada por receber de gastos até ao fim de ${name}.`,
      '<button class="btn" data-action="close-due">Ver</button>')}
    ${step('others', c.others ? `${c.others} ${c.others === 1 ? 'movimento' : 'movimentos'} de ${name} na categoria "Outros": dá-lhes a
      categoria certa (a sugestão das categorias aprende com isso).` : `Todos os movimentos de ${name} têm uma categoria.`,
      `<button class="btn" data-action="close-others" data-close-month="${c.month}">Ver</button>`)}
    <details class="close-summary"${summaryOpen ? ' open' : ''}><summary>Resumo de ${monthLabel(c.month)}</summary>
      ${s.in || s.out ? `<div class="close-nums">
        <div><span class="li-sub">Entradas</span><b class="pos">${eur(s.in)}</b></div>
        <div><span class="li-sub">Gastos</span><b class="neg">${eur(s.out)}</b></div>
        <div><span class="li-sub">Poupança</span><b class="${signClass(s.saved)}">${eurSigned(s.saved)}</b></div>
        <div><span class="li-sub">Taxa de poupança</span><b>${s.rate === null ? '—' : `${Math.round(s.rate * 100)}%`}</b></div></div>
        ${lines.map(l => `<div class="close-line">${l}</div>`).join('')}` : `<div class="close-line">Sem entradas nem gastos em ${name}.</div>`}
    </details>
    <div class="close-foot">${c.closed ? `<span class="pos">Mês fechado ✓</span>
      <button class="btn" data-action="close-reopen" data-close-month="${c.month}">Reabrir</button>`
      : `<button class="btn primary" data-action="close-month" data-close-month="${c.month}">Fechar ${name}</button>`}</div>`;
}
// Redesenha o cartão da página inicial (só com ela à vista e o bloco por esconder) e a janela, se estiver aberta. O resumo
// fica aberto ou fechado como estava.
function renderClose() {
  const panel = $('#close-panel');
  if (S.tab === 'home' && !panel.classList.contains('layout-off')) {
    const c = monthClose();
    panel.classList.toggle('hidden', !c.show);
    if (c.show) {
      const open = !!$('#close-body details[open]');
      $('#close-title').textContent = `Fecho de ${monthLabel(c.month)}`;
      $('#close-sub').textContent = `${c.done} de ${c.steps.length} ${c.steps.length === 1 ? 'feito' : 'feitos'}`;
      $('#close-body').innerHTML = `<div class="close-progress"><div class="progress goal-bar ${c.done === c.steps.length ? 'done' : 'behind'}"
        role="progressbar" aria-label="Fecho de ${monthLabel(c.month)}" aria-valuenow="${c.done}" aria-valuemin="0" aria-valuemax="${c.steps.length}">
        <div style="width:${c.steps.length ? c.done / c.steps.length * 100 : 0}%"></div></div></div>${closeHtml(c, open)}`;
    }
  }
  const box = $('#modal.open [data-close-modal]');
  if (box) box.innerHTML = closeHtml(monthClose(box.dataset.closeModal), !!$('details[open]', box));
}
// A janela "Fecho do mês" (nas ações dos Movimentos): o mês escolhido, se for um mês que já acabou, ou o anterior ao atual
function closeModal(month = S.movMode === 'month' && S.movAnchor < thisMonth() ? S.movAnchor : closeMonth()) {
  const body = document.createElement('div');
  body.dataset.closeModal = month;
  body.innerHTML = closeHtml(monthClose(month), true);
  modal.open({ title: `Fecho de ${monthLabel(month)}`, body, wide: true });
}
// Marcar / desmarcar uma conta como conferida: grava todas as caixas dessa lista (as do ecrã, que já têm os cliques que ainda
// estão a ser gravados). Se falhar, a lista volta ao que está gravado.
async function toggleCloseAccount(box) {
  const ok = $$('[data-close-acc]', box.closest('.close-accounts')).filter(x => x.checked).map(x => x.dataset.closeAcc);
  try { await saveItems([monthCloseItem(box.dataset.closeMonth, { accountsOk: ok })]); }
  catch (e) { toast(e.message, true); renderClose(); }
}
// Fechar (ou reabrir) um mês. Com coisas por fazer, pergunta primeiro; a pergunta toma o lugar da janela do fecho, que depois
// volta a abrir, já com o mês fechado.
async function setMonthClosed(month, closed) {
  const c = monthClose(month), left = c.steps.length - c.done, inModal = !!$('#modal.open [data-close-modal]');
  if (closed && left && !await confirmDialog(`Ainda ${left === 1 ? 'falta 1 coisa' : `faltam ${left} coisas`} na lista de
    ${monthLabel(month)}. Fechar o mês na mesma?`, 'Fechar o mês')) return;
  try {
    await saveItems([monthCloseItem(month, { closed })]);
    toast(`Mês de ${monthLabel(month)} ${closed ? 'fechado' : 'reaberto'}`);
    if (inModal && !$('#modal.open [data-close-modal]')) closeModal(month);
  } catch (e) { toast(e.message, true); }
}
// "Ver" do "a receber": o painel dos Movimentos
function showReceivables() {
  modal.close();
  go('mov');
  $('#due-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// "Ver" dos "Outros": os Movimentos desse mês só com a categoria "Outros" (entradas e saídas)
function showOthers(month) { openMovements({ movMode: 'month', movAnchor: month, movCatIn: ['Outros'], movCatOut: ['Outros'] }); }
// Abre os Movimentos na tabela, em todas as contas e sem pesquisa, com o período e as categorias dados (view: o que muda no S)
function openMovements(view) {
  Object.assign(S, { movAccount: '', movCatIn: [], movCatOut: [], movSearch: '' }, view);
  $$('#mov-period-mode button').forEach(x => x.classList.toggle('active', x.dataset.mode === S.movMode));
  $('#mov-search').value = '';
  modal.close();
  if (S.tab === 'mov') renderMovements(); else go('mov');
  $('#mov-table').closest('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── metas de poupança (painel da página inicial; goalStatus e reserveSources no calc.js) ──
// Cada meta: quanto já há e quanto falta, com uma barra, e a que ritmo se lá chega. Com prazo, quanto é preciso por mês
// e a barra fica verde se o ritmo chega, laranja se não chega e vermelha se o prazo passou. Por cima, quanto ainda está
// livre nas contas e investimentos onde há reservas (o aviso de se ter reservado mais do que lá há está no painel "A ver").
function renderGoals() {
  const goals = goalsStatus(), sources = reserveSources();
  $('#goals').innerHTML = goals.length ? `
    ${sources.length ? `<div class="goal-free">Livre para reservar: ${sources.map(x =>
      `${esc(x.name)} <b class="${x.free < 0 ? 'neg' : ''}">${x.free < 0 ? '−' + eur(-x.free) : eur(x.free)}</b>`).join(' · ')}</div>` : ''}
    <div class="goal-list">${goals.map(goalHtml).join('')}</div>`
    : `<div class="empty">Ainda não tens metas de poupança.<br>Uma meta é um valor que queres juntar (fundo de emergência, entrada da casa,
        férias…), com ou sem prazo. Vais reservando para ela partes da tua poupança, sem precisares de uma conta só para isso.<br>
        <button class="btn primary" data-action="goal-new">+ Meta</button></div>`;
}

function goalHtml(g) {
  const reserve = g.source === 'reserve';
  const what = !reserve ? 'Património líquido'
    : (g.sources.length ? 'Reservado em ' + g.sources.map(x => `${x.name} (${eurShort(x.amount)})`).join(', ') : 'Ainda sem reservas')
      + (g.monthly ? ` · ${eurShort(g.monthly)}/mês planeados` : '');
  const months = `${g.rateMonths} ${g.rateMonths === 1 ? 'mês' : 'meses'}`;
  const rate = g.rate === null ? '' : `${eurSignedShort(g.rate)}/mês`;
  let plan = '', pace = '';
  if (g.done) {
    plan = '<span class="pos">Meta atingida ✓</span>';
  } else {
    if (g.deadline) {
      plan = g.monthsLeft < 0 ? `<span class="neg">O prazo acabou em ${monthLabel(g.deadline)}.</span>`
        : g.monthsLeft === 0 ? `O prazo é este mês: faltam ${eurShort(g.left)}.`
        : `Precisas de juntar <b>${eurShort(g.perMonth)}/mês</b> até ${monthLabel(g.deadline)}.`;
    }
    const cls = { ok: 'pos', behind: 'warn', late: 'neg' }[g.state] || '';
    pace = g.fromPlan ? `<span class="${cls}">Com os ${eurShort(g.monthly)}/mês planeados ${g.far ? 'demoras mais de 50 anos' : `chegas lá em ${monthLabel(g.eta)}`}.</span>`
      : g.rate === null ? (reserve && !g.sources.length ? 'Carrega em "+ Reservar" para pores dinheiro de parte para esta meta.'
        : 'Ainda não há um mês completo para saber a que ritmo estás a juntar.')
      : g.rate <= 0 ? `<span class="${g.deadline ? 'neg' : ''}">Nos últimos ${months} ${reserve ? 'não reservaste nada' : 'o valor não subiu'} (${rate}).</span>`
      : g.far ? `<span class="${cls}">Ao ritmo atual (${rate}) demoras mais de 50 anos.</span>`
      : `<span class="${cls}">Ao ritmo atual (${rate}) chegas lá em ${monthLabel(g.eta)}.</span>`;
  }
  const title = g.rate === null ? '' : `Ritmo: quanto ${reserve ? 'reservaste' : 'o património líquido subiu'} por mês, em média, nos últimos ${months} completos (o mês atual ainda não conta)`;
  return `<div class="goal">
    <div class="goal-top"><span class="li-name">${esc(g.name)}</span>
      <button class="icon-btn" data-edit-goal="${esc(g.id)}" aria-label="Editar meta">✎</button></div>
    <div class="li-sub">${esc(what)}${g.deadline ? ` · até ${monthLabel(g.deadline)}` : ''}</div>
    <div class="goal-nums">${eur(g.current)} de ${eur(g.target)}</div>
    <div class="progress goal-bar ${g.state}" role="progressbar" aria-label="${esc(g.name)}" aria-valuenow="${Math.round(g.ratio * 100)}"
      aria-valuemin="0" aria-valuemax="100"><div style="width:${g.ratio * 100}%"></div></div>
    <div class="progress-label"><span>${Math.round(g.ratio * 100)}%</span><span>${g.done ? '' : `faltam ${eur(g.left)}`}</span></div>
    ${plan ? `<div class="goal-text">${plan}</div>` : ''}
    ${pace ? `<div class="goal-text"${title ? ` title="${esc(title)}"` : ''}>${pace}</div>` : ''}
    ${reserve ? `<div class="goal-actions"><button class="btn" data-goal-reserve="${esc(g.id)}">+ Reservar / tirar</button></div>` : ''}
  </div>`;
}

// Sugestão para o valor de um fundo de emergência: 3 a 6 meses dos gastos médios (emergencyMonths)
function emergencyHint() {
  const em = emergencyMonths();
  return em ? `Para um fundo de emergência costuma juntar-se 3 a 6 meses de gastos: com os teus (~${eurShort(em.avg)}/mês), `
    + `${eurShort(em.avg * 3)} a ${eurShort(em.avg * 6)}.` : '';
}

// Formulário de uma meta de poupança (criar / editar / apagar). Uma meta que já tem reservas não pode passar para o
// património líquido (as reservas ficavam a ocupar dinheiro sem se verem): primeiro tiram-se.
function goalForm(goal = null) {
  const hasReservations = !!goal && D.reservations.some(r => r.goal_id === goal.id);
  const reserving = v => hasReservations || v.source === 'reserve';
  const sourceOptions = reserveSources(true).map(x => ({ value: x.id, label: x.name }));
  formModal({
    title: goal ? 'Editar meta' : 'Nova meta de poupança',
    values: goal ? { ...goal, deadline: goal.deadline || '', source: goal.source === 'networth' ? 'networth' : 'reserve',
      monthly: goal.monthly ?? '', monthly_source: goal.monthly_source || sourceOptions[0]?.value || '' }
      : { source: 'reserve', monthly_source: sourceOptions[0]?.value || '' },
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: Fundo de emergência, Entrada da casa' },
      { name: 'target', label: 'Valor a juntar (€)', type: 'money', required: true, positive: true, half: true,
        hint: emergencyHint() },
      { name: 'deadline', label: 'Até', type: 'month', half: true, hint: 'O mês em que queres lá chegar.' },
      { name: 'source', label: 'Como se junta', type: 'seg', required: true, showIf: () => !hasReservations, options: [
        { value: 'reserve', label: 'Com reservas' }, { value: 'networth', label: 'Património líquido' }] },
      { name: 'monthly', label: 'Reservar por mês (€)', type: 'money', positive: true, half: true, showIf: reserving,
        hint: 'No início de cada mês, a página inicial pergunta se queres fazer esta reserva.' },
      { name: 'monthly_source', label: 'De onde', type: 'select', options: sourceOptions, half: true,
        showIf: v => reserving(v) && String(v.monthly ?? '').trim() !== '' },
    ],
    intro: hasReservations ? 'Esta meta já tem reservas. Para a passares a acompanhar o património líquido, tira-as primeiro.'
      : goal ? '' : 'Com reservas, pões de parte para a meta partes do saldo das tuas contas ou investimentos (em "+ Reservar / tirar"),'
      + ' sem precisares de uma conta só para ela. Com o património líquido, a meta acompanha o total da página inicial'
      + ' (ex.: "chegar aos 100 mil").',
    onSubmit: async v => {
      if (v.deadline && !/^\d{4}-\d{2}$/.test(v.deadline)) throw new Error('"Até" tem de ser um mês (AAAA-MM)');
      const source = hasReservations ? 'reserve' : v.source;
      if (source === 'reserve' && v.monthly && !v.monthly_source) throw new Error('Escolhe de onde vêm as reservas mensais');
      await saveItems([{ kind: 'goal', id: goal?.id, name: v.name, target: v.target, deadline: v.deadline || '', source,
        ...(source === 'reserve' && v.monthly ? { monthly: v.monthly, monthly_source: v.monthly_source } : {}) }]);
      toast(goal ? 'Meta atualizada' : 'Meta criada');
    },
    danger: goal && { label: 'Apagar meta', onClick: async () => {
      if (await confirmDialog(`Apagar a meta <b>${esc(goal.name)}</b>? As reservas dela também são apagadas e esse dinheiro fica livre.`
        + ' As contas e os investimentos não mudam.')) {
        try { await removeItem(goal.id, 'Meta apagada'); } catch (e) { toast(e.message, true); }
      }
    } },
  });
}

// Reservar dinheiro para uma meta (de uma conta ou investimento, até ao que lá está livre) ou tirá-lo (até ao que a meta lá
// tem). Por baixo, as últimas reservas da meta, com ✕ para apagar uma que esteja errada.
function reserveModal(goal) {
  const g = goalStatus(goal);
  const all = reserveSources(true);
  const reservedHere = id => reservedTotal({ goalId: goal.id, sourceId: id });
  const optionsFor = move => (move === 'release' ? all.filter(x => reservedHere(x.id) > 0) : all).map(x => ({ value: x.id,
    label: `${x.name} · ${move === 'release' ? `${eur(reservedHere(x.id))} reservados aqui` : `livre ${eur(x.free)}`}` }));
  // por omissão, a conta onde a meta tem mais reservado; senão, a que tem mais dinheiro livre
  const preferred = (g.sources[0] && all.find(x => x.id === g.sources[0].id)) || [...all].sort((a, b) => b.free - a.free)[0];
  const history = D.reservations.filter(r => r.goal_id === goal.id).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const list = history.length ? `<div class="res-list">${history.slice(0, 5).map(r => `<div class="res-row">
      <span class="date">${dateLabel(r.date)}</span><span>${esc(sourceName(r.source_id))}</span>
      <span class="num ${r.move === 'reserve' ? 'pos' : 'neg'}">${r.move === 'reserve' ? '+' : '−'}${eur(r.amount)}</span>
      <button type="button" class="icon-btn del" data-del-gres="${esc(r.id)}" aria-label="Apagar esta reserva">✕</button></div>`).join('')}
      ${history.length > 5 ? `<div class="li-sub">e mais ${history.length - 5} anteriores</div>` : ''}</div>` : '';
  formModal({
    title: `Reservas · ${goal.name}`,
    intro: `Reservado: <b>${eur(g.current)}</b> de ${eur(g.target)}. O dinheiro fica na conta: só passa a ter destino.${list}`,
    values: { move: 'reserve', date: todayISO(), source_id: preferred?.id || '' },
    submitLabel: 'Guardar',
    fields: [
      { name: 'move', label: 'O que fazer', type: 'seg', required: true, options: [{ value: 'reserve', label: 'Reservar' }, { value: 'release', label: 'Tirar' }],
        onChange: (move, state, api2) => api2.setOptions('source_id', optionsFor(move)) },
      { name: 'amount', label: 'Valor (€)', type: 'money', required: true, positive: true, half: true },
      { name: 'date', label: 'Data', type: 'date', required: true, half: true },
      { name: 'source_id', label: 'Onde', type: 'select', required: true, options: optionsFor('reserve'),
        hint: all.length ? 'Livre = saldo de hoje menos o que as metas já lá têm reservado.' : 'Ainda não tens contas nem investimentos.' },
    ],
    onSubmit: async v => {
      const x = all.find(s2 => s2.id === v.source_id);
      if (!x) throw new Error('Escolhe a conta ou o investimento');
      if (v.move === 'reserve' && round2(v.amount) > x.free) throw new Error(`Em ${x.name} só tens ${eur(Math.max(0, x.free))} livres`);
      if (v.move === 'release' && round2(v.amount) > reservedHere(x.id)) throw new Error(`Esta meta só tem ${eur(reservedHere(x.id))} reservados em ${x.name}`);
      await saveItems([{ kind: 'reservation', goal_id: goal.id, source_id: x.id, move: v.move, amount: round2(v.amount), date: v.date }]);
      toast(v.move === 'reserve' ? 'Reserva feita' : 'Dinheiro tirado da meta');
    },
  });
}

// Faz a reserva mensal planeada de uma meta (botão do aviso "ainda não reservaste…"): o valor do plano (ou o que falta),
// hoje, da conta ou investimento do plano, se lá houver dinheiro livre que chegue
async function reserveMonthly(goal) {
  const g = goalStatus(goal), x = reserveSources(true).find(s2 => s2.id === g.monthlySource);
  if (!g.monthlyDue) return;
  if (!x) return toast('Escolhe de onde vêm as reservas mensais (✎ na meta)', true);
  if (g.monthlyAmount > x.free) return toast(`Em ${x.name} só tens ${eur(Math.max(0, x.free))} livres`, true);
  try {
    await saveItems([{ kind: 'reservation', goal_id: goal.id, source_id: x.id, move: 'reserve', amount: g.monthlyAmount, date: todayISO() }]);
    toast(`Reservados ${eur(g.monthlyAmount)} para ${goal.name}`);
  } catch (e) { toast(e.message, true); }
}

// Aviso ao apagar uma conta ou um investimento com dinheiro reservado para metas (as reservas feitas lá também são apagadas)
function reservationsNote(sourceId) {
  const reserved = reservedTotal({ sourceId, upTo: '9999-12-31' });
  return reserved > 0 ? ` As metas perdem os <b>${eur(reserved)}</b> que lá tinham reservados.` : '';
}

// Apaga uma reserva (✕ na janela das reservas) e volta a abrir a janela da meta. Uma reserva de onde depois já se tirou
// dinheiro só se apaga se a meta continuar com reservado ≥ 0 nessa conta (senão, primeiro apaga-se o que se tirou).
async function deleteReservation(id) {
  const r = findById('reservations', id), goal = r && findById('goals', r.goal_id);
  if (!r) return;
  const sign = r.move === 'reserve' ? '+' : '−', where = esc(sourceName(r.source_id));
  if (r.move === 'reserve' && reservedTotal({ goalId: r.goal_id, sourceId: r.source_id, upTo: '9999-12-31' }) < r.amount) {
    toast(`Primeiro apaga o que tiraste desta meta em ${sourceName(r.source_id)}`, true);
  } else if (await confirmDialog(`Apagar <b>${sign}${eur(r.amount)}</b> em ${where} (${dateLabel(r.date)})?`)) {
    try { await saveItems([], [id]); toast('Reserva apagada'); } catch (e) { toast(e.message, true); }
  }
  if (goal) reserveModal(goal);
}

// ════════ MOVIMENTOS ════════
// Controlos do período: Mês / Ano / Tudo e as setas ‹ › para andar para trás e para a frente
$$('#mov-period-mode button').forEach(b => b.addEventListener('click', () => {
  S.movMode = b.dataset.mode;
  renderMovements();   // marca o escolhido
}));
$$('#mov-period-nav .nav-btn').forEach(b => b.addEventListener('click', () => {
  S.movAnchor = addMonths(S.movAnchor, Number(b.dataset.step) * (S.movMode === 'year' ? 12 : 1));
  renderMovements();
}));
// ── o que está escolhido nos Movimentos (movView no calc.js): fica até fechar o separador ──
// O período, a conta, as categorias e a pesquisa ficam no sessionStorage ("ledger.movView"), como a sessão: um F5 ou voltar de
// outra página não os perde; fechar o separador ou sair volta a "Mês" (o de agora) e sem filtros (um filtro esquecido de outro
// dia não baralha os totais, e quem entrar a seguir no mesmo browser não vê a pesquisa de quem saiu). Só se lê uma vez por
// login, quando os dados chegam, e só se grava a partir daí: antes, o renderMovements tirava as contas e as categorias que
// ainda não conhecia.
const MOV_VIEW_KEY = 'ledger.movView';
let movViewReady = false;
function applyMovView(v) {
  Object.assign(S, { movMode: v.mode, movAnchor: v.anchor, movAccount: v.account, movCatIn: v.catIn, movCatOut: v.catOut, movSearch: v.search });
  $('#mov-search').value = v.search;
}
function restoreMovView() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(MOV_VIEW_KEY) || 'null'); } catch { /* estragado ou sem armazenamento */ }
  applyMovView(movView(saved));
  movViewReady = true;
}
function saveMovView() {
  if (!movViewReady) return;
  const v = { mode: S.movMode, anchor: S.movAnchor, account: S.movAccount, catIn: S.movCatIn, catOut: S.movCatOut, search: S.movSearch };
  try { sessionStorage.setItem(MOV_VIEW_KEY, JSON.stringify(v)); } catch { /* sem armazenamento: fica só até ao F5 */ }
}
function forgetMovView() {
  try { sessionStorage.removeItem(MOV_VIEW_KEY); } catch { /* sem armazenamento */ }
  movViewReady = false;
  applyMovView(movView(null));
}
// Sem sessão (também quando o browser reabre o separador e o auth.js a apaga), o que estava guardado era de quem saiu
if (!store.get('refreshToken')) forgetMovView();

// ── a grelha do período (periodGrid no calc.js) ──
// Carregar no mês (ou no ano) abre os 12 meses de um ano, com ‹ › para outro ano, ou os anos, para saltar logo para lá em vez
// de carregar muitas vezes nas setas. Os meses sem movimentos ficam mais claros, mas escolhem-se na mesma (para meter
// movimentos num mês vazio). Abre fixa no ecrã, como a lista das categorias; fecha ao escolher, com Esc (o foco volta ao
// período), ao carregar fora e ao mudar de página. A mesma grelha serve o ano dos Investimentos (só os anos, com os que têm
// aportes, resgates ou valores mais escuros).
// A grelha aberta: { el, btn (o período que a abriu), mode, anchor, months (os meses com dados, para o periodGrid), empty (o
// title dos que não têm), pick (o que fazer com o escolhido, AAAA-MM), year (o ano à vista na grelha dos meses) }
let periodPop = null;
function closePeriodGrid(focus = false) {
  if (!periodPop) return;
  const { btn } = periodPop;
  periodPop.el.remove();
  periodPop = null;
  btn.setAttribute('aria-expanded', 'false');
  if (focus) btn.focus();
}
// Por baixo do período, sempre dentro do ecrã
function placePeriodGrid() {
  const r = periodPop.btn.getBoundingClientRect(), el = periodPop.el;
  el.style.top = `${Math.max(8, Math.min(r.bottom + 6, innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`;
}
function drawPeriodGrid() {
  const { mode, anchor, months, empty } = periodPop;
  const g = periodGrid(mode, anchor, periodPop.year, months);
  const cell = x => `<button type="button" class="period-opt${x.has ? '' : ' no-moves'}${x.chosen ? ' active' : ''}${x.current ? ' current' : ''}"
    data-period-pick="${esc(x.value)}"${x.chosen ? ' aria-current="true"' : ''}${x.has ? '' : ` title="${esc(empty)}"`}>${esc(x.label)}</button>`;
  const head = mode === 'month' ? `<div class="period-pop-head">
      <button type="button" class="nav-btn" data-period-year="-1" aria-label="Ano anterior"${g.prev ? '' : ' disabled'}>‹</button>
      <b>${g.year}</b>
      <button type="button" class="nav-btn" data-period-year="1" aria-label="Ano seguinte"${g.next ? '' : ' disabled'}>›</button>
    </div>` : '';
  periodPop.el.innerHTML = `${head}<div class="period-grid">${g.items.map(cell).join('')}</div>`;
  if (g.year) periodPop.year = g.year;
}
// opts: { btn, mode, anchor, months, empty, pick } (ver periodPop)
function openPeriodGrid(opts) {
  if (periodPop) return closePeriodGrid();   // carregar outra vez no período fecha a grelha
  const el = document.createElement('div');
  el.className = 'period-pop';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', opts.mode === 'month' ? 'Escolher o mês' : 'Escolher o ano');
  document.body.appendChild(el);
  periodPop = { ...opts, el, year: Number(opts.anchor.slice(0, 4)) };
  drawPeriodGrid();
  placePeriodGrid();
  opts.btn.setAttribute('aria-expanded', 'true');
  (el.querySelector('.period-opt.active') || el.querySelector('.period-opt')).focus();
  el.addEventListener('click', e => {
    e.stopPropagation();   // trocar de ano desenha a grelha de novo: o botão carregado já não está nela e contava como "fora"
    const y = e.target.closest('[data-period-year]');
    if (y) {
      periodPop.year += Number(y.dataset.periodYear);
      drawPeriodGrid();
      (el.querySelector(`[data-period-year="${y.dataset.periodYear}"]:not(:disabled)`) || el.querySelector('.period-opt')).focus();
      return;
    }
    const b = e.target.closest('[data-period-pick]');
    if (!b) return;
    const { pick } = periodPop;
    closePeriodGrid(true);
    pick(b.dataset.periodPick);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closePeriodGrid(true); } });
}
$('#mov-period-label').addEventListener('click', e => openPeriodGrid({ btn: e.currentTarget, mode: S.movMode, anchor: S.movAnchor,
  empty: 'Sem movimentos', pick: m => { S.movAnchor = m; renderMovements(); } }));
document.addEventListener('click', e => { if (periodPop && !periodPop.btn.contains(e.target)) closePeriodGrid(); });
addEventListener('scroll', e => { if (periodPop && !periodPop.el.contains(e.target)) placePeriodGrid(); }, true);
addEventListener('resize', () => { if (periodPop) placePeriodGrid(); });

// Filtros por conta e por categoria
$('#mov-filter-account').addEventListener('change', e => { S.movAccount = e.target.value; renderMovements(); });
// Pesquisa: redesenha 200 ms depois de se parar de escrever (para não redesenhar a cada tecla)
let movSearchTimer;
$('#mov-search').addEventListener('input', e => {
  clearTimeout(movSearchTimer);
  movSearchTimer = setTimeout(() => { S.movSearch = e.target.value; renderMovements(); }, 200);
});

// Filtro de categorias com escolha múltipla (um para entradas, outro para saídas).
// É um <details>: o resumo mostra o que está escolhido e, aberto, uma lista de caixas para marcar.
// key = 'movCatIn' ou 'movCatOut' (onde fica a escolha em S). Devolve a escolha, sem categorias que já não existam.
// otherActive = o outro filtro tem categorias escolhidas: então este, vazio, não mostra nenhuma ("nenhuma").
function renderCatFilter(el, key, label, cats, otherActive) {
  const chosen = S[key].filter(c => cats.includes(c));
  const summary = chosen.length > 1 ? chosen.length + ' categorias' : chosen.length ? esc(chosen[0]) : otherActive ? 'nenhuma' : 'todas';
  el.innerHTML = `<summary>${esc(label)}: ${summary}</summary>
    <div class="multi-panel">
      ${cats.length ? cats.map(c => `<label class="check"><input type="checkbox" value="${esc(c)}" ${chosen.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')
        : '<div class="muted">Sem categorias</div>'}
      ${chosen.length ? '<button class="link-btn" data-clear>Limpar</button>' : ''}
    </div>`;
  return chosen;
}
for (const [id, key] of [['#mov-filter-in', 'movCatIn'], ['#mov-filter-out', 'movCatOut']]) {
  const el = $(id);
  el.addEventListener('change', e => {
    const v = e.target.value;
    S[key] = e.target.checked ? [...S[key], v] : S[key].filter(c => c !== v);
    renderMovements();
  });
  el.addEventListener('click', e => { if (e.target.matches('[data-clear]')) { e.preventDefault(); S[key] = []; renderMovements(); } });
}
// ── filtros guardados dos Movimentos (movFilterState, currentMovFilter e movFilterFields no calc.js) ──
// "★ Filtros": a lista dos guardados (carregar no nome aplica a conta, as categorias e a pesquisa dele; o período fica o que
// estiver escolhido; ✕ apaga, com "Anular") e "Guardar o filtro atual…". O título mostra o nome do filtro que está aplicado.
const movFilterNow = () => ({ account: S.movAccount, catIn: S.movCatIn, catOut: S.movCatOut, search: S.movSearch });
function renderSavedFilters() {
  const now = movFilterNow(), cur = currentMovFilter(now), list = sortByName(D.mov_filters);
  $('#mov-saved').innerHTML = `<summary>★ ${cur ? esc(shortText(cur.name, 24)) : 'Filtros'}</summary>
    <div class="multi-panel">
      ${list.length ? list.map(f => `<div class="saved-filter${cur?.id === f.id ? ' active' : ''}">
        <button class="link-btn" data-mfl-apply="${esc(f.id)}">${esc(f.name)}</button>
        <button class="icon-btn" data-mfl-del="${esc(f.id)}" aria-label="Apagar o filtro ${esc(f.name)}" title="Apagar">✕</button></div>`).join('')
        : '<div class="muted">Ainda não tens filtros guardados.</div>'}
      ${movFilterEmpty(now) ? '<div class="muted">Para guardar um filtro, escolhe primeiro uma conta, categorias ou uma pesquisa.</div>'
        : '<button class="btn" data-mfl-save>Guardar o filtro atual…</button>'}
    </div>`;
}
$('#mov-saved').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  e.preventDefault();
  if (b.dataset.mflApply) {
    const f = findById('mov_filters', b.dataset.mflApply);
    if (!f) return;
    const st = movFilterState(f);
    Object.assign(S, { movAccount: st.account, movCatIn: st.catIn, movCatOut: st.catOut, movSearch: st.search });
    $('#mov-search').value = st.search;
    $('#mov-saved').open = false;
    renderMovements();
  } else if (b.dataset.mflDel) {
    try { await removeItem(b.dataset.mflDel, 'Filtro apagado'); } catch (err) { toast(err.message, true); }
  } else if ('mflSave' in b.dataset) {
    $('#mov-saved').open = false;
    movFilterForm();
  }
});
// Guardar os filtros de agora com um nome; com o nome de um que já existe (sem ligar a maiúsculas nem acentos), fica no lugar dele
function movFilterForm() {
  const now = movFilterNow(), cur = currentMovFilter(now);
  const list = cats => cats.map(esc).join(', ');
  const what = [now.account && `a conta <b>${esc(accountName(now.account))}</b>`, now.catIn.length && `as entradas <b>${list(now.catIn)}</b>`,
    now.catOut.length && `as saídas <b>${list(now.catOut)}</b>`, now.search.trim() && `a pesquisa <b>"${esc(now.search.trim())}"</b>`].filter(Boolean);
  formModal({
    title: 'Guardar filtro',
    intro: `Guarda ${what.join(', ')}. Para voltar a ele, carrega no nome em "★ Filtros". O período não fica guardado: o filtro serve
      para qualquer mês ou ano.`,
    values: { name: cur?.name || '' },
    fields: [{ name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: Restauração, Férias',
      hint: 'Com o nome de um filtro que já existe, este fica no lugar dele.' }],
    onSubmit: async v => {
      const same = movFilterNamed(v.name);
      await saveItems([{ kind: 'mov_filter', id: same?.id, name: v.name, ...movFilterFields(now) }]);
      toast(same ? 'Filtro atualizado' : 'Filtro guardado');
    },
  });
}

// Clicar fora de um filtro aberto fecha-o
document.addEventListener('click', e => $$('details.multi[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }));

// Preenche uma lista de opções (com "Todas..." no topo) e mantém a escolha atual se ainda existir
function fillSelect(sel, options, current, allLabel) {
  sel.innerHTML = `<option value="">${allLabel}</option>` +
    options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
  sel.value = options.some(o => o.value === current) ? current : '';
  return sel.value;
}

// Desenha o separador Movimentos: totais, gráficos, lista de contas e tabela de movimentos
function renderMovements() {
  S.movAccount = fillSelect($('#mov-filter-account'), accountOptions([], true), S.movAccount, 'Todas as contas');   // também as fechadas, para ver o histórico
  const catsOf = dir => [...new Set(D.transactions.filter(t => t.direction === dir).map(t => t.category))].sort((a, b) => a.localeCompare(b, 'pt'));
  const catsIn = catsOf('in'), catsOut = catsOf('out');
  const activeIn = S.movCatIn.some(c => catsIn.includes(c)), activeOut = S.movCatOut.some(c => catsOut.includes(c));
  S.movCatIn = renderCatFilter($('#mov-filter-in'), 'movCatIn', 'Entradas', catsIn, activeOut);
  S.movCatOut = renderCatFilter($('#mov-filter-out'), 'movCatOut', 'Saídas', catsOut, activeIn);
  renderSavedFilters();

  // Período escolhido e os movimentos que lhe pertencem
  const { from, to } = periodBounds(S.movMode, S.movAnchor);
  $('#mov-period-nav').classList.toggle('hidden', S.movMode === 'all');
  $('#mov-period-label').textContent = S.movMode === 'month' ? monthLabel(S.movAnchor) : S.movAnchor.slice(0, 4);
  $('#mov-period-label').title = S.movMode === 'month' ? 'Escolher o mês' : 'Escolher o ano';
  $$('#mov-period-mode button').forEach(x => x.classList.toggle('active', x.dataset.mode === S.movMode));
  saveMovView();

  const filters = { from, to, account: S.movAccount, catIn: S.movCatIn, catOut: S.movCatOut, text: S.movSearch };
  const txs = filterTx(filters);
  const tot = flowTotals(txs, S.movAccount);
  const nMonths = monthRange(from, to).length;

  // Cartões de resumo: entradas, saídas, saldo e taxa de poupança
  $('#mov-in').textContent = eur(tot.in);
  $('#mov-out').textContent = eur(tot.out);
  $('#mov-net').textContent = eurSigned(tot.net);
  $('#mov-net').className = 'stat-value ' + signClass(tot.net);
  $('#mov-rate').textContent = tot.in > 0 ? pct(tot.saved / tot.in, 0) : '—';
  $('#mov-rate').className = 'stat-value ' + (tot.in > 0 ? signClass(tot.saved) : '');
  // o que saiu das contas mas não foi gasto: investimentos e amortizações de crédito
  const putAside = [tot.invested > 0 && `${eurShort(tot.invested)} investidos`, tot.amortized > 0 && `${eurShort(tot.amortized)} amortizados`].filter(Boolean).join(' e ');
  $('#mov-rate-sub').textContent = putAside ? `inclui ${putAside}` : 'do que entrou, quanto não foi gasto';
  const countIn = txs.filter(t => txEffect(t, S.movAccount) > 0).length;
  const countOut = txs.filter(t => txEffect(t, S.movAccount) < 0 && !isSavingOut(t)).length;
  $('#mov-in-sub').textContent = plural(countIn, 'movimento', 'movimentos') + (nMonths > 1 ? ` · média ${eurShort(tot.in / nMonths)}/mês` : '');
  $('#mov-out-sub').textContent = plural(countOut, 'movimento', 'movimentos') + (nMonths > 1 ? ` · média ${eurShort(tot.out / nMonths)}/mês` : '')
    + (putAside ? ` · sem ${putAside}` : '');
  $('#mov-net-sub').textContent = tot.net >= 0 ? 'ficou nas contas' : 'saiu mais das contas do que entrou';

  // Comparação com a média dos meses anteriores e com o ano passado (movComparison; o título de cada linha diz com quê).
  // Nos gastos, subir é mau (vermelho); nas entradas, no saldo e na taxa de poupança, subir é bom (verde). Nas entradas e
  // nos gastos, acima de +200% diz quantas vezes é ("16× a média", changeLabel).
  const cmp = [movComparison(S.movMode, S.movAnchor, filters)].flatMap(c => [c.avg, c.lastYear]).filter(Boolean);
  const change = (cur, base) => (base > 0 ? (cur - base) / base : NaN);
  const cmpLines = f => cmp.map(c => {
    const r = f(c.totals, c);
    return r ? `<div title="${esc(c.title)}"><span class="${r.cls}">${r.text}</span> ${esc(r.rest || `face ${c.short}`)}</div>` : '';
  }).join('');
  const changeLine = (x, c, cls) => { const l = changeLabel(x, c); return { text: l.value, rest: l.rest, cls }; };
  $('#mov-in-cmp').innerHTML = cmpLines((b, c) => { const x = change(tot.in, b.in); return isFinite(x) && changeLine(x, c, signClass(x)); });
  $('#mov-out-cmp').innerHTML = cmpLines((b, c) => { const x = change(tot.out, b.out); return isFinite(x) && changeLine(x, c, signClass(-x)); });
  $('#mov-net-cmp').innerHTML = cmpLines(b => { const x = round2(tot.net - b.net); return { text: eurSignedShort(x), cls: signClass(x) }; });
  $('#mov-rate-cmp').innerHTML = cmpLines(b => {
    const x = tot.in > 0 && isFinite(b.rate) ? Math.round((tot.saved / tot.in - b.rate) * 100) : NaN;
    return isFinite(x) && { text: `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)} p.p.`, cls: signClass(x) };
  });

  renderReasons(filters);
  // Orçamentos do período (budgetStatus): em todas as contas, sem os filtros de categoria nem a pesquisa
  renderForecast();
  renderReceivables();
  const budgets = budgetStatus(from, to);
  $('#budget-panel').classList.toggle('hidden', !budgets.length);
  if (budgets.length) {
    const monthly = budgets.find(b => b.period === 'month'), yearly = budgets.find(b => b.period === 'year');
    $('#budget-sub').textContent = ['todas as contas', monthly?.times > 1 && `limite por mês × ${monthly.times} meses`,
      yearly?.times > 1 && `limite por ano × ${yearly.times} anos`].filter(Boolean).join(' · ');
    // os orçamentos por ano dizem o que contam: num mês, de janeiro até esse mês; num ano, o ano todo (budgetStatus)
    const endMonth = Number(to.slice(5, 7));
    const yearNote = b => b.period !== 'year' ? ''
      : `por ano${b.times === 1 && endMonth < 12 ? ` · ${MONTHS_SHORT[0]}${endMonth > 1 ? `–${MONTHS_SHORT[endMonth - 1]}` : ''}` : ''}`;
    $('#budget-list').innerHTML = budgets.map(b => `<div class="budget">
      <div class="budget-top"><span class="li-name">${catLink(b.category, 'out', movCatTo())}${b.period === 'year' ? ` <span class="budget-period">${yearNote(b)}</span>` : ''}</span>
        <span class="budget-nums">${eur(b.spent)} de ${eur(b.limit)}</span></div>
      <div class="progress budget-bar ${b.state}" role="progressbar" aria-label="${esc(b.category)}" aria-valuenow="${Math.round(b.ratio * 100)}"
        aria-valuemin="0" aria-valuemax="100"><div style="width:${Math.min(100, b.ratio * 100)}%"></div></div>
      <div class="progress-label"><span>${Math.round(b.ratio * 100)}%</span>
        <span class="${b.state === 'over' ? 'neg' : ''}">${b.left >= 0 ? `sobram ${eur(b.left)}` : `${eur(-b.left)} acima do limite`}</span></div>
    </div>`).join('');
  }

  // gráfico: entradas vs saídas por mês
  let months;
  if (S.movMode === 'month') months = monthRange(addMonths(S.movAnchor, -11), S.movAnchor);
  else if (S.movMode === 'year') months = monthRange(from, to);
  else months = monthRange(from, to);
  $('#mov-chart-flow-title').textContent = S.movMode === 'month' ? 'Entradas e saídas (12 meses até ao mês escolhido)' : 'Entradas e saídas por mês';
  let flows = monthlyFlows(months, { account: S.movAccount, catIn: S.movCatIn, catOut: S.movCatOut, text: S.movSearch });
  let labels = months.map(monthShort), titles = months.map(monthLabel);
  if (months.length > 36) {
    // meses a mais para as barras se lerem: agrupa por ano
    const years = [...new Set(months.map(m => m.slice(0, 4)))];
    const sumBy = arr => years.map(y => round2(arr.reduce((s2, v, i) => (months[i].startsWith(y) ? s2 + v : s2), 0)));
    flows = { in: sumBy(flows.in), out: sumBy(flows.out), invested: sumBy(flows.invested), amortized: sumBy(flows.amortized) };
    labels = years; titles = years;
    $('#mov-chart-flow-title').textContent = 'Entradas e saídas por ano';
  }
  drawChart('chart-mov-flow', {
    type: 'bar',
    data: { labels, datasets: [barDataset('Entradas', flows.in, SERIES[0]), barDataset('Gastos', flows.out, SERIES[1]),
      ...(flows.invested.some(v => v > 0) ? [barDataset('Investido', flows.invested, SERIES[2])] : []),
      ...(flows.amortized.some(v => v > 0) ? [barDataset('Amortizado', flows.amortized, SERIES[3])] : [])] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis({ beginAtZero: true }) },
      plugins: {
        legend: { position: 'top', align: 'end' },
        tooltip: { callbacks: { title: i => titles[i[0].dataIndex], label: tooltipMoney,
          footer: i => { const k = i[0].dataIndex, e = flows.in[k] || 0, g = flows.out[k] || 0, v = (flows.invested[k] || 0) + (flows.amortized[k] || 0);
            return [`Saldo: ${eurSigned(e - g - v)}`, ...(e > 0 ? [`Taxa de poupança: ${pct((e - g) / e, 0)}`] : [])]; } } },
      },
    },
  }, 'Sem movimentos neste período. Adiciona um com "+ Movimento".');

  // gráfico: gastos por categoria (as 8 maiores + "Outras")
  let cat = categoryTotals(txs, 'out');
  movChartCats = cat.length > 9 ? cat.slice(0, 8).map(c => c[0]) : cat.map(c => c[0]);
  if (cat.length > 9) cat = [...cat.slice(0, 8), ['Outras', round2(cat.slice(8).reduce((s, c) => s + c[1], 0))]];
  drawChart('chart-mov-cat', {
    type: 'bar',
    data: { labels: cat.map(c => c[0]), datasets: [barDataset('Gastos', cat.map(c => c[1]), SERIES[1], { maxBarThickness: 18, borderWidth: 0 })] },
    options: {
      indexAxis: 'y',
      scales: { x: moneyAxis({ beginAtZero: true, ticks: { maxTicksLimit: 4, callback: v => compactEur(v) } }), y: { grid: { display: false }, border: { display: false }, ticks: { color: TEXT, font: { family: cssVar('--font'), size: 11 } } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${eur(c.parsed.x)} · ${tot.out ? Math.round(c.parsed.x / tot.out * 100) : 0}%` } } },
    },
  }, 'Sem gastos neste período');

  // lista de contas com o saldo de hoje; as fechadas ficam à parte, por baixo do total (que as conta: o saldo delas, se ainda
  // tiverem algum, continua a ser dinheiro teu)
  const mainId = mainAccountId();
  const accItem = a => {
    const b = accountBalance(a.id, todayISO());
    return `<div class="list-item">
      <div><div class="li-name">${esc(a.name)}</div><div class="li-sub">${esc(a.acc_type)}${a.id === mainId ? ' · principal' : ''}${a.archived ? ' · fechada' : ''}</div></div>
      <div style="display:flex;align-items:center;gap:6px">
        <div class="li-value ${b < 0 ? 'neg' : ''}">${eur(b)}</div>
        <button class="icon-btn" data-edit-acc="${esc(a.id)}" aria-label="Editar conta ${esc(a.name)}">✎</button>
      </div></div>`;
  };
  const accsOpen = sortByName(D.accounts.filter(a => !a.archived)), accsClosed = sortByName(D.accounts.filter(a => a.archived));
  $('#acc-list').innerHTML = D.accounts.length ? accsOpen.map(accItem).join('')
    + `<div class="list-item total"><div class="li-name">Total</div><div class="li-value">${eur(totalAccountsBalance(todayISO()))}</div></div>`
    + (accsClosed.length ? `<details class="closed-accs"><summary>Contas fechadas (${accsClosed.length})</summary>${accsClosed.map(accItem).join('')}</details>` : '')
    : `<div class="empty">Ainda não tens contas.<br>Cria uma para começares a registar movimentos.<br><button class="btn primary" data-action="acc-new">+ Criar conta</button></div>`;

  // gráfico do saldo no fim de cada mês
  const bs = balanceSeries(S.movAccount);
  drawChart('chart-mov-balance', {
    type: 'line',
    data: { labels: bs.months.map(monthShort), datasets: [lineDataset(S.movAccount ? accountName(S.movAccount) : 'Todas as contas', bs.values, SERIES[0])] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis() },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => monthLabel(bs.months[i[0].dataIndex]), label: c => ` Saldo no fim do mês: ${eur(c.parsed.y)}` } } },
    },
  }, 'O gráfico aparece quando registares movimentos');

  // tabela de movimentos (mais recentes primeiro; no máximo 500 para a página não ficar lenta)
  const rows = [...txs].sort((a, b) => b.date.localeCompare(a.date) || (b.updated_at || '').localeCompare(a.updated_at || ''));
  $('#mov-table-title').textContent = `Movimentos (${rows.length})`;
  const shown = rows.slice(0, 500);
  // Só entradas e saídas se podem selecionar (as transferências entre contas não têm categoria).
  // A seleção fica só com movimentos visíveis, para nunca mudar algo que os filtros escondem.
  movSelectable = shown.filter(t => t.direction !== 'transfer').map(t => t.id);
  S.movSel = new Set(movSelectable.filter(id => S.movSel.has(id)));
  const got = refundsReceived(), targets = refundTargets();   // o que falta receber e os reembolsos (selos da descrição)
  closeCatPicker();   // a lista de uma categoria ficava presa a um botão que já não existe
  $('#mov-table').innerHTML = rows.length ? `<table class="data">
    <thead><tr><th class="sel"><input type="checkbox" id="mov-sel-all" aria-label="Selecionar todos"></th><th>Data</th><th>Tipo</th><th>Conta</th><th>Categoria</th><th>Descrição</th><th class="num">Valor</th><th></th></tr></thead>
    <tbody>${shown.map(t => {
      const e = txEffect(t, S.movAccount);
      const acct = t.direction === 'transfer' ? `${esc(accountName(t.account_id))} → ${esc(accountName(t.to_account_id))}` : esc(accountName(t.account_id));
      const selected = S.movSel.has(t.id);
      return `<tr class="${selected ? 'selected' : ''}">
        <td class="sel">${t.direction === 'transfer' ? '' : `<input type="checkbox" data-sel="${esc(t.id)}" ${selected ? 'checked' : ''} aria-label="Selecionar">`}</td>
        <td class="date">${dateLabel(t.date)}</td>
        <td><span class="badge ${t.direction}">${DIRECTION_LABEL[t.direction]}</span>${t.approx ? '<span class="badge approx" title="Valor aproximado">≈</span>' : ''}</td>
        <td class="muted">${acct}</td>
        <td>${t.direction === 'transfer' ? `<span class="chip">${esc(t.category)}</span>`
          : `<button type="button" class="chip cat-btn" data-cat-tx="${esc(t.id)}" aria-expanded="false" title="Mudar a categoria">${esc(t.category)}</button>`}</td>
        <td class="desc" title="${esc(t.description)}">${esc(t.description) || '<span class="muted">—</span>'}${(() => {
          const left = t.due > 0 && !t.due_paid ? round2(t.due - (got.get(t.id) || 0)) : 0, refund = refundOf(t, targets);
          const extra = (t.tags || []).map(x => `<a href="#" class="chip tag" data-tag="${esc(x)}" title="Ver os movimentos com esta etiqueta">#${esc(x)}</a>`).join('')
            + (left > 0 ? `<span class="badge due" title="A receber">a receber ${eur(left)}</span>` : '')
            + (refund ? `<span class="badge in" title="Não conta como entrada: abate a este gasto">↩ reembolso de ${esc(shortText(refund.description || refund.category, 30))}</span>` : '');
          return extra ? `<div class="desc-extra">${extra}</div>` : '';
        })()}</td>
        <td class="num ${signClass(t.direction === 'transfer' && !S.movAccount ? 0 : e)}">${t.direction === 'transfer' && !S.movAccount ? eur(t.amount) : eurSigned(e)}</td>
        <td class="actions"><button class="icon-btn" data-edit-tx="${esc(t.id)}" aria-label="Editar">✎</button><button class="icon-btn del" data-del-tx="${esc(t.id)}" aria-label="Apagar">✕</button></td>
      </tr>`;
    }).join('')}</tbody></table>${rows.length > shown.length ? `<div class="empty">A mostrar os 500 mais recentes. Usa os filtros para ver os restantes.</div>` : ''}`
    : S.movSearch.trim() ? `<div class="empty">Nenhum movimento com esta pesquisa neste período.</div>`
    : `<div class="empty">Sem movimentos neste período.<br><button class="btn primary" data-action="tx-new">+ Movimento</button></div>`;
  renderBulk();
}

// ── mudar a categoria ou juntar uma etiqueta a vários movimentos de uma vez ──
// ids dos movimentos que se podem selecionar na tabela visível (preenchido por renderMovements)
let movSelectable = [];

// Barra que aparece com movimentos selecionados: escolher a categoria (só uma) e aplicar, juntar uma etiqueta ou cancelar.
// Entradas e saídas têm categorias diferentes, por isso só se podem mudar juntas se forem do mesmo tipo; a etiqueta serve para
// todos (é o que junta entradas e saídas de qualquer categoria num filtro, a pesquisa "#etiqueta").
function renderBulk() {
  const bar = $('#mov-bulk');
  const sel = D.transactions.filter(t => S.movSel.has(t.id));
  // caixa "selecionar todos": marcada com todos, a meio com alguns
  const all = $('#mov-sel-all');
  if (all) { all.checked = sel.length > 0 && sel.length === movSelectable.length; all.indeterminate = sel.length > 0 && sel.length < movSelectable.length; }
  bar.classList.toggle('hidden', !sel.length);
  if (!sel.length) { S.movBulkCat = ''; return; }
  const dirs = new Set(sel.map(t => t.direction));
  const count = `<span>${plural(sel.length, 'selecionado', 'selecionados')}</span>`;
  const actions = '<button class="btn" data-bulk-tag># Etiqueta…</button><button class="btn" data-bulk-cancel>Cancelar</button>';
  if (dirs.size > 1) {
    bar.innerHTML = `${count}<span class="note">Para mudar a categoria, escolhe só entradas ou só saídas (têm categorias diferentes)</span>${actions}`;
    return;
  }
  const cats = knownCategories([...dirs][0]);
  if (S.movBulkCat && !cats.includes(S.movBulkCat)) cats.push(S.movBulkCat);   // categoria nova escrita à mão
  bar.innerHTML = `${count}
    <details class="multi" id="mov-bulk-cat">
      <summary>Categoria: ${S.movBulkCat ? esc(S.movBulkCat) : 'escolher'}</summary>
      <div class="multi-panel">
        ${cats.map(c => `<label class="check"><input type="checkbox" data-pick value="${esc(c)}" ${c === S.movBulkCat ? 'checked' : ''}> ${esc(c)}</label>`).join('')}
        <input class="inline" data-newcat placeholder="Outra categoria… (Enter)">
      </div>
    </details>
    <button class="btn primary" data-bulk-apply ${S.movBulkCat ? '' : 'disabled'}>Mudar categoria</button>${actions}`;
}

// Marcar / desmarcar um movimento ou todos (sem redesenhar a página toda)
$('#mov-table').addEventListener('change', e => {
  if (e.target.id === 'mov-sel-all') {
    S.movSel = new Set(e.target.checked ? movSelectable : []);
    $$('#mov-table [data-sel]').forEach(c => { c.checked = e.target.checked; c.closest('tr').classList.toggle('selected', c.checked); });
  } else if (e.target.dataset.sel) {
    S.movSel[e.target.checked ? 'add' : 'delete'](e.target.dataset.sel);
    e.target.closest('tr').classList.toggle('selected', e.target.checked);
  } else return;
  renderBulk();
});
// Escolher a categoria: só pode haver uma, por isso marcar uma desmarca as outras (e fecha a lista)
$('#mov-bulk').addEventListener('change', e => {
  if (!e.target.matches('[data-pick]')) return;
  S.movBulkCat = e.target.checked ? e.target.value : '';
  renderBulk();
});
$('#mov-bulk').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.matches('[data-newcat]') || !e.target.value.trim()) return;
  e.preventDefault();
  S.movBulkCat = e.target.value.trim().slice(0, 60);
  renderBulk();
});
$('#mov-bulk').addEventListener('click', async e => {
  if (e.target.matches('[data-bulk-cancel]')) { S.movSel.clear(); renderMovements(); return; }
  if (e.target.matches('[data-bulk-tag]')) { bulkTagForm(); return; }
  if (!e.target.matches('[data-bulk-apply]') || !S.movBulkCat) return;
  const cat = S.movBulkCat;
  const items = D.transactions.filter(t => S.movSel.has(t.id) && t.category !== cat).map(t => ({ ...t, category: cat }));
  const n = S.movSel.size;
  e.target.disabled = true; e.target.textContent = 'A guardar…';
  try {
    if (items.length) await saveItems(items);
    S.movSel.clear(); S.movBulkCat = '';
    renderMovements();
    toast(`${plural(n, 'movimento', 'movimentos')} em «${cat}»`);
  } catch (x) {
    toast(x.message, true);
    renderBulk();
  }
});

// ── mudar a categoria de um movimento na tabela (carregar na categoria) ──
// Abre uma lista com as categorias desse tipo (entradas ou saídas; knownCategories), fixa no ecrã e por cima de tudo: dentro
// da tabela, que desliza, ficava cortada. Escrever filtra a lista; Enter escolhe a que é igual ou a única que sobra, passa para
// a 1.ª se sobrarem várias (escrever "trans" e Enter não cria a categoria "trans") e só cria a que se escreveu se não sobrar
// nenhuma; para a criar na mesma, há o "+ Criar «…»" no fim da lista. Grava logo, com um "Anular" na mensagem. Mudar a
// categoria de um movimento importado também ensina as próximas importações (learnedCategories no bank.js).
let catPop = null;   // a lista aberta: { el, id (do movimento), btn (a categoria na tabela) }
function closeCatPicker(focus = false) {
  if (!catPop) return;
  const { el, btn } = catPop;
  catPop = null;
  el.parentNode?.removeChild(el);
  btn.setAttribute('aria-expanded', 'false');
  if (focus && btn.isConnected) btn.focus();
}
// Por baixo da categoria ou, se não couber, por cima; sempre dentro do ecrã
function placeCatPicker() {
  const { el, btn } = catPop, r = btn.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  el.style.top = `${r.bottom + 4 + h <= innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - 4 - h)}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
}
function openCatPicker(btn) {
  const t = findById('transactions', btn.dataset.catTx), same = catPop?.id === t?.id;
  closeCatPicker();
  if (!t || same) return;   // carregar outra vez na mesma categoria fecha a lista
  const cats = knownCategories(t.direction);
  if (t.category && !cats.includes(t.category)) cats.push(t.category);
  const el = document.createElement('div');
  el.className = 'cat-pop';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Mudar a categoria');
  el.innerHTML = `<input class="inline" data-cat-find maxlength="60" placeholder="Procurar ou escrever outra…" aria-label="Procurar ou escrever outra categoria" autocomplete="off">
    <div class="cat-pop-list">${cats.map(c => `<button type="button" class="cat-opt${c === t.category ? ' active' : ''}" data-cat-pick="${esc(c)}">${esc(c)}</button>`).join('')}
      <button type="button" class="cat-opt cat-new" data-cat-pick="" hidden></button></div>`;
  document.body.appendChild(el);
  catPop = { el, id: t.id, btn };
  btn.setAttribute('aria-expanded', 'true');
  placeCatPicker();
  // a lista abre com a categoria de agora a meio e com o foco, não na caixa de texto (no telemóvel abria logo o teclado)
  const list = el.querySelector('.cat-pop-list'), cur = el.querySelector('.cat-opt.active') || el.querySelector('.cat-opt');
  if (cur) {
    list.scrollTop = cur.offsetTop - list.offsetTop - (list.clientHeight - cur.offsetHeight) / 2;
    cur.focus({ preventScroll: true });
  }
  el.addEventListener('click', e => { const b = e.target.closest('[data-cat-pick]'); if (b) pickCategory(t.id, b.dataset.catPick); });
  // o "+ Criar «…»": só com texto que não é já uma categoria da lista (o texto vai em textContent e no dataset, sem HTML)
  const create = el.querySelector('.cat-new');
  el.addEventListener('input', e => {
    const typed = e.target.value.trim(), q = norm(typed);
    let exact = false;
    el.querySelectorAll('.cat-opt:not(.cat-new)').forEach(b => {
      b.hidden = !!q && !norm(b.dataset.catPick).includes(q);
      exact ||= norm(b.dataset.catPick) === q;
    });
    create.hidden = !q || exact;
    create.dataset.catPick = typed.slice(0, 60);
    create.textContent = `+ Criar «${typed.slice(0, 60)}»`;
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeCatPicker(true); return; }
    if (e.key !== 'Enter' || !e.target.matches('[data-cat-find]')) return;
    e.preventDefault();
    const typed = e.target.value.trim();
    if (!typed) return;
    const shown = [...el.querySelectorAll('.cat-opt:not(.cat-new):not([hidden])')];
    const pick = shown.find(b => norm(b.dataset.catPick) === norm(typed)) || (shown.length === 1 ? shown[0] : null);
    if (pick) return pickCategory(t.id, pick.dataset.catPick);
    if (shown.length) return shown[0].focus();   // várias: Enter outra vez escolhe a 1.ª, Tab passa às seguintes
    pickCategory(t.id, typed.slice(0, 60));
  });
}
// Grava a categoria nova; o "Anular" volta a pôr a de antes (undo = é essa volta, sem outro "Anular")
async function pickCategory(id, cat, undo = false) {
  const t = findById('transactions', id);
  closeCatPicker();
  if (!t || !cat || t.category === cat) return;
  const before = t.category;
  try {
    await saveItems([{ ...t, category: cat }]);
    toast(undo ? `Anulado: de volta a «${cat}»` : `Categoria: «${cat}»`, false,
      undo ? null : { label: 'Anular', onClick: () => pickCategory(id, before, true) });
  } catch (x) { toast(x.message, true); }
}
$('#mov-table').addEventListener('click', e => { const b = e.target.closest('[data-cat-tx]'); if (b) openCatPicker(b); });
// Fecha ao carregar fora; acompanha a categoria quando a página ou a tabela deslizam e quando a janela muda de tamanho (no
// telemóvel, o teclado que abre ao escrever muda o tamanho: fechar aí não deixava escrever)
document.addEventListener('click', e => { if (catPop && !catPop.el.contains(e.target) && !catPop.btn.contains(e.target)) closeCatPicker(); });
addEventListener('scroll', e => { if (catPop && !catPop.el.contains(e.target)) placeCatPicker(); }, true);
addEventListener('resize', () => { if (catPop) placeCatPicker(); });

// Juntar uma etiqueta a todos os movimentos marcados (addTagTo no calc.js) e, por omissão, guardar o filtro "#etiqueta"
// (tagFilter), que os mostra juntos e também os que se etiquetarem depois. No fim mostra-os: a pesquisa da etiqueta em "Sempre".
function bulkTagForm() {
  const sel = D.transactions.filter(t => S.movSel.has(t.id));
  formModal({
    title: 'Juntar etiqueta',
    intro: sel.length === 1
      ? 'Junta uma etiqueta ao movimento marcado. A pesquisa "#etiqueta" mostra-o, com os outros que tiverem a mesma etiqueta.'
      : `Junta uma etiqueta aos <b>${sel.length}</b> movimentos marcados, entradas e saídas de qualquer categoria. A pesquisa
      "#etiqueta" mostra-os todos juntos.`,
    values: { tag: '', save_filter: true },
    fields: [
      { name: 'tag', label: 'Etiqueta', type: 'suggest', required: true, placeholder: 'ex.: férias 2026',
        init: (st, f) => f.setSuggestions('tag', knownTags()),
        hint: `Uma de cada vez, até ${MAX_TAG} caracteres. Os movimentos que já têm ${MAX_TAGS} etiquetas ficam sem ela.` },
      { name: 'save_filter', label: 'Guardar também o filtro desta etiqueta', type: 'check',
        hint: 'Fica em "★ Filtros" com o nome "#etiqueta", para voltares a estes movimentos com um toque.' },
    ],
    submitLabel: 'Juntar',
    onSubmit: async v => {
      if (v.tag.includes(',')) throw new Error('Uma etiqueta de cada vez: sem vírgulas');
      const tag = cleanTag(v.tag);
      if (!tag) throw new Error('Preenche "Etiqueta"');
      const { items, had, full } = addTagTo(sel, tag);
      if (items.length) await saveItems(items);
      const filter = v.save_filter ? tagFilter(tag) : null;
      if (filter) await saveItems([filter]);
      S.movSel.clear();
      showMovementsMatching('#' + tag);
      toast([`${plural(items.length, 'movimento', 'movimentos')} com #${tag}`, had && `${had} já ${had === 1 ? 'a tinha' : 'a tinham'}`,
        full && `${full} sem lugar (já com ${MAX_TAGS} etiquetas)`, filter && 'filtro guardado'].filter(Boolean).join(' · '));
    },
  });
}

// ── formulário de conta ──
// acc = conta a editar (ou null para criar); after = função a chamar depois de criar
function accountForm(acc = null, after) {
  // Fechar a conta (só ao editar uma aberta, havendo outra aberta): propõe a transferência do que sobrar para outra conta
  // (closingTransfer no calc.js, com o saldo inicial que se gravar), para ela ficar a 0 € e o património deixar de a contar.
  // O saldo vai na explicação; se for 0 €, não se regista nada.
  const balance = acc ? accountBalance(acc.id) : 0;
  const others = acc ? accountOptions().filter(o => o.value !== acc.id) : [];
  const canMove = acc && !acc.archived && others.length > 0;
  const hasMovements = !!acc && D.transactions.some(t => t.account_id === acc.id || t.to_account_id === acc.id);
  // reservas de metas feitas nesta conta: ao fechá-la, continuavam lá (numa conta a 0 €) e a meta avisava "reservaste a mais"
  const reserved = acc ? reservedTotal({ sourceId: acc.id, upTo: '9999-12-31' }) : 0;
  // a conta principal: a que vem escolhida nos movimentos novos (defaultAccount no calc.js); só há uma
  const mainId = mainAccountId(), isMain = !!acc && acc.id === mainId, otherMain = mainId && !isMain ? findById('accounts', mainId) : null;
  formModal({
    title: acc ? 'Editar conta' : 'Nova conta',
    values: acc ? { ...acc, main: isMain, close_to: others[0]?.value ?? 'none' } : { acc_type: 'Conta à ordem', opening_balance: '', opening_date: todayISO(), main: false },
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: Conta à ordem, Poupança, Carteira' },
      { name: 'acc_type', label: 'Tipo', type: 'select', options: ACCOUNT_TYPES, required: true },
      { name: 'opening_balance', label: 'Saldo inicial (€)', type: 'money', required: false,
        hint: 'O dinheiro que já estava na conta antes do primeiro movimento que vais registar. Pode ser 0.' },
      ...(acc ? [{ name: 'archived', label: 'Conta fechada', type: 'check',
        hint: 'Fechaste a conta no banco: deixa de aparecer ao registar movimentos, mas o histórico fica e continua a contar nos gráficos e no Resumo do ano.'
          + (hasMovements ? ' Uma conta com movimentos não se apaga: fecha-se.' : '')
          + (reserved > 0 && !acc.archived ? ` Tem ${eur(reserved)} reservados para metas: tira-os ou passa-os para outra conta nas metas.` : '') }] : []),
      // por baixo do "Conta fechada": some ao fechar a conta e, por cima dele, fazia o "Conta fechada" saltar ao carregar
      { name: 'main', label: 'Conta principal', type: 'check', showIf: v => !v.archived,
        hint: 'Os movimentos novos vêm nesta conta (no movimento podes escolher outra).'
          + (otherMain ? ` Agora é a <b>${esc(otherMain.name)}</b>: deixa de ser, se marcares esta.` : '') },
      ...(canMove ? [{ name: 'close_to', label: 'Passar o saldo que sobrar para', type: 'select', required: true, showIf: v => !!v.archived,
        options: [...others, { value: 'none', label: 'Não registar (a conta fica com o saldo)' }],
        hint: `Saldo agora: ${eur(balance)}. Fica registada uma transferência com a data de hoje, para esta conta ficar a 0 € e o património deixar de a contar (com 0 €, não se regista nada).` }] : []),
    ],
    onSubmit: async v => {
      const main = !!v.main && !v.archived;   // uma conta fechada deixa de ser a principal
      const items = [{ kind: 'account', id: acc?.id, name: v.name, acc_type: v.acc_type,
        opening_balance: v.opening_balance ?? 0, opening_date: acc?.opening_date || todayISO(), archived: !!v.archived, main }];
      // só há uma principal: marcar esta tira a marca às outras (também às fechadas, para não voltarem a sê-lo ao reabrir)
      if (main) D.accounts.filter(a => a.main && a.id !== acc?.id).forEach(a => items.push({ ...a, kind: 'account', main: false }));
      const move = canMove && v.archived && v.close_to !== 'none'
        ? closingTransfer(acc.id, v.close_to, todayISO(), { opening_balance: v.opening_balance ?? 0, name: v.name }) : null;
      if (move) items.push(move);
      const res = await saveItems(items);
      toast(!acc ? (main ? 'Conta criada (é a principal)' : 'Conta criada')
        : v.archived && !acc.archived ? (move ? 'Conta fechada e saldo transferido' : 'Conta fechada')
        : !v.archived && acc.archived ? 'Conta reaberta' : main && !isMain ? `Conta principal: ${v.name}` : 'Conta atualizada');
      if (after) setTimeout(() => after(res.saved[0]), 50);
    },
    // Só se apaga uma conta sem movimentos (criada por engano): uma com histórico fecha-se ("Conta fechada"), para um engano
    // não levar os movimentos dela. O servidor recusa na mesma (409), se algum dia chegar cá um pedido destes.
    danger: acc && !hasMovements && { label: 'Apagar conta', onClick: async () => {
      if (await confirmDialog(`Apagar a conta <b>${esc(acc.name)}</b>?${reservationsNote(acc.id)} Só dá para anular nos segundos a seguir.`)) {
        try { await removeItem(acc.id, 'Conta apagada'); } catch (e) { toast(e.message, true); }
      }
    } },
  });
}

// ── conferir o saldo de uma conta com o do banco (botão "Conferir saldo" nas Contas; balanceCheck no calc.js) ──
// Escreves o saldo que o banco mostra num dia e a app diz se bate com o dela. Se não bater, dá para ir ver os movimentos da
// conta nesse mês ou acertar o saldo inicial (como na importação dos extratos).
function balanceCheckModal(accountId = S.movAccount, day = todayISO()) {
  if (!D.accounts.length) { toast('Primeiro cria uma conta'); return accountForm(); }
  const today = todayISO();
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Escreve o saldo que o banco mostra (na app do banco ou no fim de um extrato) e a app diz se bate com o
      dela nesse dia. Se não bater, falta algum movimento, há algum repetido ou o saldo inicial da conta está errado.</div>
    <div class="field-row">
      <div class="field"><label for="chk-acc">Conta</label><select id="chk-acc">${accountOptions([], true).map(o =>
        `<option value="${esc(o.value)}"${o.value === accountId ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
      <div class="field"><label for="chk-date">Dia</label><input id="chk-date" type="date" value="${day > today ? today : day}" max="${today}"></div>
    </div>
    <div class="field"><label for="chk-bank">Saldo no banco nesse dia (€)</label><input id="chk-bank" inputmode="decimal" placeholder="ex.: 1234,56"></div>
    <div id="chk-result"></div>`;
  let res = null;
  const update = () => {
    const id = $('#chk-acc', body).value, date = $('#chk-date', body).value || today, txt = $('#chk-bank', body).value.trim();
    const n = parseMoney(txt), out = $('#chk-result', body);
    res = null;
    if (!txt) return (out.innerHTML = `<div class="preview-box">Na app, no fim de ${dateLabel(date)}: <b>${eur(accountBalance(id, date))}</b></div>`);
    if (!Number.isFinite(n)) return (out.innerHTML = '<div class="form-error">Valor inválido</div>');
    res = { id, date, ...balanceCheck(id, date, n) };
    out.innerHTML = res.ok
      ? `<div class="preview-box"><b class="pos">✓ Bate com o banco</b>: ${eur(res.app)} no fim de ${dateLabel(date)}.</div>`
      : `<div class="preview-box">No fim de ${dateLabel(date)}, a app tem <b>${eur(res.app)}</b> e o banco <b>${eur(res.bank)}</b>: a app
          tem <b class="neg">${eur(Math.abs(res.diff))} a ${res.diff > 0 ? 'mais' : 'menos'}</b>.<br>
          ${res.last ? `O último movimento desta conta na app é de ${dateLabel(res.last)}: se no banco há movimentos depois disso,
            importa-os ou regista-os.` : 'Esta conta ainda não tem movimentos na app.'} Procura também um movimento repetido ou com o valor errado.
          <div class="chk-actions"><button class="btn" data-chk="show">Ver os movimentos de ${esc(monthLabel(ymOf(date)))}</button>
            <button class="btn" data-chk="fix">Acertar o saldo inicial (${eurSigned(-res.diff)})</button></div>
          <div class="hint">Acertar o saldo inicial muda o saldo de todos os dias para trás: usa-o só se o erro vem de antes do
            primeiro movimento da conta.</div></div>`;
  };
  body.addEventListener('input', update);
  body.addEventListener('click', async e => {
    const b = e.target.closest('[data-chk]');
    if (!b || !res) return;
    if (b.dataset.chk === 'show') {
      Object.assign(S, { movMode: 'month', movAnchor: ymOf(res.date), movAccount: res.id, movCatIn: [], movCatOut: [], movSearch: '' });
      $$('#mov-period-mode button').forEach(x => x.classList.toggle('active', x.dataset.mode === 'month'));
      $('#mov-search').value = '';
      modal.close();
      if (S.tab === 'mov') renderMovements(); else go('mov');   // também se abre na página inicial (o "Conferir" do fecho do mês)
      return $('#mov-table').closest('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    const a = findById('accounts', res.id);
    b.disabled = true;
    try {
      await saveItems([{ ...a, kind: 'account', opening_balance: round2(a.opening_balance - res.diff) }]);
      toast('Saldo inicial acertado');
      update();
    } catch (err) {
      toast(err.message, true);
      b.disabled = false;
    }
  });
  modal.open({ title: 'Conferir saldo', body, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
  update();
}

// ── formulário de movimento ──
// Antes da conta principal (05 a 07/12/2026) vinha a última conta usada em cada aparelho, guardada aqui: apaga-a
try { localStorage.removeItem('ledger.lastAccount'); } catch { /* sem armazenamento */ }

// Sem contas, primeiro abre o formulário de conta e depois volta aqui. preset = valores iniciais.
function txForm(tx = null, preset = {}) {
  // só as contas abertas; as fechadas aparecem só no movimento antigo que já é delas
  const accOpts = accountOptions([tx?.account_id, tx?.to_account_id, preset.account_id, preset.to_account_id]);
  if (!accOpts.length) {
    toast(D.accounts.length ? 'Todas as contas estão fechadas: cria uma nova' : 'Primeiro cria uma conta');
    return accountForm(null, () => txForm(tx, preset));
  }
  const defaults = { direction: 'out', date: todayISO(), account_id: defaultAccount(accOpts, S.movAccount, mainAccountId()), amount: '', category: '', description: '', approx: false, ...preset };
  const refundFrom = tx?.refund_of ? findById('transactions', tx.refund_of) : null;   // esta entrada é o reembolso deste gasto
  // A categoria segue a descrição (suggestCategory no calc.js) enquanto estiver vazia ou tiver sido posta pela sugestão; a
  // que a pessoa escolheu à mão (ou a do movimento que se está a editar) nunca é mudada. autoCat = a que a sugestão pôs.
  let autoCat = null;
  const suggest = (st, f) => {
    if (st.direction === 'transfer' || (st.category && st.category !== autoCat)) return;
    const cat = suggestCategory(st.direction, st.description);
    if (cat === (st.category || '')) return;
    autoCat = cat || null;
    f.setValue('category', cat);
    f.setHint('category', cat ? 'Sugerida pela descrição (é a que costumas usar). Podes escolher outra.' : '');
  };
  // "Dividir por" N pessoas: o "A receber" fica com a parte dos outros (splitDue no calc.js) e acompanha o valor, se mudar
  const split = (st, f) => {
    const n = parseNum(st.split), amount = parseMoney(st.amount);
    if (!(Number.isInteger(n) && n >= 2 && n <= 100 && amount > 0)) return;
    const due = splitDue(amount, n);
    f.setValue('due', numInput(due));
    f.setHint('split', `Cada um paga ${eur(round2(amount / n))}: ficam ${eur(due)} a receber.`);
  };
  formModal({
    title: tx ? 'Editar movimento' : 'Novo movimento',
    values: tx ? { ...tx, tags: (tx.tags || []).join(', '), keep_refund: !!refundFrom } : { tags: '', ...defaults },
    fields: [
      { name: 'direction', label: 'Tipo', type: 'seg', required: true,
        options: [{ value: 'out', label: 'Saída' }, { value: 'in', label: 'Entrada' }, { value: 'transfer', label: 'Transferência' }],
        onChange: (v, st, f) => {
          f.setSuggestions('category', knownCategories(v === 'transfer' ? 'out' : v));
          f.setSuggestions('description', knownDescriptions(v));
          if (!st.category) { autoCat = null; f.setHint('category', ''); }   // a categoria não existe no tipo novo: foi limpa
          suggest(st, f);
        } },
      { name: 'amount', label: 'Valor (€)', type: 'money', required: true, positive: true, half: true, placeholder: '0,00',
        onChange: (v, st, f) => split(st, f) },   // com o "Dividir por" preenchido, o "A receber" acompanha o valor
      { name: 'date', label: 'Data', type: 'date', required: true, half: true },
      { name: 'account_id', label: 'Conta', type: 'select', options: accOpts, required: true, half: true },
      { name: 'to_account_id', label: 'Para a conta', type: 'select', options: accOpts, required: true, half: true, showIf: v => v.direction === 'transfer' },
      // a descrição vem antes da categoria: ao escrevê-la (ou ao escolher uma das já usadas), a categoria fica sugerida
      { name: 'description', label: 'Descrição', type: 'suggest', placeholder: 'ex.: supermercado, renda de março…',
        init: (st, f) => { f.setSuggestions('description', knownDescriptions(st.direction)); suggest(st, f); },
        onChange: (v, st, f) => suggest(st, f) },
      { name: 'category', label: 'Categoria', type: 'pick', required: true, showIf: v => v.direction !== 'transfer', placeholder: 'Escolhe uma categoria',
        init: (st, f) => f.setSuggestions('category', knownCategories(st.direction === 'in' ? 'in' : 'out')),
        onChange: (v, st, f) => { autoCat = null; f.setHint('category', ''); } },   // escolhida à mão: a sugestão já não mexe nela
      ...(refundFrom ? [{ name: 'keep_refund', label: `Reembolso de "${refundFrom.description || refundFrom.category}" (${dateLabel(refundFrom.date)})`,
        type: 'check', showIf: v => v.direction === 'in' }] : []),
      // os campos menos usados ficam em "Mais opções" (abre sozinho se o movimento já tiver algum preenchido)
      { name: 'tags', label: 'Etiquetas', type: 'text', placeholder: 'ex.: férias 2026, casa', more: 'etiquetas',
        hint: 'Separadas por vírgulas (até 5). Pesquisa "#etiqueta" para ver os movimentos dela, de qualquer categoria.' },
      { name: 'due', label: 'A receber (€)', type: 'money', positive: true, showIf: v => v.direction === 'out', more: 'a receber', half: true,
        hint: 'A parte que te vão devolver (ex.: pagaste a conta toda e mandam-te a parte deles).' },
      // só ajuda a preencher o "A receber" (não se grava): com 4 pessoas num jantar de 80 €, ficam 60 € a receber
      { name: 'split', label: 'Dividir por', type: 'number', placeholder: 'ex.: 4', showIf: v => v.direction === 'out', more: true, half: true,
        hint: 'Quantas pessoas, contigo. O "A receber" fica com a parte dos outros.', onChange: (v, st, f) => split(st, f) },
      { name: 'due_from', label: 'De quem', type: 'suggest', placeholder: 'ex.: João, amigos do jantar', more: true,
        showIf: v => v.direction === 'out' && String(v.due ?? '').trim() !== '',
        init: (st, f) => f.setSuggestions('due_from', knownPeople()),
        hint: 'Junta no painel "A receber" o que cada pessoa te deve. No "Recebido", as entradas com este nome (ex.: um MB WAY) vêm primeiro.' },
      { name: 'due_paid', label: 'Já recebi', type: 'check', showIf: v => v.direction === 'out' && String(v.due ?? '').trim() !== '', more: true,
        hint: 'Só se te pagaram em mão. Se te mandaram por MB WAY ou transferência, deixa por marcar e usa o "Recebido" no painel "A receber" dos Movimentos, para associar essa entrada.' },
      { name: 'approx', label: 'Valor aproximado (ex.: reconstituído de papel)', type: 'check', more: 'valor aproximado' },
    ],
    onSubmit: async v => {
      if (v.direction === 'transfer' && v.to_account_id === v.account_id) throw new Error('Escolhe duas contas diferentes');
      if (v.due > v.amount) throw new Error('"A receber" não pode ser maior do que o valor');
      const tags = String(v.tags || '').split(',').map(s => s.trim()).filter(Boolean);
      const { keep_refund, split: _split, ...rest } = v;
      const res = await saveItems([{ kind: 'transaction', id: tx?.id, ...rest, tags, due_paid: !!(v.due && v.due_paid),
        refund_of: v.direction === 'in' && keep_refund && tx?.refund_of ? tx.refund_of : undefined,
        category: v.direction === 'transfer' ? 'Transferência' : v.category }]);
      // mudar a data muda o id do movimento: os reembolsos deste gasto passam a apontar para o id novo
      const newId = res.saved?.[0]?.id, linked = tx && newId && newId !== tx.id ? D.transactions.filter(r => r.refund_of === tx.id) : [];
      if (linked.length) await saveItems(linked.map(r => ({ ...r, kind: 'transaction', refund_of: newId })));
      toast(tx ? 'Movimento atualizado' : 'Movimento guardado');
    },
    danger: tx && { label: 'Apagar', onClick: () => deleteTx(tx.id) },
  });
}
// ── registo rápido (a caixa por cima da tabela dos Movimentos; parseQuickEntry no calc.js) ──
// Abre o formulário do movimento já preenchido com o que se percebeu do texto (a categoria fica a sugerida pela descrição):
// confirma-se, ou corrige-se, lá antes de gravar. A caixa fica vazia para o próximo.
$('#quick-entry').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#quick-text'), text = input.value.trim();
  if (!text) return input.focus();
  const q = parseQuickEntry(text);
  const preset = { direction: q.direction, description: q.description, tags: q.tags.join(', ') };
  if (q.amount > 0) preset.amount = numInput(q.amount);
  if (q.date) preset.date = q.date;
  if (q.account_id) preset.account_id = q.account_id;
  input.value = '';
  txForm(null, preset);
});

// Apagar um movimento (depois de confirmar)
async function deleteTx(id) {
  const t = findById('transactions', id);
  if (!t) return;
  if (await confirmDialog(`Apagar o movimento de <b>${eur(t.amount)}</b> (${esc(t.category)}, ${dateLabel(t.date)})?`)) {
    try { await removeItem(id, 'Movimento apagado'); } catch (e) { toast(e.message, true); }
  }
}

// ── grelha "Histórico por mês": totais aproximados por categoria ──
// Para reconstituir meses antigos: cada valor vira um movimento "≈" no último dia do mês,
// repetido em todos os meses do intervalo. Valores já registados não são duplicados.
function historyGrid() {
  if (!D.accounts.length) { toast('Primeiro cria uma conta'); return accountForm(null, historyGrid); }
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  const outCats = knownCategories('out'), inCats = knownCategories('in');
  const catRows = (cats, dir) => cats.map(c => `<tr><td>${esc(c)}</td><td style="width:130px"><input data-dir="${dir}" data-cat="${esc(c)}" inputmode="decimal" placeholder="0"></td></tr>`).join('') +
    `<tr><td><input data-dir="${dir}" data-custom="1" placeholder="Outra categoria…" style="text-align:left"></td><td><input data-dir="${dir}" data-custom-val="1" inputmode="decimal" placeholder="0"></td></tr>`;
  body.innerHTML = `
    <div class="modal-hint">Para reconstituir meses antigos (por exemplo, a partir de registos em papel): escolhe a conta e o mês,
      e escreve o <b>total aproximado</b> de cada categoria. Cada valor fica como um movimento marcado com <span class="badge approx">≈</span>
      no último dia do mês. Se os valores forem iguais durante vários meses, escolhe um intervalo e eles repetem-se.</div>
    <div class="field-row" style="grid-template-columns:1fr 1fr 1fr">
      <div class="field"><label>Conta</label><select id="hg-acc">${accountOptions([], true).map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></div>
      <div class="field"><label>Do mês</label><input type="month" id="hg-from" value="${addMonths(thisMonth(), -1)}"></div>
      <div class="field"><label>Até ao mês</label><input type="month" id="hg-to" value="${addMonths(thisMonth(), -1)}"></div>
    </div>
    <div class="grid-cols">
      <div><div class="grid-section-title neg">Saídas</div><div class="grid-scroll"><table class="grid-edit"><tbody>${catRows(outCats, 'out')}</tbody></table></div></div>
      <div><div class="grid-section-title pos">Entradas</div><div class="grid-scroll"><table class="grid-edit"><tbody>${catRows(inCats, 'in')}</tbody></table></div></div>
    </div>
    <div class="preview-box" id="hg-summary">Preenche pelo menos um valor.</div>
    <div class="form-error" id="hg-err"></div>`;

  // Lê a grelha: meses do intervalo + lista de {sentido, categoria, valor} preenchidos
  const collect = () => {
    const from = $('#hg-from', body).value, to = $('#hg-to', body).value || from;
    const entries = [];
    $$('input[data-cat]', body).forEach(i => { const n = parseNum(i.value); if (n > 0) entries.push({ dir: i.dataset.dir, cat: i.dataset.cat, amount: round2(n) }); });
    ['out', 'in'].forEach(dir => {
      const name = $(`input[data-custom][data-dir="${dir}"]`, body).value.trim();
      const n = parseNum($(`input[data-custom-val][data-dir="${dir}"]`, body).value);
      if (name && n > 0) entries.push({ dir, cat: name, amount: round2(n) });
    });
    return { from, to, months: monthRange(from, to), entries };
  };
  // Atualiza o resumo por baixo da grelha sempre que se escreve
  const update = () => {
    const { months, entries } = collect();
    const tin = entries.filter(e => e.dir === 'in').reduce((s, e) => s + e.amount, 0);
    const tout = entries.filter(e => e.dir === 'out').reduce((s, e) => s + e.amount, 0);
    $('#hg-summary', body).innerHTML = !months.length ? '<span class="err">O mês final tem de ser igual ou depois do inicial</span>'
      : entries.length ? `Por mês: entradas <b class="pos">${eur(tin)}</b> · saídas <b class="neg">${eur(tout)}</b> · saldo <b>${eurSigned(tin - tout)}</b><br>
        Vai criar <b>${entries.length * months.length}</b> ${entries.length * months.length === 1 ? 'movimento' : 'movimentos'} em <b>${months.length}</b> ${months.length === 1 ? 'mês' : 'meses'} (${monthLabel(months[0])}${months.length > 1 ? ' → ' + monthLabel(months[months.length - 1]) : ''}).`
      : 'Preenche pelo menos um valor.';
  };
  body.addEventListener('input', update);

  modal.open({
    title: 'Histórico por mês', body, wide: true,
    footer: [
      { label: 'Cancelar', onClick: () => modal.close() },
      { label: 'Adicionar ao histórico', cls: 'primary', onClick: async e => {
        const { months, entries } = collect();
        const acc = $('#hg-acc', body).value;
        if (!months.length) return ($('#hg-err', body).textContent = 'Verifica os meses');
        if (!entries.length) return ($('#hg-err', body).textContent = 'Preenche pelo menos um valor');
        if (months.length > 240) return ($('#hg-err', body).textContent = 'Máximo de 20 anos de cada vez');
        const existing = new Set(D.transactions.map(fingerprint));
        const items = [];
        let skipped = 0;
        for (const m of months) for (const en of entries) {
          const it = { kind: 'transaction', date: lastDayOf(m), account_id: acc, direction: en.dir, category: en.cat,
            description: 'Total aproximado do mês', amount: en.amount, approx: true };
          if (existing.has(fingerprint(it))) { skipped++; continue; }
          items.push(it);
        }
        if (!items.length) return ($('#hg-err', body).textContent = 'Esses valores já estão todos registados');
        e.target.disabled = true; e.target.textContent = 'A guardar…';
        try {
          await saveItems(items);
          modal.close();
          toast(`${items.length} movimentos adicionados${skipped ? ` (${skipped} já existiam)` : ''}`);
        } catch (err) {
          $('#hg-err', body).textContent = err.message;
          e.target.disabled = false; e.target.textContent = 'Adicionar ao histórico';
        }
      } },
    ],
  });
}

// ── orçamentos por categoria ("Orçamentos" nas ações dos Movimentos e "Editar" no painel dos orçamentos) ──
// Uma linha por categoria de saídas (sem investimentos nem amortizações), com o que se gastou em média nos
// 12 meses anteriores para ajudar a escolher e o limite por mês ou por ano. Vazio = sem orçamento (apaga o que houver).
function budgetsModal() {
  const latest = Object.create(null), dupes = [];   // sem protótipo: categorias como "constructor" contam como as outras
  for (const b of [...D.budgets].sort((a, b2) => (a.updated_at || '').localeCompare(b2.updated_at || ''))) {
    if (latest[b.category]) dupes.push(latest[b.category].id);   // orçamentos repetidos da mesma categoria: fica o mais recente
    latest[b.category] = b;
  }
  // média por mês dos 12 meses anteriores (só desde o primeiro movimento)
  const first = firstTxMonth(), to = addMonths(thisMonth(), -1);
  const from = first ? [addMonths(thisMonth(), -12), first].sort().pop() : to;
  const nMonths = first ? monthRange(from, to).length : 0;
  const spent = Object.create(null);
  const ctx = refundCtx();
  if (nMonths) for (const t of filterTx({ from, to })) {
    const s = spendEntry(t, ctx);   // os gastos, menos o que já foi devolvido
    if (s) spent[s.category] = (spent[s.category] || 0) + s.amount;
  }
  const avgText = (c, yearly) => (spent[c] ? `${eurShort(spent[c] / nMonths * (yearly ? 12 : 1))}/${yearly ? 'ano' : 'mês'}` : '—');
  // primeiro as categorias com orçamento ou com gastos (das mais gastas para as menos), depois as outras por ordem alfabética
  const cats = [...new Set([...knownCategories('out').filter(c => !isSavingOut({ direction: 'out', category: c })), ...Object.keys(latest)])]
    .sort((a, b) => (latest[b] || spent[b] ? 1 : 0) - (latest[a] || spent[a] ? 1 : 0) || (spent[b] || 0) - (spent[a] || 0) || a.localeCompare(b, 'pt'));
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Quanto queres gastar no máximo em cada categoria, por mês ou por ano (para gastos que vêm de uma vez,
      como férias ou seguros: num mês, conta o que gastaste desde janeiro). Deixa vazio para não ter orçamento.
      Nos Movimentos, cada orçamento tem uma barra que fica laranja a partir de 80% e vermelha quando passa do limite.
      ${nMonths ? `Ao lado, quanto gastaste em média nos últimos ${nMonths} ${nMonths === 1 ? 'mês' : 'meses'}.` : ''}</div>
    <div class="grid-scroll"><table class="grid-edit budget-edit"><thead><tr><th>Categoria</th><th class="num">Média</th><th class="num">Limite (€)</th></tr></thead>
      <tbody>${cats.map(c => {
        const yearly = latest[c]?.period === 'year';
        return `<tr><td>${esc(c)}</td>
        <td class="num budget-avg">${avgText(c, yearly)}</td>
        <td class="budget-cap"><div class="budget-cap-row"><input data-cat="${esc(c)}" inputmode="decimal" placeholder="—"
          value="${latest[c] ? numInput(latest[c].amount) : ''}" aria-label="Limite para ${esc(c)}">
          <select class="inline" data-period="${esc(c)}" aria-label="Limite por mês ou por ano para ${esc(c)}">
            <option value="month">por mês</option><option value="year"${yearly ? ' selected' : ''}>por ano</option></select></div></td></tr>`;
      }).join('')}</tbody></table></div>
    <div class="form-error" id="bud-err"></div>`;
  // a média acompanha a escolha: por mês ou por ano (a de cada mês × 12)
  body.addEventListener('change', e => {
    const sel = e.target.closest('select[data-period]');
    if (sel) $('.budget-avg', sel.closest('tr')).textContent = avgText(sel.dataset.period, sel.value === 'year');
  });
  modal.open({
    title: 'Orçamentos por categoria', body, wide: true,
    footer: [
      { label: 'Cancelar', onClick: () => modal.close() },
      { label: 'Guardar', cls: 'primary', onClick: async e => {
        const items = [], deletes = [...dupes], bad = [];
        for (const input of $$('input[data-cat]', body)) {
          const cat = input.dataset.cat, cur = latest[cat], txt = input.value.trim(), n = parseNum(txt);
          const period = $('select[data-period]', input.closest('tr')).value;
          if (!txt) { if (cur) deletes.push(cur.id); continue; }
          if (!(n > 0)) { bad.push(cat); continue; }
          if (!cur || round2(n) !== cur.amount || period !== (cur.period === 'year' ? 'year' : 'month')) {
            items.push({ kind: 'budget', id: cur?.id, category: cat, amount: round2(n), period });
          }
        }
        if (bad.length) return ($('#bud-err', body).textContent = `Valor inválido em: ${bad.join(', ')}`);
        if (!items.length && !deletes.length) return modal.close();
        e.target.disabled = true;
        try {
          await saveItems(items, deletes);
          modal.close();
          toast('Orçamentos guardados');
        } catch (err) {
          $('#bud-err', body).textContent = err.message;
          e.target.disabled = false;
        }
      } },
    ],
  });
}

// ── despesas fixas e subscrições ("Despesas fixas" nas ações dos Movimentos) ──
// As saídas que se repetem todos os meses (recurringExpenses no calc.js), com o total por mês e por ano.
// Carregar numa descrição mostra esses movimentos na tabela.
function recurringModal() {
  const list = recurringExpenses();
  const perMonth = round2(list.reduce((s, x) => s + x.amount, 0));
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Saídas que se repetem todos os meses (renda, luz, telemóvel, ginásio, subscrições…), encontradas nos
      movimentos deste mês e dos 12 anteriores, em todas as contas. As que mudam de valor de mês para mês (ex.: luz) estão marcadas com
      <span class="badge approx" style="margin-left:0">≈</span> e contam pelo valor habitual. Carrega numa descrição para ver esses movimentos.</div>
    ${list.length ? `
      <div class="preview-box">Por mês: <b class="neg">${eur(perMonth)}</b> · por ano: <b class="neg">${eur(perMonth * 12)}</b>
        · ${list.length} ${list.length === 1 ? 'despesa' : 'despesas'}</div>
      <div class="table-wrap grid-scroll"><table class="data">
        <thead><tr><th>Descrição</th><th class="num">Por mês</th><th class="num">Por ano</th></tr></thead>
        <tbody>${list.map(x => `<tr>
          <td><button class="link-btn" style="text-align:left" data-recurring="${esc(x.key)}">${esc(x.description)}</button>
            <div class="li-sub">${esc(x.category || '—')} · ${esc(accountName(x.account_id))} · última a ${dateLabel(x.last)}
              · em ${x.months} meses</div></td>
          <td class="num">${eur(x.amount)}${x.variable ? `<span class="badge approx" title="Varia entre ${eur(x.min)} e ${eur(x.max)}">≈</span>` : ''}</td>
          <td class="num">${eurShort(x.amount * 12)}</td>
        </tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">Ainda não há despesas que se repitam todos os meses.<br>
          São precisos movimentos de pelo menos 3 meses (podes importar os extratos com o "Importar" dos Movimentos).</div>`}`;
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-recurring]');
    if (b) showMovementsMatching(b.dataset.recurring);
  });
  modal.open({ title: 'Despesas fixas e subscrições', body, wide: true, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
}

// ── calendário do mês ("Calendário" nas ações dos Movimentos; monthCalendar no calc.js) ──
// As entradas e saídas habituais no dia em que costumam acontecer e o saldo previsto no fim de cada dia, na conta do filtro
// (ou em todas). No PC é uma grelha de segunda a domingo; no telemóvel, uma lista só com os dias que têm alguma coisa.
const CAL_WEEKDAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const CAL_STATE = { done: 'já aconteceu', due: 'por vir', late: 'atrasada: ainda não saiu', missed: 'ainda não veio (não conta)',
  scheduled: 'já registado' };
function calendarModal() {
  const c = monthCalendar(S.movAccount);
  const item = it => `<div class="cal-item ${it.state}" title="${esc(it.description)} · ${CAL_STATE[it.state]}">
    <b class="${it.sign > 0 ? 'pos' : 'neg'}">${eurSignedShort(it.sign * it.amount)}</b> ${esc(it.description)}</div>`;
  const cell = d => {
    const cls = [d.date === c.today && 'cal-today', d.date === c.low?.date && 'cal-low', !d.items.length && d.date !== c.today
      && d.date !== c.low?.date && 'cal-quiet'].filter(Boolean).join(' ');
    return `<div class="cal-day ${cls}"><div class="cal-num"><span class="cal-wd">${CAL_WEEKDAYS[d.weekday]}</span> ${d.day}</div>
      ${d.items.map(item).join('')}
      ${d.balance !== null ? `<div class="cal-bal ${d.balance < 0 ? 'neg' : ''}" title="Saldo previsto no fim do dia">${eurShort(d.balance)}</div>` : ''}</div>`;
  };
  const lead = c.days[0].weekday;
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">${esc(S.movAccount ? accountName(S.movAccount) : 'Todas as contas')}: as entradas e saídas que se repetem todos os
      meses, no dia em que costumam acontecer, e por baixo o saldo previsto no fim de cada dia, com os gastos do dia a dia repartidos pelos
      dias que faltam. É uma estimativa, como a previsão para o fim do mês.</div>
    ${c.low ? `<div class="preview-box">Dia mais apertado: <b>${CAL_WEEKDAYS[c.days[Number(c.low.date.slice(8)) - 1].weekday]}
      ${dateLabel(c.low.date)}</b>, com <b class="${c.low.balance < 0 ? 'neg' : ''}">${eur(c.low.balance)}</b>
      · no fim do mês: <b class="${c.total < 0 ? 'neg' : ''}">${eur(c.total)}</b></div>` : ''}
    <div class="cal-grid">${CAL_WEEKDAYS.map(w => `<div class="cal-head">${w}</div>`).join('')}
      ${'<div class="cal-day cal-pad"></div>'.repeat(lead)}${c.days.map(cell).join('')}</div>
    <div class="chart-note">Cinzento: já aconteceu. Riscado: uma entrada habitual que ainda não veio (não conta no saldo).
      As saídas atrasadas ficam no dia de hoje.</div>`;
  modal.open({ title: `Calendário de ${monthLabel(c.month)}`, body, wide: true, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
}

// ════════ UMA CATEGORIA A FUNDO (categoryDetail no calc.js) ════════
// O nome de uma categoria que abre a janela dela: um botão com ar de texto. to = o último dos 12 meses (AAAA-MM)
function catLink(category, direction, to) {
  return `<button type="button" class="cat-link" data-cat-open="${esc(category)}" data-cat-dir="${direction}" data-cat-to="${to}"
    title="Ver esta categoria a fundo">${esc(category)}</button>`;
}
// A partir dos Movimentos, os 12 meses acabam no mês escolhido; num ano, em dezembro (no atual, neste mês); em "Sempre", neste mês
function movCatTo() {
  if (S.movMode === 'month') return S.movAnchor;
  const y = S.movAnchor.slice(0, 4);
  return S.movMode === 'year' && y !== thisMonth().slice(0, 4) ? `${y}-12` : thisMonth();
}
// O gráfico "Gastos por categoria": carregar numa barra, ou no nome ao lado, abre a categoria. É um clique no <canvas> e não o
// onClick do Chart.js, que não apanha os nomes (estão fora da área das barras). movChartCats = as categorias à vista, por ordem;
// a barra "Outras" (as mais pequenas juntas) não está lá, porque não é uma categoria.
let movChartCats = [];
$('#chart-mov-cat').addEventListener('click', e => {
  const y = charts['chart-mov-cat']?.scales.y;
  if (!y || e.offsetY < y.top || e.offsetY > y.bottom) return;
  const category = movChartCats[y.getValueForPixel(e.offsetY)];
  if (category !== undefined) categoryModal(category, 'out', movCatTo());
});

// Um movimento numa lista de uma janela (a da categoria e a do dia): o que foi, um texto por baixo, o valor e o ✎ para o abrir
function moveRow(t, sub, value, cls = '') {
  return `<div class="mini-row"><div class="mini-main"><div class="li-name">${esc(t.description || t.category)}</div><div class="li-sub">${sub}</div></div>
    <b class="num ${cls}">${value}</b>
    <button class="icon-btn" data-edit-tx="${esc(t.id)}" aria-label="Editar movimento ${esc(t.description || t.category)}">✎</button></div>`;
}

function categoryModal(category, direction = 'out', to = thisMonth()) {
  const c = categoryDetail(category, direction, to), out = direction === 'out', now = thisMonth();
  const span = to === now ? 'Nos últimos 12 meses' : `Nos 12 meses até ${monthLabel(to)}`;
  const box = (label, value, sub = '') => `<div><span>${label}</span><b>${value}</b>${sub ? `<span class="li-sub">${sub}</span>` : ''}</div>`;
  const budget = c.budget ? `orçamento: ${eurShort(c.budget.amount)} por ${c.budget.period === 'year' ? 'ano' : 'mês'}` : '';
  const body = document.createElement('div');
  body.className = 'cat-window';
  body.innerHTML = `
    <div class="modal-hint">${out ? 'Gastos' : 'Entradas'} em todas as contas, ${out ? 'já sem o que te devolveram' : 'sem contar os reembolsos'}.</div>
    ${!c.count ? `<div class="empty">Sem ${out ? 'gastos' : 'entradas'} nesta categoria ${to === now ? 'nos últimos 12 meses' : `nos 12 meses até ${monthLabel(to)}`}.</div>` : `
    <div class="cat-nums">
      ${box('Média por mês', c.avg === null ? '—' : eur(c.avg), [c.avg === null ? 'ainda sem um mês completo'
        : c.avgMonths === 1 ? 'só 1 mês completo' : `${c.avgMonths} meses completos`, budget].filter(Boolean).join(' · '))}
      ${box(span, eur(c.total), plural(c.count, 'movimento', 'movimentos'))}
      ${box('Mês com mais', eur(c.top.amount), monthLabel(c.top.month))}
    </div>
    <div class="chart-box"><canvas id="chart-category" role="img" aria-label="${esc(`${category}, mês a mês`)}"></canvas></div>
    <div class="cat-cols">
      <div><div class="mini-title">${out ? 'Onde gastas mais' : 'De onde vem'}</div>
        ${c.places.map(p => `<div class="cat-place"><div class="cat-place-top"><span class="li-name">${esc(p.description || 'Sem descrição')}</span><b class="num">${eur(p.amount)}</b></div>
          <div class="progress"><div style="width:${Math.round(p.share * 100)}%"></div></div>
          <div class="li-sub">${plural(p.count, 'vez', 'vezes')} · ${Math.round(p.share * 100)}%</div></div>`).join('')}
        ${c.morePlaces ? `<div class="li-sub">e mais ${plural(c.morePlaces, 'descrição', 'descrições')}</div>` : ''}</div>
      <div><div class="mini-title">Os maiores movimentos</div>
        ${c.biggest.map(x => moveRow(x.t, `${dateLabel(x.t.date)} · ${esc(accountName(x.t.account_id))}`, eur(x.amount))).join('')}</div>
    </div>`}`;
  modal.open({ title: category, body, wide: true, onClose: () => dropChart('chart-category'), footer: [
    { label: 'Ver os movimentos', onClick: () => openMovements({ movMode: 'all', [out ? 'movCatOut' : 'movCatIn']: [category] }) },
    { label: 'Fechar', onClick: () => modal.close() }] });
  if (!c.count) return;
  dropChart('chart-category');   // se a janela anterior foi trocada por outra (o ✎ de um movimento), o gráfico dela ficou por apagar
  const name = out ? 'Gastos' : 'Entradas';
  drawChart('chart-category', {
    type: 'bar',
    data: { labels: c.months.map(m => monthShort(m.month)), datasets: [
      ...(c.avg ? [{ type: 'line', label: 'Média', data: c.months.map(() => c.avg), borderColor: INK, backgroundColor: INK, borderWidth: 1.5,
        borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0, pointStyle: 'line' }] : []),
      barDataset(name, c.months.map(m => m.amount), SERIES[out ? 1 : 0], { pointStyle: 'rect' }),
    ] },
    options: { interaction: INDEX_HOVER, scales: { x: catAxis(), y: moneyAxis({ beginAtZero: true }) },
      plugins: { legend: { position: 'top', align: 'end', labels: { usePointStyle: true, pointStyleWidth: 18 } }, tooltip: { callbacks: { label: tooltipMoney,
        title: i => { const m = c.months[i[0].dataIndex]; return monthLabel(m.month) + (m.month === now ? ' (ainda a meio)' : ''); } } } } },
  });
}

// Mostra na tabela dos Movimentos os que têm este texto: pesquisa em "Sempre", sem filtros de conta nem de categoria
function showMovementsMatching(text) {
  Object.assign(S, { movMode: 'all', movAccount: '', movCatIn: [], movCatOut: [], movSearch: text });
  $$('#mov-period-mode button').forEach(x => x.classList.toggle('active', x.dataset.mode === 'all'));
  $('#mov-search').value = text;
  modal.close();
  renderMovements();
  $('#mov-table').closest('.panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ════════ INVESTIMENTOS ════════
// Filtro: carteira completa ou um investimento
$('#inv-filter').addEventListener('change', e => { S.invFilter = e.target.value; renderInvestments(); });
// Ano / Sempre, as setas ‹ › e a grelha dos anos (openPeriodGrid, a mesma dos Movimentos)
$$('#inv-period-mode button').forEach(b => b.addEventListener('click', () => { S.invMode = b.dataset.mode; renderInvestments(); }));
$$('#inv-period-nav .nav-btn').forEach(b => b.addEventListener('click', () => {
  S.invYear = String(Number(S.invYear) + Number(b.dataset.step));
  renderInvestments();
}));
$('#inv-period-label').addEventListener('click', e => openPeriodGrid({ btn: e.currentTarget, mode: 'year', anchor: `${S.invYear}-01`,
  months: investmentMonths(), empty: 'Sem aportes, resgates nem valores', pick: m => { S.invYear = m.slice(0, 4); renderInvestments(); } }));

// ── o que está escolhido nos Investimentos (invView no calc.js): fica até fechar o separador, como nos Movimentos ──
// Ano / Sempre, o ano e o investimento do filtro ficam no sessionStorage ("ledger.invView"): um F5 não os perde; fechar o
// separador ou sair volta a "Sempre" e à carteira completa. Só se lê quando os dados chegam (antes, o renderInvestments tirava o
// investimento do filtro, que ainda não conhecia) e só se grava a partir daí.
const INV_VIEW_KEY = 'ledger.invView';
let invViewReady = false;
function applyInvView(v) { Object.assign(S, { invMode: v.mode, invYear: v.year, invFilter: v.filter }); }
function restoreInvView() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(INV_VIEW_KEY) || 'null'); } catch { /* estragado ou sem armazenamento */ }
  applyInvView(invView(saved));
  invViewReady = true;
}
function saveInvView() {
  if (!invViewReady) return;
  try { sessionStorage.setItem(INV_VIEW_KEY, JSON.stringify({ mode: S.invMode, year: S.invYear, filter: S.invFilter })); } catch { /* sem armazenamento */ }
}
function forgetInvView() {
  try { sessionStorage.removeItem(INV_VIEW_KEY); } catch { /* sem armazenamento */ }
  invViewReady = false;
  applyInvView(invView(null));
}
// Sem sessão, o que estava guardado era de quem saiu (como o forgetMovView; aqui, depois de o INV_VIEW_KEY existir)
if (!store.get('refreshToken')) forgetInvView();

// Explicação da rentabilidade anual (no cartão do ganho e no título da coluna "Por ano")
const ANNUAL_RETURN_TITLE = 'Rentabilidade anual: conta com a data de cada aporte e resgate (como a TIR). '
  + 'Só aparece com o valor registado e pelo menos 1 ano desde o primeiro aporte.';
// Num ano escolhido: o ganho do ano e o das vendas (no cartão, por baixo do vendido e na nota da tabela)
const YEAR_GAIN_TITLE = 'Ganho no ano: o valor no fim − o valor no início − (aportes − resgates).';
const SOLD_GAIN_TITLE = 'O ganho das vendas: o que resgataste menos a parte do custo que saiu com cada resgate (pelo custo médio). '
  + 'Sem comissões nem impostos.';

// Um cartão dos Investimentos: o nome, o valor (com a cor, cls) e o texto por baixo (com a explicação no title)
function invStat(id, label, value, sub, cls = '', title = '') {
  $(`#inv-${id}-label`).textContent = label;
  $(`#inv-${id}`).textContent = value;
  $(`#inv-${id}`).className = `stat-value${cls ? ` ${cls}` : ''}`;
  $(`#inv-${id}-sub`).textContent = sub;
  $(`#inv-${id}-sub`).title = title;
}
// "ganho de 120 €" ou "perda de 30 €" (o ganho das vendas)
const soldGainText = g => `${g >= 0 ? 'ganho' : 'perda'} de ${eur(Math.abs(g))}`;

// Desenha o separador Investimentos: resumo, 3 gráficos e 2 tabelas. Com um ano escolhido ("Ano"), os cartões e as tabelas são
// desse ano (investmentPeriod, como no Resumo do ano); os gráficos e a alocação ficam sempre iguais (desde o início, hoje).
function renderInvestments() {
  // no filtro, todos (os fechados com " (fechado)"): o histórico deles continua a ver-se
  S.invFilter = fillSelect($('#inv-filter'), investmentOptions([], true), S.invFilter, 'Carteira completa');
  const f = S.invFilter;
  // um ano sem dados (ex.: guardado antes de apagar os aportes, ou mudado à mão) volta ao de hoje
  const years = investmentYears();
  if (!years.includes(S.invYear)) S.invYear = thisMonth().slice(0, 4);
  const byYear = S.invMode === 'year', y = S.invYear;
  $$('#inv-period-mode button').forEach(x => x.classList.toggle('active', x.dataset.mode === S.invMode));
  $('#inv-period-nav').classList.toggle('hidden', !byYear);
  $('#inv-period-label').textContent = y;
  $('#inv-period-nav [data-step="-1"]').disabled = y === years[0];
  $('#inv-period-nav [data-step="1"]').disabled = y === years[years.length - 1];
  saveInvView();

  const p = byYear ? yearPeriod(y) : null;
  const period = byYear ? investmentPeriod(p) : null;          // todos (para a tabela)
  if (byYear) {
    const t = (f ? investmentPeriod(p, f) : period).total, n = monthRange(p.from, p.to).length;
    invStat('invested', `Investido em ${y}`, eur(t.in), `aportes · média ${eurShort(t.in / n)}/mês`);
    invStat('value', p.current ? 'Valor hoje' : `Valor no fim de ${y}`, eur(t.end), `no fim de ${Number(y) - 1}: ${eur(t.start)}`);
    invStat('gain', `Ganho / perda em ${y}`, eurSigned(t.gain), isFinite(t.ret) ? `${pct(t.ret)} no período` : '—', signClass(t.gain),
      `${YEAR_GAIN_TITLE} "No período": ${YEAR_RETURN_TITLE}`);
    invStat('year', `Vendido em ${y}`, eur(t.out), t.out > 0 ? `${soldGainText(t.soldGain)} nas vendas` : 'sem resgates', '',
      t.out > 0 ? SOLD_GAIN_TITLE : '');
  } else {
    const sum = f ? investmentSummary(f) : portfolioSummary();
    const now = thisMonth().slice(0, 4), yearMonths = monthRange(`${now}-01`, thisMonth());
    const yearContrib = netContributions(yearMonths, f).reduce((s2, x) => s2 + x, 0);
    const lastVal = D.valuations.filter(v => !f || v.investment_id === f).reduce((m, v) => (v.month > m ? v.month : m), '');
    // por baixo do ganho: a % sobre o investido e, com pelo menos 1 ano de histórico, a rentabilidade anual (annualReturn)
    const annual = annualReturn(f);
    invStat('invested', 'Total investido', eur(sum.invested), 'aportes − resgates');
    invStat('value', 'Valor atual', eur(sum.value), lastVal ? `último valor registado: ${monthLabel(lastVal)}` : 'sem valores registados — usa "Atualizar mês"');
    invStat('gain', 'Ganho / perda', eurSigned(sum.gain),
      isFinite(sum.gainPct) ? `${pct(sum.gainPct)} sobre o investido${isFinite(annual) ? ` · ${pct(annual)} ao ano` : ''}` : '—',
      signClass(sum.gain), isFinite(annual) ? ANNUAL_RETURN_TITLE : '');
    invStat('year', 'Aportes este ano', eurSigned(round2(yearContrib)), `${now} · média ${eurShort(yearContrib / yearMonths.length)}/mês`);
  }

  renderAllocation(!f);

  // gráfico: valor vs investido ao longo do tempo
  const s = investmentSeries(f);
  drawChart('chart-inv-value', {
    type: 'line',
    data: { labels: s.months.map(monthShort), datasets: [
      lineDataset('Valor', s.value, SERIES[0]),
      lineDataset('Investido', s.invested, SERIES[1], { borderDash: [6, 4], stepped: 'before', tension: 0 }),
    ] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis({ beginAtZero: true }) },
      plugins: {
        legend: { position: 'top', align: 'end' },
        tooltip: { callbacks: { title: i => monthLabel(s.months[i[0].dataIndex]), label: tooltipMoney,
          footer: i => { const k = i[0].dataIndex, g = s.value[k] - s.invested[k]; return `Ganho/perda: ${eurSigned(g)}${s.invested[k] > 0 ? ` (${pct(g / s.invested[k])})` : ''}`; } } },
      },
    },
  }, 'Adiciona um investimento e usa "Atualizar mês" para registar aportes e o valor no fim de cada mês.');

  // gráfico: aportes líquidos por mês (últimos 12)
  const m12 = monthRange(addMonths(thisMonth(), -11), thisMonth());
  const c12 = netContributions(m12, f);
  drawChart('chart-inv-contrib', {
    type: 'bar',
    data: { labels: m12.map(monthShort), datasets: [barDataset('Aportes líquidos', c12, SERIES[0])] },
    options: {
      scales: { x: catAxis(), y: moneyAxis() },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => monthLabel(m12[i[0].dataIndex]), label: c => ` ${eurSigned(c.parsed.y)}` } } },
    },
  }, 'Sem aportes nos últimos 12 meses');

  // gráfico: ganho/perda acumulado (linha do zero mais visível)
  const gains = s.months.map((_, i) => round2(s.value[i] - s.invested[i]));
  drawChart('chart-inv-gain', {
    type: 'line',
    data: { labels: s.months.map(monthShort), datasets: [lineDataset('Ganho / perda', gains, SERIES[0])] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis({ grid: { color: c => (c.tick.value === 0 ? ZERO_LINE : GRID), drawTicks: false } }) },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => monthLabel(s.months[i[0].dataIndex]), label: c => ` ${eurSigned(c.parsed.y)}` } } },
    },
  }, 'O ganho aparece quando registares o valor dos investimentos');

  // tabela de investimentos (clicar no nome filtra a página por esse investimento); num ano, a do ano
  $('#inv-table-title').textContent = byYear ? `Os teus investimentos em ${y}` : 'Os teus investimentos';
  if (byYear && D.investments.length) renderInvYearTable(p, period);
  else renderInvAllTable();

  // tabela de aportes e resgates (os 300 mais recentes; num ano, só os desse ano)
  $('#imv-table-title').textContent = byYear ? `Aportes e resgates em ${y}` : 'Aportes e resgates';
  const moves = D.inv_moves.filter(x => (!f || x.investment_id === f) && (!byYear || x.date.slice(0, 4) === y)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300);
  $('#imv-table').innerHTML = moves.length ? `<table class="data">
    <thead><tr><th>Data</th><th>Investimento</th><th>Operação</th><th>Descrição</th><th class="num">Valor</th><th></th></tr></thead>
    <tbody>${moves.map(x => `<tr>
      <td class="date">${dateLabel(x.date)}</td>
      <td>${esc(investmentName(x.investment_id))}</td>
      <td><span class="badge ${x.move === 'contribution' ? 'in' : 'out'}">${x.move === 'contribution' ? 'Aporte' : 'Resgate'}</span>${x.approx ? '<span class="badge approx">≈</span>' : ''}</td>
      <td class="desc muted">${esc(x.description) || '—'}</td>
      <td class="num">${eur(x.amount)}</td>
      <td class="actions"><button class="icon-btn" data-edit-imv="${esc(x.id)}" aria-label="Editar">✎</button><button class="icon-btn del" data-del-imv="${esc(x.id)}" aria-label="Apagar">✕</button></td>
    </tr>`).join('')}</tbody></table>`
    : `<div class="empty">${byYear ? `Sem aportes nem resgates em ${y}.` : 'Sem aportes ou resgates registados.'}</div>`;
}

// A tabela dos investimentos de sempre: investido, valor, ganho, a rentabilidade por ano, o peso e o último valor registado. Os
// fechados ficam por baixo, num grupo que abre ("Investimentos fechados (n)"), como as contas fechadas
function renderInvAllTable() {
  const invs = sortByName(D.investments).map(i => ({ i, ...investmentSummary(i.id), annual: annualReturn(i.id) }));
  const open = invs.filter(x => !x.i.archived), closed = invs.filter(x => x.i.archived);
  const totalValue = invs.reduce((s2, x) => s2 + x.value, 0);
  const table = list => `<table class="data">
    <thead><tr><th>Investimento</th><th class="num">Investido</th><th class="num">Valor</th><th class="num">Ganho / perda</th><th class="num">%</th><th class="num" title="${ANNUAL_RETURN_TITLE}">Por ano</th><th class="num">Peso</th><th>Último valor</th><th></th></tr></thead>
    <tbody>${list.map(x => `<tr>
      <td><a href="#" class="li-name" style="color:inherit" data-inv-focus="${esc(x.i.id)}">${esc(x.i.name)}</a><div class="li-sub">${esc(x.i.inv_type)}</div></td>
      <td class="num">${eur(x.invested)}</td>
      <td class="num">${eur(x.value)}</td>
      <td class="num ${signClass(x.gain)}">${eurSigned(x.gain)}</td>
      <td class="num ${signClass(x.gain)}">${pct(x.gainPct)}</td>
      <td class="num ${isFinite(x.annual) ? signClass(x.annual) : 'muted'}">${pct(x.annual)}</td>
      <td class="num muted">${totalValue > 0 ? Math.round(x.value / totalValue * 100) + '%' : '—'}</td>
      <td class="date">${x.lastValMonth ? monthShort(x.lastValMonth) : '—'}</td>
      <td class="actions">${x.value > 0 ? `<button class="icon-btn" data-sell-inv="${esc(x.i.id)}" aria-label="Simular venda" title="Simular venda">€</button>` : ''}<button class="icon-btn" data-edit-inv="${esc(x.i.id)}" aria-label="Editar">✎</button></td>
    </tr>`).join('')}</tbody></table>`;
  $('#inv-table').innerHTML = !invs.length
    ? `<div class="empty">Ainda não tens investimentos.<br><button class="btn primary" data-action="inv-new">+ Investimento</button></div>`
    : (open.length ? table(open) : '<div class="empty">Os investimentos estão todos fechados.</div>')
      + (closed.length ? `<details class="closed-invs"><summary>Investimentos fechados (${closed.length})</summary>${table(closed)}</details>` : '');
}

// A tabela dos investimentos num ano (investmentPeriod, todos, como a de sempre): o valor no início e no fim, o investido, o
// vendido (com o ganho dessas vendas por baixo), o ganho e a rentabilidade no período, e o total com 2 ou mais (sem o ganho das
// vendas por baixo: o duplo sublinhado do total apanhava-o também; está no cartão "Vendido")
function renderInvYearTable(p, period) {
  const dash = '<span class="muted">—</span>';
  const sold = (x, sub) => (x.out ? `${eur(x.out)}${sub ? `<div class="li-sub">${soldGainText(x.soldGain)}</div>` : ''}` : dash);
  const cells = (x, sub = true) => `<td class="num">${eur(x.start)}</td><td class="num">${x.in ? eur(x.in) : dash}</td><td class="num">${sold(x, sub)}</td>
    <td class="num">${eur(x.end)}</td><td class="num ${signClass(x.gain)}">${eurSigned(x.gain)}</td>
    <td class="num ${isFinite(x.ret) ? signClass(x.ret) : 'muted'}">${pct(x.ret)}</td>`;
  const { rows, total } = period;
  $('#inv-table').innerHTML = rows.length ? `<table class="data">
    <thead><tr><th>Investimento</th><th class="num">Fim de ${Number(p.year) - 1}</th><th class="num">Investido</th><th class="num">Vendido</th>
      <th class="num">${p.current ? 'Hoje' : `Fim de ${p.year}`}</th><th class="num" title="${YEAR_GAIN_TITLE}">Ganho / perda</th>
      <th class="num" title="Rentabilidade no período: ${YEAR_RETURN_TITLE}">No período</th><th></th></tr></thead>
    <tbody>${rows.map(x => `<tr>
      <td><a href="#" class="li-name" style="color:inherit" data-inv-focus="${esc(x.id)}">${esc(x.name)}</a><div class="li-sub">${esc(x.type)}${findById('investments', x.id)?.archived ? ' · fechado' : ''}</div></td>
      ${cells(x)}
      <td class="actions"><button class="icon-btn" data-edit-inv="${esc(x.id)}" aria-label="Editar">✎</button></td>
    </tr>`).join('')}
    ${rows.length > 1 ? `<tr class="year-total"><td>Total</td>${cells(total, false)}<td></td></tr>` : ''}</tbody></table>
    <div class="chart-note year-note">${YEAR_GAIN_TITLE} Por baixo do vendido, ${SOLD_GAIN_TITLE.charAt(0).toLowerCase() + SOLD_GAIN_TITLE.slice(1)} "No período": ${YEAR_RETURN_TITLE}</div>`
    : `<div class="empty">Sem investimentos em ${p.year}.</div>`;
}

// Formulário de investimento (criar / editar / fechar / apagar). Como nas contas: um investimento com aportes, resgates ou
// valores não se apaga, fecha-se ("Investimento fechado", só a 0 €: primeiro regista-se a venda de tudo); fechado, sai dos
// aportes, do "Atualizar mês" e da tabela dos abertos, mas o histórico fica. Só se apaga um vazio (criado por engano); o servidor
// recusa também (409).
function investmentForm(inv = null, after) {
  const hasHistory = !!inv && investmentHasHistory(inv.id);
  const value = inv ? investmentSummary(inv.id).value : 0;
  const reserved = inv ? reservedTotal({ sourceId: inv.id, upTo: '9999-12-31' }) : 0;
  formModal({
    title: inv ? 'Editar investimento' : 'Novo investimento',
    values: inv ? { ...inv, archived: !!inv.archived } : { inv_type: 'ETF' },
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: ETF Mundial, PPR, Bitcoin' },
      { name: 'inv_type', label: 'Tipo', type: 'select', options: INVESTMENT_TYPES, required: true },
      { name: 'notes', label: 'Notas', type: 'textarea', placeholder: 'Corretora, objetivo, etc.' },
      ...(inv ? [{ name: 'archived', label: 'Investimento fechado', type: 'check',
        hint: 'Já vendeste tudo: deixa de aparecer nos aportes e no "Atualizar mês", mas o histórico fica e continua a contar nos '
          + 'gráficos e no Resumo do ano. Só se fecha a 0 €.'
          + (hasHistory ? ' Um investimento com aportes ou valores não se apaga: fecha-se.' : '')
          + (reserved > 0 && !inv.archived ? ` Tem ${eur(reserved)} reservados para metas: tira-os ou passa-os para outro sítio nas metas.` : '') }] : []),
    ],
    onSubmit: async v => {
      const closing = !!v.archived && !inv?.archived;
      if (closing && value >= 0.005) {
        throw new Error(`Ainda vale ${eur(value)}: para o fechar, regista primeiro a venda de tudo ("+ Aporte / Resgate", um resgate) `
          + 'e, se ainda sobrar valor, o valor 0 no "Atualizar mês".');
      }
      // o archived vai sempre (antes não ia, e gravar o investimento reabria-o)
      const res = await saveItems([{ kind: 'investment', id: inv?.id, name: v.name, inv_type: v.inv_type, notes: v.notes, archived: !!v.archived }]);
      toast(!inv ? 'Investimento criado' : closing ? 'Investimento fechado' : inv.archived && !v.archived ? 'Investimento reaberto' : 'Investimento atualizado');
      if (after) setTimeout(() => after(res.saved[0]), 50);
    },
    danger: inv && !hasHistory && { label: 'Apagar investimento', onClick: async () => {
      if (await confirmDialog(`Apagar <b>${esc(inv.name)}</b>?${reservationsNote(inv.id)} Só dá para anular nos segundos a seguir.`)) {
        try { await removeItem(inv.id, 'Investimento apagado'); } catch (e) { toast(e.message, true); }
      }
    } },
  });
}

// Formulário de um aporte ou resgate
function invMoveForm(mv = null) {
  // só os abertos (mais o do aporte que se edita): num fechado já não se põe nem tira dinheiro
  const opts = investmentOptions([mv?.investment_id]);
  if (!opts.length) {
    toast(D.investments.length ? 'Os investimentos estão todos fechados: cria um novo' : 'Primeiro cria um investimento');
    return investmentForm(null, () => invMoveForm());
  }
  const open = opts.find(o => o.value === S.invFilter);
  formModal({
    title: mv ? 'Editar operação' : 'Aporte / resgate',
    values: mv ? { ...mv } : { move: 'contribution', date: todayISO(), investment_id: open ? open.value : opts[0].value, amount: '' },
    fields: [
      { name: 'move', label: 'Operação', type: 'seg', required: true, options: [{ value: 'contribution', label: 'Aporte (pus dinheiro)' }, { value: 'withdrawal', label: 'Resgate (tirei dinheiro)' }] },
      { name: 'investment_id', label: 'Investimento', type: 'select', options: opts, required: true },
      { name: 'amount', label: 'Valor (€)', type: 'money', required: true, positive: true, half: true },
      { name: 'date', label: 'Data', type: 'date', required: true, half: true },
      { name: 'description', label: 'Descrição', type: 'text' },
      { name: 'approx', label: 'Valor aproximado', type: 'check' },
    ],
    onSubmit: async v => {
      await saveItems([{ kind: 'inv_move', id: mv?.id, ...v }]);
      toast('Guardado');
    },
    danger: mv && { label: 'Apagar', onClick: () => deleteImv(mv.id) },
  });
}
// Apagar um aporte/resgate (depois de confirmar)
async function deleteImv(id) {
  const x = findById('inv_moves', id);
  if (x && await confirmDialog(`Apagar ${x.move === 'contribution' ? 'o aporte' : 'o resgate'} de <b>${eur(x.amount)}</b> em ${esc(investmentName(x.investment_id))}?`)) {
    try { await removeItem(id, 'Registo apagado'); } catch (e) { toast(e.message, true); }
  }
}

// ── rotina mensal "Atualizar mês": aportes + valor no fim do mês, numa só grelha ──
// Apagar um valor na grelha apaga o valor desse mês; só grava valores que mudaram.
function investmentMonthGrid() {
  if (!D.investments.length) { toast('Primeiro cria um investimento'); return investmentForm(null, investmentMonthGrid); }
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Uma vez por mês (ou para meses antigos): regista quanto puseste ou tiraste e <b>quanto vale</b> cada investimento
      no fim do mês (vê na app do banco/corretora). É com estes valores que a app calcula o ganho ou perda.</div>
    <div class="field" style="max-width:220px"><label>Mês</label><input type="month" id="ig-month" value="${thisMonth()}"></div>
    <div class="grid-scroll"><table class="grid-edit"><thead><tr><th>Investimento</th><th style="text-align:right">Investido até ao mês</th><th style="width:150px">Novo aporte (+) / resgate (−)</th><th style="width:150px">Valor no fim do mês</th></tr></thead><tbody id="ig-rows"></tbody></table></div>
    <div class="form-error" id="ig-err"></div>`;

  const renderRows = () => {
    const m = $('#ig-month', body).value || thisMonth();
    const invs = monthGridInvestments(m);   // os abertos e os fechados com algo nesse mês (para o poder corrigir)
    if (!invs.length) { $('#ig-rows', body).innerHTML = '<tr><td colspan="4" class="muted">Nesse mês não há investimentos abertos.</td></tr>'; return; }
    $('#ig-rows', body).innerHTML = invs.map(i => {
      const cur = valuationFor(i.id, m), prev = lastValuationBefore(i.id, m);
      return `<tr data-id="${esc(i.id)}">
        <td>${esc(i.name)}<div class="li-sub">${esc(i.inv_type)}${i.archived ? ' · fechado' : ''}</div></td>
        <td class="num">${eur(investedUpTo(i.id, m))}</td>
        <td><input data-f="move" inputmode="decimal" placeholder="0"></td>
        <td><input data-f="value" inputmode="decimal" value="${numInput(cur?.value)}" placeholder="${prev ? 'antes: ' + eurShort(prev.value) : 'ex.: 1 234,56'}"></td>
      </tr>`;
    }).join('');
  };
  renderRows();
  $('#ig-month', body).addEventListener('change', renderRows);

  modal.open({
    title: 'Atualizar investimentos do mês', body, wide: true,
    footer: [
      { label: 'Cancelar', onClick: () => modal.close() },
      { label: 'Guardar mês', cls: 'primary', onClick: async e => {
        const m = $('#ig-month', body).value;
        const err = $('#ig-err', body);
        if (!m) return (err.textContent = 'Escolhe o mês');
        const items = [], deletes = [];
        for (const tr of $$('#ig-rows tr[data-id]', body)) {   // (sem a linha "não há investimentos abertos")
          const id = tr.dataset.id;
          const mvRaw = $('[data-f=move]', tr).value.trim(), valRaw = $('[data-f=value]', tr).value.trim();
          if (mvRaw) {
            const n = parseNum(mvRaw);
            if (isNaN(n) || n === 0) return (err.textContent = `Valor de aporte inválido em ${investmentName(id)}`);
            items.push({ kind: 'inv_move', investment_id: id, date: m === thisMonth() ? todayISO() : lastDayOf(m),
              move: n > 0 ? 'contribution' : 'withdrawal', amount: Math.abs(n), description: '' });
          }
          const cur = valuationFor(id, m);
          if (valRaw) {
            const v = parseNum(valRaw);
            if (isNaN(v) || v < 0) return (err.textContent = `Valor inválido em ${investmentName(id)}`);
            if (!cur || cur.value !== round2(v)) items.push({ kind: 'valuation', investment_id: id, month: m, value: v });
          } else if (cur) deletes.push(cur.id);
        }
        if (!items.length && !deletes.length) return (err.textContent = 'Não há nada para guardar');
        e.target.disabled = true; e.target.textContent = 'A guardar…';
        try {
          await saveItems(items, deletes);
          modal.close();
          toast(`${monthLabel(m)} guardado`);
        } catch (x) {
          err.textContent = x.message;
          e.target.disabled = false; e.target.textContent = 'Guardar mês';
        }
      } },
    ],
  });
}

// ── alocação por tipo (painel dos Investimentos; allocation no calc.js) ──
// Uma linha por tipo: barra com o peso de hoje (e uma marca no alvo, se houver), valor, % e, com alvo, quanto falta ou sobra.
// Só na carteira completa (show) e com algum valor.
function renderAllocation(show) {
  const list = show ? allocation() : [];
  const visible = list.some(a => a.value > 0);
  $('#alloc-panel').classList.toggle('hidden', !visible);
  if (!visible) return;
  const withTargets = list.some(a => a.target !== null);
  $('#alloc-sub').textContent = withTargets ? 'peso de hoje · alvo · quanto falta (+) ou sobra (−) para o alvo, com o valor de hoje'
    : 'peso de cada tipo na carteira · em "Alvos" podes dizer que percentagem queres em cada um';
  $('#alloc-list').innerHTML = list.map(a => `<div class="alloc-row">
    <span class="li-name">${esc(a.type)}</span>
    <div class="progress alloc-bar" role="progressbar" aria-label="${esc(a.type)}" aria-valuenow="${Math.round(a.share * 100)}" aria-valuemin="0" aria-valuemax="100">
      <div style="width:${a.share * 100}%"></div>${a.target !== null ? `<span class="alloc-target" style="left:${a.target}%" title="Alvo: ${a.target}%"></span>` : ''}</div>
    <span class="num alloc-value">${eur(a.value)}</span>
    <span class="num">${Math.round(a.share * 100)}%${a.target !== null ? ` <span class="muted">/ ${numInput(a.target)}%</span>` : ''}</span>
    <span class="num ${a.diff ? signClass(a.diff) : ''}">${a.diff === null ? '' : Math.abs(a.diff) < 1 ? '✓' : eurSigned(a.diff)}</span>
  </div>`).join('');
}

// Janela "Alvos": a percentagem que se quer em cada tipo de investimento (os que tens primeiro). Vazio = sem alvo; com algum,
// têm de somar 100%.
function allocTargetsModal() {
  const latest = Object.create(null), dupes = [];
  for (const t of [...D.alloc_targets].sort((a, b) => (a.updated_at || '').localeCompare(b.updated_at || ''))) {
    if (latest[t.inv_type]) dupes.push(latest[t.inv_type].id);   // alvos repetidos do mesmo tipo: fica o mais recente
    latest[t.inv_type] = t;
  }
  const now = Object.fromEntries(allocation().map(a => [a.type, a.share]));
  const types = [...new Set([...allocation().filter(a => a.value > 0).map(a => a.type), ...INVESTMENT_TYPES, ...Object.keys(latest)])];
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Que percentagem da carteira queres em cada tipo. Deixa vazio os que não te interessam; os preenchidos têm de
      somar 100%. Na página inicial aparece um aviso quando um tipo se afasta mais de 5 pontos do alvo.</div>
    <div class="grid-scroll"><table class="grid-edit budget-edit"><thead><tr><th>Tipo</th><th class="num">Hoje</th><th class="num">Alvo (%)</th></tr></thead>
      <tbody>${types.map(t => `<tr><td>${esc(t)}</td><td class="num">${now[t] ? Math.round(now[t] * 100) + '%' : '—'}</td>
        <td class="budget-limit"><input data-type="${esc(t)}" inputmode="decimal" placeholder="—" value="${latest[t] ? numInput(latest[t].pct) : ''}"
          aria-label="Alvo para ${esc(t)}"></td></tr>`).join('')}</tbody></table></div>
    <div class="modal-hint" id="alt-sum"></div>
    <div class="form-error" id="alt-err"></div>`;
  const values = () => $$('input[data-type]', body).map(i => ({ type: i.dataset.type, txt: i.value.trim(), n: parseNum(i.value.trim()) }));
  const showSum = () => {
    const total = round2(values().filter(v => v.txt && v.n > 0).reduce((s2, v) => s2 + v.n, 0));
    $('#alt-sum', body).textContent = total ? `Total: ${numInput(total)}%${Math.abs(total - 100) > 0.05 ? ' (tem de dar 100%)' : ' ✓'}` : '';
  };
  body.addEventListener('input', showSum);
  modal.open({
    title: 'Alvos da alocação', body, wide: true,
    footer: [
      { label: 'Cancelar', onClick: () => modal.close() },
      { label: 'Guardar', cls: 'primary', onClick: async e => {
        const items = [], deletes = [...dupes], bad = [];
        let total = 0;
        for (const v of values()) {
          const cur = latest[v.type];
          if (!v.txt) { if (cur) deletes.push(cur.id); continue; }
          if (!(v.n > 0 && v.n <= 100)) { bad.push(v.type); continue; }
          total += v.n;
          if (!cur || round2(v.n) !== cur.pct) items.push({ kind: 'alloc_target', id: cur?.id, inv_type: v.type, pct: round2(v.n) });
        }
        if (bad.length) return ($('#alt-err', body).textContent = `Valor inválido em: ${bad.join(', ')}`);
        if (total && Math.abs(round2(total) - 100) > 0.05) return ($('#alt-err', body).textContent = `Os alvos somam ${numInput(round2(total))}%: têm de dar 100%`);
        if (!items.length && !deletes.length) return modal.close();
        e.target.disabled = true;
        try {
          await saveItems(items, deletes);
          modal.close();
          toast('Alvos guardados');
        } catch (err) {
          $('#alt-err', body).textContent = err.message;
          e.target.disabled = false;
        }
      } },
    ],
  });
  showSum();
}

// ════════ CRÉDITOS ════════
// Desenha o separador Créditos: resumo, gráfico da dívida e um cartão por crédito
function renderLoans() {
  const loans = sortByName(D.loans);
  const total = round2(loans.reduce((s, l) => s + loanCurrent(l), 0));
  const principal = loans.reduce((s, l) => s + l.principal, 0);
  const active = loans.filter(l => loanCurrent(l) > 0);
  const lefts = active.map(loanMonthsLeft);

  $('#loan-total').textContent = eur(total);
  $('#loan-total-sub').textContent = plural(active.length, 'crédito ativo', 'créditos ativos');
  $('#loan-payments').textContent = eur(active.reduce((s, l) => s + (l.payment || 0), 0));
  // taxa de esforço (debtBurden): as prestações a dividir pela média das entradas dos últimos 12 meses
  const burden = debtBurden();
  $('#loan-payments-sub').innerHTML = 'soma dos créditos ativos' + (burden.ratio === null ? ''
    : ` · <span class="${{ ok: '', high: 'warn', over: 'neg' }[burden.level]}" title="${esc(`Taxa de esforço: as prestações a dividir pela média `
      + `das tuas entradas dos últimos ${burden.months} ${burden.months === 1 ? 'mês' : 'meses'} (${eur(burden.income)}/mês). Até 35% é confortável; `
      + `o Banco de Portugal usa 50% como limite nos créditos novos.`)}">${Math.round(burden.ratio * 100)}% das entradas</span>`);
  $('#loan-paid').textContent = eur(Math.max(0, principal - total));
  $('#loan-paid-sub').textContent = principal > 0 ? `${Math.round(Math.max(0, principal - total) / principal * 100)}% do montante inicial` : '—';
  // "Livre de dívidas em": o crédito que acaba mais tarde (— se algum não der para estimar)
  // "fim do contrato" quando todos os créditos ativos têm essa data; senão é uma estimativa pela fórmula
  $('#loan-free-sub').textContent = active.length && active.every(l => l.end_date) ? (active.length === 1 ? 'fim do contrato' : 'fim dos contratos') : 'estimativa';
  $('#loan-free').textContent = !active.length ? (loans.length ? 'Já estás!' : '—')
    : lefts.some(x => x === null) ? '—' : monthLabel(addMonths(thisMonth(), Math.max(...lefts)));

  const s = loanSeries();
  // Até 4 créditos: uma linha por crédito; mais do que isso: só a linha do total
  const datasets = s.perLoan.length <= 4
    ? s.perLoan.map((p, i) => lineDataset(p.loan.name, p.values, SERIES[i], { stepped: 'before', tension: 0 }))
    : [lineDataset('Total em dívida', s.total, SERIES[0], { stepped: 'before', tension: 0 })];
  drawChart('chart-loan', {
    type: 'line',
    data: { labels: s.months.map(monthShort), datasets },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: catAxis(), y: moneyAxis({ beginAtZero: true }) },
      plugins: {
        legend: { display: datasets.length > 1, position: 'top', align: 'end' },
        tooltip: { callbacks: { title: i => monthLabel(s.months[i[0].dataIndex]), label: tooltipMoney,
          footer: i => (datasets.length > 1 ? `Total: ${eur(s.total[i[0].dataIndex])}` : '') } },
      },
    },
  }, 'Adiciona um crédito e regista o saldo em dívida com "Atualizar mês".');

  $('#loan-list').innerHTML = loans.length ? loans.map(l => {
    const cur = loanCurrent(l);
    const paid = Math.max(0, l.principal - cur);
    const pctPaid = l.principal > 0 ? Math.min(100, paid / l.principal * 100) : 0;
    const left = loanMonthsLeft(l);
    const lastBal = D.loan_balances.filter(b => b.loan_id === l.id).reduce((m, b) => (b.month > m ? b.month : m), '');
    return `<div class="loan-card">
      <div class="loan-top">
        <div><div class="li-name">${esc(l.name)}</div><div class="li-sub">${esc(l.loan_type)}${l.lender ? ' · ' + esc(l.lender) : ''} · desde ${dateLabel(l.start_date)}</div></div>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="li-value">${eur(cur)}<div class="li-sub" style="text-align:right">em dívida${lastBal ? ' · ' + monthShort(lastBal) : ''}</div></div>
          <button class="icon-btn" data-edit-loan="${esc(l.id)}" aria-label="Editar">✎</button>
        </div>
      </div>
      <div>
        <div class="progress" role="progressbar" aria-valuenow="${Math.round(pctPaid)}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pctPaid}%"></div></div>
        <div class="progress-label" style="margin-top:6px"><span>${Math.round(pctPaid)}% pago (${eur(paid)})</span><span>montante inicial ${eur(l.principal)}</span></div>
      </div>
      <div class="loan-meta">
        <div><div class="k">Prestação</div><div class="v">${l.payment ? eur(l.payment) : '—'}</div></div>
        <div><div class="k">Taxa</div><div class="v">${l.rate !== undefined && l.rate !== null ? String(l.rate).replace('.', ',') + '%' : '—'}</div></div>
        <div><div class="k">Faltam</div><div class="v">${cur <= 0 ? 'pago ✓' : left === null ? '—' : `${Math.floor(left / 12)}a ${left % 12}m`}</div></div>
        <div><div class="k">${l.end_date ? 'Fim do contrato' : 'Fim previsto'}</div><div class="v">${cur <= 0 ? '—' : left === null ? '—' : monthShort(addMonths(thisMonth(), left))}</div></div>
      </div>
      ${cur > 0 ? `<div class="loan-actions"><button class="btn" data-sim-loan="${esc(l.id)}">Simular amortização</button></div>` : ''}
    </div>`;
  }).join('') : `<div class="empty">Sem créditos registados. Boa!<br>Se tiveres algum, adiciona-o para acompanhar a amortização.<br><button class="btn primary" data-action="loan-new">+ Crédito</button></div>`;

  renderLoanHistory();
}

// ── histórico de prestações de um crédito ──
$('#loan-history-select').addEventListener('change', e => { S.loanHistory = e.target.value; renderLoanHistory(); });

// Resumo, gráfico (capital vs juros de cada prestação) e tabela mês a mês com totais por ano
function renderLoanHistory() {
  const loans = sortByName(D.loans);
  $('#loan-history-panel').classList.toggle('hidden', !loans.length);
  if (!loans.length) return;
  // Por omissão mostra o crédito com mais dívida (normalmente o da casa)
  if (!loans.some(l => l.id === S.loanHistory)) S.loanHistory = [...loans].sort((a, b) => loanCurrent(b) - loanCurrent(a))[0].id;
  const sel = $('#loan-history-select');
  sel.innerHTML = loans.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  sel.value = S.loanHistory;
  sel.classList.toggle('hidden', loans.length < 2);

  const loan = findById('loans', S.loanHistory);
  const rows = loanHistory(loan);
  const year = thisMonth().slice(0, 4);
  const t = loanTotals(rows, year);
  const anyEstimated = rows.some(r => r.estimated);

  $('#loan-history-stats').innerHTML = `
    <div class="stat"><div class="stat-label">Prestações pagas</div><div class="stat-value">${eur(t.payments)}</div><div class="stat-sub">${plural(rows.filter(r => r.payment !== null).length, 'prestação registada', 'prestações registadas')}</div></div>
    <div class="stat"><div class="stat-label">Dos quais juros</div><div class="stat-value">${eur(t.interest)}</div><div class="stat-sub">${t.payments > 0 ? pct(t.interest / t.payments, 0).replace('+', '') + ' do que pagaste' : '—'}${anyEstimated ? ' · inclui estimativas' : ''}</div></div>
    <div class="stat"><div class="stat-label">Juros em ${year}</div><div class="stat-value">${eur(t.yearInterest)}</div><div class="stat-sub">prestações em ${year}: ${eur(t.yearPayments)}</div></div>
    <div class="stat"><div class="stat-label">Amortizações extra</div><div class="stat-value">${eur(t.extra)}</div><div class="stat-sub">${rows.filter(r => r.extra > 0).map(r => monthShort(r.month)).join(', ') || 'nenhuma registada'}</div></div>`;

  // Gráfico: cada barra é uma prestação, dividida em capital e juros (a amortização extra fica no tooltip,
  // porque uma barra de 5 000 € esmagaria as prestações normais)
  const chartRows = rows.filter(r => r.interest !== null).slice(-60);
  drawChart('chart-loan-pay', {
    type: 'bar',
    data: { labels: chartRows.map(r => monthShort(r.month)), datasets: [
      barDataset('Capital', chartRows.map(r => r.principal), SERIES[0], { stack: 'p' }),
      barDataset('Juros', chartRows.map(r => r.interest), SERIES[1], { stack: 'p' }),
    ] },
    options: {
      interaction: INDEX_HOVER,
      scales: { x: { ...catAxis(), stacked: true }, y: moneyAxis({ stacked: true, beginAtZero: true }) },
      plugins: {
        legend: { position: 'top', align: 'end' },
        tooltip: { callbacks: { title: i => monthLabel(chartRows[i[0].dataIndex].month), label: tooltipMoney,
          footer: i => { const r = chartRows[i[0].dataIndex];
            return [r.payment !== null ? `Prestação: ${eur(r.payment)}` : 'Prestação não registada (juros estimados)',
              ...(r.extra ? [`Amortização extra: ${eur(r.extra)}`] : [])]; } } },
      },
    },
  }, 'Regista o saldo em dívida e a prestação em "Atualizar mês" para ver quanto é juro e quanto é capital.');

  // Tabela: mais recente primeiro, com uma linha de total no início de cada ano
  const money = v => (v === null ? '<span class="muted">—</span>' : eur(v));
  const desc = [...rows].reverse();
  let html = '', curYear = null;
  for (const r of desc) {
    const y = r.month.slice(0, 4);
    if (y !== curYear) {
      curYear = y;
      const ty = loanTotals(rows.filter(x => x.month.startsWith(y)));
      html += `<tr class="year-row"><td>${y}</td><td class="num">${eur(ty.payments)}</td><td class="num">${eur(ty.interest)}</td>
        <td class="num">${eur(ty.principal)}</td><td class="num">${ty.extra ? eur(ty.extra) : ''}</td><td></td><td></td></tr>`;
    }
    html += `<tr>
      <td class="date">${monthLabel(r.month)}${r.extra ? '<span class="badge extra">extra</span>' : ''}</td>
      <td class="num">${money(r.payment)}</td>
      <td class="num">${r.interest === null ? money(null) : (r.estimated ? '≈ ' : '') + eur(r.interest)}</td>
      <td class="num">${money(r.principal)}</td>
      <td class="num ${r.extra ? 'pos' : 'muted'}">${r.extra ? eur(r.extra) : '—'}</td>
      <td class="num">${r.drop === null ? money(null) : eurSigned(-r.drop)}</td>
      <td class="num">${eur(r.balance)}</td>
    </tr>`;
  }
  $('#loan-history-table').innerHTML = rows.length ? `<table class="data">
    <thead><tr><th>Mês</th><th class="num">Prestação</th><th class="num">Juros</th><th class="num">Capital</th>
      <th class="num">Amortização extra</th><th class="num">Variação da dívida</th><th class="num">Dívida no fim do mês</th></tr></thead>
    <tbody>${html}</tbody></table>
    <div class="empty" style="text-align:left">Juros = prestação + amortização extra − quanto a dívida baixou no mês
      (se a prestação incluir seguros ou comissões, também contam aqui).${anyEstimated ? ' «≈» = sem prestação registada: estimado com a taxa do crédito.' : ''}</div>`
    : `<div class="empty">Ainda sem saldos registados para este crédito.<br><button class="btn primary" data-action="loan-month">Atualizar mês</button></div>`;
}

// Uma taxa (% por ano) como se escreve: com vírgula e sem o ruído das contas (3,1 + 0,5 dá 3,6 e não 3,6000000000000005)
const rateText = x => String(Math.round(x * 1000) / 1000).replace('.', ',');

// ── simulador de amortização antecipada (botão "Simular amortização" de cada crédito) ──
// Quanto se poupa em juros se se amortizar hoje parte do crédito, a reduzir a prestação ou o prazo
// (simulateEarlyRepayment no calc.js), e o que muda se a taxa subir (rateChange). É só uma simulação: não grava nada.
function earlyRepaymentModal(loan) {
  const title = `Simular amortização · ${loan.name}`;
  const base = simulateEarlyRepayment(loan, 0);
  if (!base) {
    return modal.open({ title, body: `<div class="modal-hint">Para simular, o crédito precisa da <b>taxa (TAN)</b> e da
      <b>prestação</b> ou do <b>fim do contrato</b>. Edita o crédito e preenche esses campos.</div>`,
      footer: [{ label: 'Fechar', onClick: () => modal.close() }, { label: 'Editar crédito', cls: 'primary', onClick: () => loanForm(loan) }] });
  }
  const term = n => `${Math.floor(n / 12)}a ${n % 12}m`;
  const end = n => monthShort(addMonths(thisMonth(), n));
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Quanto poupas em juros se amortizares hoje parte do crédito (em dívida: <b>${eur(base.balance)}</b>).
      As contas usam a taxa atual (TAN ${esc(String(loan.rate).replace('.', ','))}%) e o prazo que falta (${term(base.now.months)}), só com capital e
      juros: sem seguros nem outras despesas da prestação. Com taxa variável, os juros reais mudam a cada revisão da taxa.
      É só uma simulação: não grava nada.</div>
    <div class="field-row">
      <div class="field"><label for="sim-amount">Valor a amortizar (€)</label><input id="sim-amount" inputmode="decimal" placeholder="ex.: 5000"></div>
      <div class="field"><label for="sim-fee">Comissão (%)</label><input id="sim-fee" inputmode="decimal" placeholder="0">
        <div class="hint">Vê no contrato. Nos créditos à habitação é no máximo 0,5% (taxa variável) ou 2% (taxa fixa).</div></div>
    </div>
    <div id="sim-result"></div>
    <div class="field"><label for="sim-ret">E se investires esse dinheiro? Rentabilidade (% por ano)</label>
      <input id="sim-ret" inputmode="decimal" placeholder="ex.: 5">
      <div class="hint">Para comparar: quanto rendia o mesmo valor investido durante o prazo que falta, já com o imposto de 28% sobre o ganho.</div></div>
    <div id="sim-invest"></div>
    <div class="field"><label for="sim-rate">E se a taxa subir? Taxa nova (TAN %)</label>
      <input id="sim-rate" inputmode="decimal" placeholder="ex.: ${esc(rateText(loan.rate + 1))}">
      <div class="rate-steps">${[0.5, 1, 2].map(d => `<button type="button" class="btn" data-rate-step="${d}"
        title="${esc(`A taxa de hoje mais ${rateText(d)} ${d === 1 ? 'ponto' : 'pontos'}: ${rateText(loan.rate)}% → ${rateText(loan.rate + d)}%`)}">+${rateText(d)}%</button>`).join('')}</div>
      <div class="hint">Com o que está em dívida hoje, sem amortizar. Com taxa variável, a TAN é a Euribor mais o spread e o banco revê-a
        de 3, 6 ou 12 em 12 meses, mudando a prestação para manter o prazo. Os botões somam à taxa de hoje; também podes escrever uma
        mais baixa.</div></div>
    <div id="sim-rate-result"></div>`;

  // Tabela: hoje vs reduzir a prestação vs reduzir o prazo (sem valor escrito, as duas últimas colunas ficam com "—")
  const table = s => {
    const a = s?.byPayment, b = s?.byTerm, dash = '<td class="num">—</td>';
    const row = (label, now, f, cls = () => '') => `<tr><td>${label}</td><td class="num">${now}</td>${
      [a, b].map(c => (c ? `<td class="num ${cls(c)}">${f(c)}</td>` : dash)).join('')}</tr>`;
    return `<div class="table-wrap"><table class="data sim-table">
      <thead><tr><th></th><th class="num">Hoje</th><th class="num">Reduzir a prestação</th><th class="num">Reduzir o prazo</th></tr></thead>
      <tbody>
        ${row('Prestação', eur(base.now.payment), c => eur(c.payment))}
        ${row('Prazo que falta', term(base.now.months), c => term(c.months))}
        ${row('Fim previsto', end(base.now.months), c => end(c.months))}
        ${row('Juros até ao fim', eurShort(base.now.interest), c => eurShort(c.interest))}
        ${row('Poupança em juros', '—', c => eurShort(c.saved), () => 'pos')}
        ${row('Comissão', '—', () => eurShort(s.fee))}
        ${row('<b>Poupança líquida</b>', '—', c => `<b>${eurSignedShort(c.net)}</b>`, c => signClass(c.net))}
      </tbody></table></div>
      <div class="chart-note">Prestação = capital + juros. Reduzir o prazo poupa mais juros; reduzir a prestação deixa mais dinheiro
        livre todos os meses.</div>`;
  };
  // Amortizar ou investir (investComparison no calc.js): o ganho líquido do investimento no prazo que falta contra a poupança
  // líquida de amortizar e reduzir o prazo (a que poupa mais juros). Se o valor pagar o crédito todo, a conta não se faz.
  const invest = (amount, s) => {
    const txt = $('#sim-ret', body).value.trim(), ret = parseNum(txt), out = $('#sim-invest', body);
    if (txt && !(ret > -100 && ret <= 100)) return (out.innerHTML = '<div class="form-error">Rentabilidade inválida</div>');
    if (!(amount > 0) || !s) return (out.innerHTML = '');
    if (s.paidOff) {
      return (out.innerHTML = `<div class="chart-note">Com este valor pagas o crédito todo e deixas de pagar a prestação já no mês seguinte.
        Pagar o crédito equivale a ganhar a taxa dele (TAN ${esc(String(loan.rate).replace('.', ','))}%), garantido e sem imposto: investir só
        compensa se render mais do que isso, depois do imposto e com risco.</div>`);
    }
    const months = base.now.months, c = investComparison(s, amount, txt ? ret : NaN, months);
    const even = `Para investir render mais do que amortizar, o investimento tem de dar mais de
      <b>${c.breakEven.toFixed(1).replace('.', ',')}%</b> por ano (antes do imposto), todos os anos até ao fim do prazo. Amortizar é
      garantido; investir tem risco.`;
    if (!c.invest) return (out.innerHTML = `<div class="chart-note">${even}</div>`);
    out.innerHTML = `<div class="preview-box">Investidos durante ${term(months)} a ${esc(txt.replace('.', ','))}% por ano, os
      ${eur(amount)} rendiam <b class="${signClass(c.invest.net)}">${eurSigned(c.invest.net)}</b> depois do imposto${c.invest.tax ? ` (${eur(c.invest.tax)})` : ''}.
      Amortizar e reduzir o prazo poupa <b class="${signClass(c.amort)}">${eurSigned(c.amort)}</b> líquidos.
      <br>Com estes números, compensa mais <b>${c.better === 'invest' ? 'investir' : 'amortizar'}</b>.</div>
      <div class="chart-note">${even} Contas simplificadas: a taxa do crédito e a rentabilidade iguais até ao fim.</div>`;
  };
  const update = () => {
    const amount = parseNum($('#sim-amount', body).value), fee = parseNum($('#sim-fee', body).value);
    const out = $('#sim-result', body);
    invest(NaN, null);
    if ($('#sim-amount', body).value.trim() && !(amount > 0)) return (out.innerHTML = '<div class="form-error">Valor inválido</div>');
    if ($('#sim-fee', body).value.trim() && !(fee >= 0 && fee <= 100)) return (out.innerHTML = '<div class="form-error">Comissão inválida (0 a 100%)</div>');
    if (!(amount > 0)) return (out.innerHTML = table(null));
    const s = simulateEarlyRepayment(loan, amount, fee || 0);
    invest(amount, s);
    out.innerHTML = s.paidOff
      ? `<div class="preview-box">Com ${eur(amount)} pagas o crédito todo (estão em dívida ${eur(s.balance)}) e poupas
          <b class="pos">${eur(s.saved)}</b> de juros${s.fee ? `; com a comissão de ${eur(s.fee)}, a poupança líquida é <b>${eurSigned(s.net)}</b>` : ''}.</div>`
      : table(s);
  };
  // E se a taxa subir (rateChange no calc.js): a prestação nova com o mesmo prazo, os juros a mais até ao fim e a taxa de esforço.
  // A prestação é a de capital e juros, como na tabela de cima; com uma prestação registada diferente (com seguros, por exemplo),
  // também essa com a diferença. Pagar mais é mau: a diferença a subir fica a vermelho e a descer a verde (ao contrário do signClass).
  const worse = x => (x > 0.004 ? 'neg' : x < -0.004 ? 'pos' : '');
  const rateUpdate = () => {
    const txt = $('#sim-rate', body).value.trim(), out = $('#sim-rate-result', body);
    if (!txt) return (out.innerHTML = '');
    const c = rateChange(loan, parseNum(txt.replace('%', '')));
    if (!c) return (out.innerHTML = '<div class="form-error">Taxa inválida (0 a 100%)</div>');
    const pts = Math.round((c.newRate - c.rate) * 1000) / 1000;
    if (!pts) return (out.innerHTML = '<div class="chart-note">É a taxa de hoje: escreve outra ou usa os botões.</div>');
    const pct = x => `${Math.round(x * 100)}%`;
    const b = c.burden, cls = b && { ok: '', high: 'warn', over: 'neg' }[b.level];
    out.innerHTML = `<div class="preview-box">Com a TAN a <b>${esc(rateText(c.newRate))}%</b> (${pts > 0 ? '+' : '−'}${esc(rateText(Math.abs(pts)))}
      ${Math.abs(pts) === 1 ? 'ponto' : 'pontos'}), a prestação passa de ${eur(c.now.payment)} para <b>${eur(c.next.payment)}</b>
      (<b class="${worse(c.diff)}">${eurSigned(c.diff)}/mês</b>), com o mesmo prazo (${term(c.months)})${
        loan.payment > 0 && Math.abs(loan.payment - c.now.payment) >= 1 ? `; na que registaste, de ${eur(loan.payment)} para
        ${eur(loan.payment + c.diff)}` : ''}.
      <br>Até ao fim pagas ${c.extraInterest < 0 ? 'menos' : 'mais'} <b class="${worse(c.extraInterest)}">${eurShort(Math.abs(c.extraInterest))}</b>
      de juros: ${eurShort(c.next.interest)} em vez de ${eurShort(c.now.interest)}.
      ${b ? `<br>A taxa de esforço passa de ${pct(b.now)} para <b class="${cls}">${pct(b.next)}</b> das tuas entradas${
        b.level === 'over' ? ': mais de metade, acima do limite que o Banco de Portugal usa nos créditos novos' : b.level === 'high' ? ', acima dos 35% confortáveis' : ''}.` : ''}</div>
      <div class="chart-note">Contas simplificadas: a taxa nova igual até ao fim, só capital e juros (sem seguros nem outras despesas
        da prestação).</div>`;
  };
  body.addEventListener('click', e => {
    const step = e.target.closest('[data-rate-step]');
    if (!step) return;
    $('#sim-rate', body).value = rateText(loan.rate + Number(step.dataset.rateStep));
    rateUpdate();
  });
  body.addEventListener('input', () => { update(); rateUpdate(); });
  update();
  modal.open({ title, body, wide: true, footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
}

// Formulário de crédito (criar / editar / apagar)
function loanForm(loan = null, after) {
  formModal({
    title: loan ? 'Editar crédito' : 'Novo crédito',
    values: loan ? { ...loan } : { loan_type: 'Habitação', start_date: todayISO() },
    intro: loan ? '' : 'O saldo em dívida atual regista-se depois, em "Atualizar mês". Se não registares nenhum, assume-se o montante inicial.',
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: Crédito habitação' },
      { name: 'loan_type', label: 'Tipo', type: 'select', options: LOAN_TYPES, required: true, half: true },
      { name: 'lender', label: 'Banco / entidade', type: 'text', half: true },
      { name: 'principal', label: 'Montante inicial (€)', type: 'money', required: true, min: 0, half: true },
      { name: 'start_date', label: 'Data de início', type: 'date', required: true, half: true },
      { name: 'payment', label: 'Prestação mensal (€)', type: 'money', min: 0, half: true },
      { name: 'rate', label: 'Taxa anual (%)', type: 'number', min: 0, half: true, hint: 'TAN atual.' },
      { name: 'end_date', label: 'Fim do contrato (última prestação)', type: 'date',
        hint: 'Está no contrato ou no extrato. Com esta data, "Livre de dívidas" mostra o fim do contrato; sem ela, a app estima pela prestação e pela taxa (pouco fiável com taxa variável).' },
      { name: 'notes', label: 'Notas', type: 'textarea' },
    ],
    onSubmit: async v => {
      const res = await saveItems([{ kind: 'loan', id: loan?.id, ...v }]);
      toast(loan ? 'Crédito atualizado' : 'Crédito criado');
      if (after) setTimeout(() => after(res.saved[0]), 50);
    },
    danger: loan && { label: 'Apagar crédito', onClick: async () => {
      if (await confirmDialog(`Apagar <b>${esc(loan.name)}</b> e todo o histórico de saldos? Só dá para anular nos segundos a seguir.`)) {
        try { await removeItem(loan.id, 'Crédito apagado'); } catch (e) { toast(e.message, true); }
      }
    } },
  });
}

// Grelha "Atualizar mês" dos créditos: saldo em dívida, prestação e amortização extra de cada crédito num mês
function loanMonthGrid() {
  if (!D.loans.length) { toast('Primeiro adiciona um crédito'); return loanForm(null, loanMonthGrid); }
  const body = document.createElement('div');
  body.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  body.innerHTML = `
    <div class="modal-hint">Regista o <b>saldo em dívida</b> de cada crédito no fim do mês (aparece no extrato ou na app do banco),
      a <b>prestação</b> que pagaste e, se fizeste, a <b>amortização extraordinária</b>. Os juros do mês são calculados sozinhos:
      prestação + amortização extra − quanto a dívida baixou. Podes escolher meses antigos para reconstituir o histórico.
      Quando acabares de pagar um crédito, escreve 0.</div>
    <div class="field" style="max-width:220px"><label>Mês</label><input type="month" id="lg-month" value="${thisMonth()}"></div>
    <div class="grid-scroll"><table class="grid-edit"><thead><tr><th>Crédito</th><th style="text-align:right">Saldo anterior</th><th style="width:130px">Saldo em dívida</th><th style="width:110px">Prestação paga</th><th style="width:110px">Amortização extra</th><th style="text-align:right">Juros do mês</th></tr></thead><tbody id="lg-rows"></tbody></table></div>
    <div class="form-error" id="lg-err"></div>`;
  const renderRows = () => {
    const m = $('#lg-month', body).value || thisMonth();
    $('#lg-rows', body).innerHTML = sortByName(D.loans).map(l => {
      const cur = loanBalanceFor(l.id, m);
      return `<tr data-id="${esc(l.id)}">
        <td>${esc(l.name)}<div class="li-sub">${esc(l.loan_type)}</div></td>
        <td class="num">${eur(loanBalanceAt(l, addMonths(m, -1)))}</td>
        <td><input data-f="balance" inputmode="decimal" value="${numInput(cur?.balance)}" placeholder="ex.: 120 000"></td>
        <td><input data-f="payment" inputmode="decimal" value="${numInput(cur?.payment ?? l.payment)}" placeholder="opcional"></td>
        <td><input data-f="extra" inputmode="decimal" value="${numInput(cur?.extra)}" placeholder="0"></td>
        <td class="num" data-f="interest" data-before="${loanBalanceAt(l, addMonths(m, -1))}">—</td>
      </tr>`;
    }).join('');
    updateInterest();
  };
  // Juros do mês, calculados enquanto escreves: prestação + extra − (saldo anterior − saldo novo)
  const updateInterest = () => {
    for (const tr of $$('#lg-rows tr', body)) {
      const cell = $('[data-f=interest]', tr);
      const b = parseNum($('[data-f=balance]', tr).value), p = parseNum($('[data-f=payment]', tr).value);
      const x = parseNum($('[data-f=extra]', tr).value) || 0;
      cell.textContent = isNaN(b) || isNaN(p) ? '—' : eur(round2(p + x - (Number(cell.dataset.before) - b)));
    }
  };
  renderRows();
  $('#lg-month', body).addEventListener('change', renderRows);
  body.addEventListener('input', updateInterest);

  modal.open({
    title: 'Atualizar créditos do mês', body, wide: true,
    footer: [
      { label: 'Cancelar', onClick: () => modal.close() },
      { label: 'Guardar mês', cls: 'primary', onClick: async e => {
        const m = $('#lg-month', body).value;
        const err = $('#lg-err', body);
        if (!m) return (err.textContent = 'Escolhe o mês');
        const items = [], deletes = [];
        for (const tr of $$('#lg-rows tr', body)) {
          const id = tr.dataset.id, cur = loanBalanceFor(id, m);
          const bRaw = $('[data-f=balance]', tr).value.trim(), pRaw = $('[data-f=payment]', tr).value.trim();
          const xRaw = $('[data-f=extra]', tr).value.trim();
          if (!bRaw) { if (cur) deletes.push(cur.id); continue; }
          const b = parseNum(bRaw), p = pRaw ? parseNum(pRaw) : null, x = xRaw ? parseNum(xRaw) : null;
          if (isNaN(b) || b < 0) return (err.textContent = `Saldo inválido em ${loanName(id)}`);
          if (p !== null && (isNaN(p) || p < 0)) return (err.textContent = `Prestação inválida em ${loanName(id)}`);
          if (x !== null && (isNaN(x) || x < 0)) return (err.textContent = `Amortização extra inválida em ${loanName(id)}`);
          items.push({ kind: 'loan_balance', loan_id: id, month: m, balance: b, payment: p, extra: x });
        }
        if (!items.length && !deletes.length) return (err.textContent = 'Não há nada para guardar');
        e.target.disabled = true; e.target.textContent = 'A guardar…';
        try {
          await saveItems(items, deletes);
          modal.close();
          toast(`${monthLabel(m)} guardado`);
        } catch (x) {
          err.textContent = x.message;
          e.target.disabled = false; e.target.textContent = 'Guardar mês';
        }
      } },
    ],
  });
}

// ════════ PATRIMÓNIO (IMÓVEIS) ════════
// Desenha o separador Património: resumo e tabela dos imóveis
function renderProperties() {
  const props = sortByName(D.properties).map(p => ({ p, ...propertySummary(p) }));
  const total = propertiesTotal();
  const withPrice = props.filter(x => x.gain !== null);
  const gain = round2(withPrice.reduce((s, x) => s + x.gain, 0));
  const bought = withPrice.reduce((s, x) => s + x.p.purchase_price, 0);
  // cada crédito conta uma só vez, mesmo que esteja associado a dois imóveis
  const loans = new Map(props.filter(x => x.loan).map(x => [x.loan.id, x.debt]));
  const debt = round2([...loans.values()].reduce((s, v) => s + v, 0));

  $('#prop-total').textContent = eur(total);
  $('#prop-total-sub').textContent = `${props.length} imóvel(is)`;
  $('#prop-gain').textContent = withPrice.length ? eurSigned(gain) : '—';
  $('#prop-gain').className = 'stat-value ' + (withPrice.length ? signClass(gain) : '');
  $('#prop-gain-sub').textContent = withPrice.length ? `${bought > 0 ? pct(gain / bought) + ' ' : ''}sobre o preço de compra` : 'preenche o preço de compra';
  $('#prop-debt').textContent = debt ? '−' + eur(debt) : eur(0);
  $('#prop-equity').textContent = eur(round2(total - debt));
  $('#prop-equity-sub').textContent = !(total > 0 && debt > 0) ? 'valor − crédito'
    : debt > total ? 'a dívida é maior que o valor' : `${Math.round((total - debt) / total * 100)}% já é teu`;

  $('#prop-table').innerHTML = props.length ? `<table class="data">
    <thead><tr><th>Imóvel</th><th class="num">Valor atual</th><th class="num">Preço de compra</th><th class="num">Valorização</th>
      <th>Crédito associado</th><th class="num">Capital próprio</th><th>Atualizado</th><th></th></tr></thead>
    <tbody>${props.map(x => `<tr>
      <td><div class="li-name">${esc(x.p.name)}</div><div class="li-sub">${esc(x.p.prop_type)}${x.p.purchase_date ? ' · desde ' + dateLabel(x.p.purchase_date) : ''}</div></td>
      <td class="num">${eur(x.p.value)}</td>
      <td class="num">${x.gain === null ? '<span class="muted">—</span>' : eur(x.p.purchase_price)}</td>
      <td class="num ${x.gain === null ? '' : signClass(x.gain)}">${x.gain === null ? '<span class="muted">—</span>' : eurSigned(x.gain) + (isFinite(x.gainPct) ? ` <span class="muted">(${pct(x.gainPct)})</span>` : '')}</td>
      <td>${x.loan ? `${esc(x.loan.name)}<div class="li-sub">${eur(x.debt)} em dívida</div>` : '<span class="muted">—</span>'}</td>
      <td class="num">${eur(x.equity)}</td>
      <td class="date">${x.p.updated_at ? dateLabel(x.p.updated_at.slice(0, 10)) : '—'}</td>
      <td class="actions"><button class="icon-btn" data-edit-prop="${esc(x.p.id)}" aria-label="Editar">✎</button></td>
    </tr>`).join('')}</tbody></table>
    <div class="empty" style="text-align:left">O valor atual conta para o património líquido da página inicial; o crédito associado já está em "Créditos".
      Quando o valor mudar (avaliação do banco, anúncios de casas parecidas…), carrega em ✎ e atualiza-o.</div>`
    : `<div class="empty">Ainda não tens imóveis registados.<br>Adiciona a tua casa com o valor que achas que vale hoje.<br><button class="btn primary" data-action="prop-new">+ Imóvel</button></div>`;
}

// Formulário de imóvel (criar / editar / apagar)
function propertyForm(prop = null) {
  const loanOpts = [{ value: '', label: 'Nenhum' }, ...sortByName(D.loans).map(l => ({ value: l.id, label: l.name }))];
  formModal({
    title: prop ? 'Editar imóvel' : 'Novo imóvel',
    values: prop ? { ...prop, loan_id: prop.loan_id || '' } : { prop_type: 'Habitação própria', loan_id: D.loans.find(l => l.loan_type === 'Habitação')?.id || '' },
    fields: [
      { name: 'name', label: 'Nome', type: 'text', required: true, placeholder: 'ex.: Casa, Apartamento T2' },
      { name: 'prop_type', label: 'Tipo', type: 'select', options: PROPERTY_TYPES, required: true, half: true },
      { name: 'value', label: 'Valor atual (€)', type: 'money', required: true, min: 0, half: true,
        hint: 'Quanto achas que vale hoje (avaliação do banco, preço de casas parecidas…). É este valor que entra no património líquido.' },
      { name: 'purchase_price', label: 'Preço de compra (€)', type: 'money', min: 0, half: true },
      { name: 'purchase_date', label: 'Data de compra', type: 'date', half: true },
      { name: 'loan_id', label: 'Crédito associado', type: 'select', options: loanOpts,
        hint: 'Opcional. Serve para mostrar o capital próprio (valor − dívida). A dívida já conta em "Créditos em dívida", não é descontada duas vezes.' },
      { name: 'notes', label: 'Notas', type: 'textarea' },
    ],
    onSubmit: async v => {
      await saveItems([{ kind: 'property', id: prop?.id, ...v }]);
      toast(prop ? 'Imóvel atualizado' : 'Imóvel adicionado');
    },
    danger: prop && { label: 'Apagar imóvel', onClick: async () => {
      if (await confirmDialog(`Apagar <b>${esc(prop.name)}</b>? Só dá para anular nos segundos a seguir.`)) {
        try { await removeItem(prop.id, 'Imóvel apagado'); } catch (e) { toast(e.message, true); }
      }
    } },
  });
}

// ════════ RESUMO DO ANO ════════
// O ano num relance (yearSummary no calc.js): num ano que já acabou, o ano inteiro; no ano atual, de janeiro até hoje.
// As setas mudam de ano e "Imprimir / PDF" abre a janela de impressão do browser, onde se escolhe a impressora ou
// guardar em PDF (o que se imprime está no fim do style.css).
$$('#year-nav .nav-btn').forEach(b => b.addEventListener('click', () => {
  const years = summaryYears(), i = years.indexOf(S.year) + Number(b.dataset.step);
  if (i >= 0 && i < years.length) { S.year = years[i]; renderYear(); }
}));

// Explicação da rentabilidade no período (no título da coluna "No período" e na nota por baixo dos investimentos)
const YEAR_RETURN_TITLE = 'o ganho a dividir pelo valor no início mais os aportes líquidos, cada um a contar só pela parte do período '
  + 'em que esteve investido. Não é ao ano.';

// "Para onde foi o dinheiro": o diagrama de fluxo do Resumo do ano, em SVG (moneyFlow no calc.js dá os números). À
// esquerda, de onde veio; ao meio, o total; à direita, para onde foi. A grossura de cada faixa é proporcional ao valor.
// As cores vêm das variáveis do tema (classes .flow-* no style.css) e os valores das funções eur* (respeitam o modo privado).
function flowDiagram(f) {
  const W = 720, NW = 10, SLOT = 34, GAP = 8, TOP = 34, BAR = 260;   // largura, nós, lugar de cada nome, intervalo, topo, altura do total
  const X = { left: 170, mid: 355, right: 540 }, k = BAR / f.total;
  // cada nó ocupa pelo menos SLOT (para o nome e o valor caberem), com o retângulo ao meio do seu lugar
  const column = list => {
    const slots = list.map(x => Math.max(SLOT, x.amount * k));
    return { list, slots, height: slots.reduce((s, h) => s + h, 0) + GAP * Math.max(0, list.length - 1) };
  };
  const L = column(f.sources), R = column(f.targets), inner = Math.max(L.height, R.height, BAR), H = TOP + inner + 8;
  const place = c => {
    let y = TOP + (inner - c.height) / 2;
    return c.list.map((x, i) => { const h = Math.max(2, x.amount * k), top = y + (c.slots[i] - h) / 2; y += c.slots[i] + GAP; return { ...x, y: top, h }; });
  };
  const band = (x0, a0, a1, x1, b0, b1) => {
    const xm = (x0 + x1) / 2, n = v => v.toFixed(1);
    return `M${n(x0)} ${n(a0)} C${n(xm)} ${n(a0)} ${n(xm)} ${n(b0)} ${n(x1)} ${n(b0)} L${n(x1)} ${n(b1)} C${n(xm)} ${n(b1)} ${n(xm)} ${n(a1)} ${n(x0)} ${n(a1)} Z`;
  };
  const midTop = TOP + (inner - BAR) / 2, label = x => esc(shortText(x.label, 20));
  const svg = [];
  let cum = midTop;
  for (const x of place(L)) {   // de onde veio: faixa até ao total, nó e nome à esquerda
    const h = x.amount * k;
    svg.push(`<path class="flow-band ${x.kind}" d="${band(X.left + NW, x.y, x.y + x.h, X.mid, cum, cum + h)}"><title>${esc(x.label)}: ${eur(x.amount)}</title></path>`,
      `<rect class="flow-node ${x.kind}" x="${X.left}" y="${x.y.toFixed(1)}" width="${NW}" height="${x.h.toFixed(1)}"/>`,
      `<text x="${X.left - 8}" y="${(x.y + x.h / 2 - 2).toFixed(1)}" text-anchor="end">${label(x)}</text>`,
      `<text class="sub" x="${X.left - 8}" y="${(x.y + x.h / 2 + 12).toFixed(1)}" text-anchor="end">${eurShort(x.amount)}</text>`);
    cum += h;
  }
  cum = midTop;
  for (const x of place(R)) {   // para onde foi: do total até ao nó, com o nome à direita
    const h = x.amount * k;
    svg.push(`<path class="flow-band ${x.kind}" d="${band(X.mid + NW, cum, cum + h, X.right, x.y, x.y + x.h)}"><title>${esc(x.label)}: ${eur(x.amount)}</title></path>`,
      `<rect class="flow-node ${x.kind}" x="${X.right}" y="${x.y.toFixed(1)}" width="${NW}" height="${x.h.toFixed(1)}"/>`,
      `<text x="${X.right + NW + 8}" y="${(x.y + x.h / 2 - 2).toFixed(1)}">${label(x)}</text>`,
      `<text class="sub" x="${X.right + NW + 8}" y="${(x.y + x.h / 2 + 12).toFixed(1)}">${eurShort(x.amount)}</text>`);
    cum += h;
  }
  const stock = f.sources.some(x => x.kind === 'stock');
  svg.push(`<rect class="flow-node mid" x="${X.mid}" y="${midTop.toFixed(1)}" width="${NW}" height="${BAR}"/>`,
    `<text class="mid-label" x="${X.mid + NW / 2}" y="${(midTop - 12).toFixed(1)}" text-anchor="middle">${stock ? 'Entradas e o que já tinhas' : 'Entradas'}: ${eurShort(f.total)}</text>`);
  // para os leitores de ecrã, o mesmo em texto
  const said = list => list.map(x => `${x.label} ${eurShort(x.amount)}`).join(', ');
  return `<div class="flow-wrap"><svg class="flow" viewBox="0 0 ${W} ${Math.ceil(H)}" role="img"
    aria-label="${esc(`De onde veio: ${said(f.sources)}. Para onde foi: ${said(f.targets)}.`)}">${svg.join('')}</svg></div>`;
}

// ── o mapa do ano (yearMap no calc.js): um calendário pequeno por mês e um quadradinho por dia, com a cor pelos gastos ──
const dayMonthLabel = iso => `${Number(iso.slice(8, 10))} de ${MONTHS_PT[Number(iso.slice(5, 7)) - 1]}`;
function yearMapPanel(m) {
  if (!m.top) return '';   // um ano sem gastos não tem mapa
  // Os 366 dias são botões, mas só um (o último) entra na ordem do Tab; as setas passam de dia em dia (ver o keydown)
  const last = m.days.filter(d => !d.state).pop().date;
  const cell = d => {
    if (d.state) return `<span class="ymap-day ${d.state}"></span>`;
    const label = `${CAL_WEEKDAYS[d.weekday]}, ${dateLabel(d.date)}: ${d.spent ? eur(d.spent) : 'sem gastos'}`;
    return `<button type="button" class="ymap-day l${d.level}" data-day="${d.date}" tabindex="${d.date === last ? 0 : -1}" title="${label}" aria-label="${label}"></button>`;
  };
  const months = MONTHS_SHORT.map((name, i) => {
    const days = m.days.filter(d => Number(d.date.slice(5, 7)) === i + 1), later = days.every(d => d.state === 'later');
    return `<div class="ymap-month${later ? ' later' : ''}"><div class="ymap-name">${name}</div>
      <div class="ymap-grid">${'<span></span>'.repeat(days[0].weekday)}${days.map(cell).join('')}</div></div>`;
  }).join('');
  // a legenda diz até quanto vai cada cor; com os valores escondidos, só "menos" e "mais"
  const levels = m.levels.filter(l => l > 0);
  const key = (l, text) => `<span><i class="ymap-day l${l}"></i>${text}</span>`;
  const legend = (m.levels.includes(0) ? key(0, 'sem gastos') : '') + (privateMode
    ? levels.map((l, i) => key(l, i === 0 ? 'menos' : i === levels.length - 1 ? 'mais' : '')).join('')
    : levels.map(l => key(l, l === 4 ? `mais de ${eurShort(m.limits[2])}` : `até ${eurShort(m.limits[l - 1])}`)).join(''));
  const s = m.streak;
  const facts = [`O dia com mais gastos foi ${dayMonthLabel(m.top.date)}: <b>${eur(m.top.spent)}</b>.`,
    m.free ? `Em ${plural(m.total, 'dia', 'dias')}, <b>${m.free}</b> sem gastos${s.days > 1
      ? ` (o máximo seguido: ${s.days} dias, de ${dayMonthLabel(s.from)} a ${dayMonthLabel(s.to)})` : ''}.` : 'Não houve nenhum dia sem gastos.'];
  return `<div class="panel year-section"><div class="panel-header"><div><div class="panel-title">Mapa do ano</div>
      <div class="li-sub">os gastos de cada dia: quanto mais forte a cor, mais gastaste<span class="no-print">. Carrega num dia para veres os movimentos</span></div></div></div>
    <div class="ymap" id="year-map">${months}</div>
    <div class="ymap-legend">${legend}</div>
    <div class="chart-note year-note">${facts.join(' ')} Sem investimentos nem amortizações, como nos Gastos.</div></div>`;
}
// As setas do teclado no mapa: ← → um dia, ↑ ↓ uma semana
$('#year-report').addEventListener('keydown', e => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], day = e.target.dataset?.day;
  if (!step || !day) return;
  e.preventDefault();
  const next = $(`#year-map [data-day="${addDays(day, step)}"]`);
  if (!next) return;
  $$('#year-map [tabindex="0"]').forEach(d => { d.tabIndex = -1; });   // com o Tab só se chega a um dia
  next.tabIndex = 0;
  next.focus();
});
// A janela de um dia: todos os movimentos dele, primeiro os gastos (dayDetail no calc.js)
function dayModal(date) {
  const d = dayDetail(date);
  const row = ({ t, amount }) => {
    const back = round2(t.amount - amount), transfer = t.direction === 'transfer';
    const sub = [transfer ? `${esc(accountName(t.account_id))} → ${esc(accountName(t.to_account_id))}` : `${esc(t.category)} · ${esc(accountName(t.account_id))}`,
      back > 0 && `devolveram-te ${eur(back)}`].filter(Boolean).join(' · ');
    return moveRow(t, sub, transfer ? eur(amount) : eurSigned(t.direction === 'in' ? amount : -amount), t.direction === 'in' ? 'pos' : t.direction === 'out' ? 'neg' : '');
  };
  modal.open({ title: `${CAL_WEEKDAYS[weekdayOf(date)]}, ${dayMonthLabel(date)} de ${date.slice(0, 4)}`,
    body: d.list.length ? `<div class="modal-hint">${d.spent ? `Gastos do dia: <b>${eur(d.spent)}</b>` : 'Sem gastos neste dia.'}</div><div>${d.list.map(row).join('')}</div>`
      : '<div class="empty">Sem movimentos neste dia.</div>',
    footer: [{ label: 'Fechar', onClick: () => modal.close() }] });
}

// ════════ RETROSPETIVA DO ANO (yearStory no calc.js; o <dialog id="story"> do index.html) ════════
// Os ecrãs passam-se com os botões, com as setas do teclado ou a carregar no ecrã (na parte esquerda volta atrás). Não andam
// sozinhos: cada pessoa lê ao seu ritmo. O <dialog> prende o foco e fecha com Esc; também fecha no ✕ e a carregar fora.
const story = { year: '', current: false, screens: [], i: 0 };
function openStory(year) {
  const s = yearStory(year);
  if (!s) return;
  Object.assign(story, s, { i: 0 });
  $('#story').setAttribute('aria-label', `Retrospetiva de ${s.year}`);
  $('#story').showModal();
  drawStory();
}
function closeStory() { if ($('#story').open) $('#story').close(); }
function stepStory(n) {
  const i = story.i + n;
  if (i < 0 || i >= story.screens.length) return;
  story.i = i;
  drawStory();
}
function drawStory() {
  const { screens, i } = story, last = i === screens.length - 1;
  $('#story-marks').innerHTML = screens.map((_, k) => `<span class="${k <= i ? 'on' : ''}"></span>`).join('');
  $('#story-screen').innerHTML = `<div class="story-in" data-story-screen="${screens[i].id}">${STORY_SCREENS[screens[i].id](screens[i], story)}</div>`;
  $('#story-screen').scrollTop = 0;   // num ecrã baixo, o anterior podia estar a meio: cada um começa em cima
  $('#story-count').textContent = `${i + 1} de ${screens.length}`;
  // o botão que deixa de servir passa o foco ao outro: num botão desativado, as setas do teclado deixavam de funcionar
  $('#story-prev').disabled = i === 0;
  $('#story-next').disabled = last;
  if (i === 0) $('#story-next').focus();
  else if (last) $('#story-prev').focus();
}
// O que se vê em cada ecrã. big = o número ou o nome em grande: a letra diminui com o comprimento (--chars), para caber numa linha
// (um nome comprido parte por palavras)
const storyBig = (text, cls = '') => `<div class="story-big ${cls}" style="--chars:${Math.max(8, ...text.split(' ').map(w => w.length))}">${esc(text)}</div>`;
const storyMoney = (text, cls = '') => `<div class="story-big money ${cls}" style="--chars:${Math.max(8, text.length)}">${text}</div>`;
const STORY_SCREENS = {
  start: (x, s) => `<div class="story-kicker">Retrospetiva</div>${storyBig(`O teu ${s.year}`)}
    <p>${x.count ? `${plural(x.count, 'movimento registado', 'movimentos registados')}${s.current ? ' até hoje' : ''}. ` : ''}Vamos ver como correu.</p>`,
  networth: (x, s) => {
    const from = x.startMonth === `${Number(s.year) - 1}-12` ? `no fim de ${Number(s.year) - 1}` : `no fim de ${monthLabel(x.startMonth)}`;
    return `<div class="story-kicker">O teu património líquido ${x.diff > 0 ? 'cresceu' : 'desceu'}</div>${storyMoney(eurSigned(x.diff))}
      <p>De ${eur(x.start)} ${from} para ${eur(x.end)} ${s.current ? 'hoje' : `no fim de ${s.year}`}${isFinite(x.share) ? ` (${pct(x.share, 0)})` : ''}.</p>${storyLine(x.series)}`;
  },
  month: x => {
    const max = Math.max(...x.bars.map(b => b.rate || 0));
    return `<div class="story-kicker">O mês em que poupaste mais</div>${storyBig(MONTHS_PT[Number(x.month.slice(5, 7)) - 1])}
      <p>Não gastaste ${eur(x.saved)}: <b>${Math.round(x.rate * 100)}%</b> do que entrou.</p>
      <div class="story-bars" aria-hidden="true">${x.bars.map(b => `<div class="story-bar${b.month === x.month ? ' best' : ''}">
        <i style="height:${b.rate ? Math.max(2, Math.round(b.rate / max * 100)) : 0}%"></i><span>${MONTHS_SHORT[Number(b.month.slice(5, 7)) - 1]}</span></div>`).join('')}</div>
      <p class="story-small">A taxa de poupança de cada mês completo.</p>`;
  },
  category: x => `<div class="story-kicker">A categoria do ano</div>${storyBig(x.category)}
    <p>${eur(x.amount)}: <b>${Math.round(x.share * 100)}%</b> dos teus gastos, ${eurShort(x.perMonth)} por mês em média.</p>
    ${x.top.length > 1 ? `<div class="story-top3">${x.top.map((c, k) => `<div class="${k ? '' : 'best'}"><span>${esc(c.category)}</span><span>${eurShort(c.amount)}</span>
      <i style="width:${Math.max(2, Math.round(c.amount / x.top[0].amount * 100))}%"></i></div>`).join('')}</div>` : ''}`,
  biggest: x => `<div class="story-kicker">O maior gasto</div>${storyMoney(eur(x.t.amount))}
    <p><b>${esc(x.t.description || x.t.category)}</b>${x.t.description ? ` (${esc(x.t.category)})` : ''}, a ${dayMonthLabel(x.t.date)}.</p>`,
  investments: x => `<div class="story-kicker">Os teus investimentos ${x.gain > 0 ? 'ganharam' : 'perderam'}</div>${storyMoney(eurSigned(x.gain))}
    <p>${isFinite(x.ret) ? `<b>${pct(x.ret)}</b> no período. ` : ''}${x.net > 0 ? `Puseste lá ${eur(x.net)}.` : x.net < 0 ? `Tiraste de lá ${eur(-x.net)}.` : ''}</p>
    ${x.best && x.best.gain > 0 ? `<p>O que ganhou mais: <b>${esc(x.best.name)}</b>, ${eurSigned(x.best.gain)}.</p>` : ''}`,
  end: (x, s) => `<div class="story-kicker">Num relance</div>${storyBig(`O teu ${s.year}`)}
    <dl class="story-list">${[['Entradas', eur(x.in)], ['Gastos', eur(x.out)], [x.saved < 0 ? 'Gastaste a mais' : 'Não gastaste', eur(Math.abs(x.saved)) + (x.saved > 0 && x.rate > 0 ? ` (${Math.round(x.rate * 100)}%)` : '')],
      x.gain !== null && ['Investimentos', eurSigned(x.gain)], x.networth !== null && [s.current ? 'Património hoje' : 'Património no fim', eur(x.networth)]]
      .filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <button type="button" class="story-btn full" data-action="story-year">Ver o Resumo do ano</button>
    <button type="button" class="story-again" data-action="story-again">Ver outra vez</button>`,
};
// A linha do património líquido, do início ao fim do ano (só o desenho: os números estão no texto por cima)
function storyLine(series) {
  if (series.length < 3) return '';
  const W = 320, H = 110, vals = series.map(x => x.value), min = Math.min(...vals), range = Math.max(...vals) - min || 1;
  const pts = vals.map((v, i) => [6 + i / (vals.length - 1) * (W - 12), H - 8 - (v - min) / range * (H - 16)].map(n => n.toFixed(1)));
  const [ex, ey] = pts[pts.length - 1];
  return `<svg class="story-line" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${pts.map(p => p.join(',')).join(' ')}"/><circle cx="${ex}" cy="${ey}" r="5"/></svg>`;
}
$('#story-close').addEventListener('click', closeStory);
$('#story-prev').addEventListener('click', () => stepStory(-1));
$('#story-next').addEventListener('click', () => stepStory(1));
$('#story').addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stepStory(e.key === 'ArrowRight' ? 1 : -1); }
});
$('#story').addEventListener('click', e => { if (e.target.id === 'story') closeStory(); });   // o fundo escuro à volta é do <dialog>
$('#story-screen').addEventListener('click', e => {
  if (e.target.closest('button')) return;
  const r = e.currentTarget.getBoundingClientRect();
  stepStory(e.clientX < r.left + r.width / 3 ? -1 : 1);
});
// O cartão da página inicial, de 15 de dezembro a 31 de janeiro (storyOffer no calc.js); o ✕ dispensa-o neste aparelho
function renderStoryCard() {
  const o = storyOffer(dismissedAlerts());
  $('#story-card').classList.toggle('hidden', !o);
  if (!o) return;
  $('#story-card').dataset.year = o.year;
  $('#story-card-title').textContent = `O teu ${o.year}${o.current ? ' até agora' : ''}`;
  $('#story-card-sub').textContent = 'O ano em poucos ecrãs: o património, o mês em que poupaste mais, a categoria do ano, o maior gasto e os investimentos.';
}
function dismissStory() {
  rememberDismissed(`story-${$('#story-card').dataset.year}`);
  renderStoryCard();
}

function renderYear() {
  const years = summaryYears();
  if (!years.includes(S.year)) S.year = years[years.length - 1];
  const k = years.indexOf(S.year);
  $('#year-label').textContent = S.year;
  $('#year-nav [data-step="-1"]').disabled = k <= 0;
  $('#year-nav [data-step="1"]').disabled = k >= years.length - 1;

  // n = meses para as médias: desde o primeiro movimento, se foi durante este ano (ver dataMonths no yearSummary)
  const r = yearSummary(S.year), p = r.period, t = r.totals, n = Math.max(1, p.dataMonths);
  const py = String(Number(p.year) - 1);
  $('#year-story').classList.toggle('hidden', !yearStory(S.year, r));
  const monthName = ym => MONTHS_PT[Number(ym.slice(5, 7)) - 1];
  const endMonth = Number(p.to.slice(5, 7));
  // com que se compara: o ano anterior inteiro ou, no ano atual, de janeiro até ao mesmo dia
  const prevShort = !p.prev ? '' : !p.current ? py : endMonth === 1 ? `jan ${py}` : `jan–${MONTHS_SHORT[endMonth - 1]} ${py}`;
  const prevTitle = !p.prev ? '' : p.current ? `De 1 de janeiro a ${dayMonthLabel(p.prev.end)} de ${py} (o mesmo período do ano anterior)` : `${py}, o ano inteiro`;
  const startHead = `Fim de ${py}`, endHead = p.current ? `Hoje (${dateLabel(p.end).slice(0, 5)})` : `Fim de ${p.year}`;
  const dash = '<span class="muted">—</span>';
  const change = (cur, base) => (base > 0 ? (cur - base) / base : NaN);

  const head = `<div class="year-head">
    <div><h1 class="year-title">Resumo de ${p.year}</h1>
      <div class="year-period">${p.current ? `De 1 de janeiro a ${dayMonthLabel(p.end)} de ${p.year}: o ano ainda não acabou, os números são até hoje`
        : `O ano inteiro, de 1 de janeiro a 31 de dezembro de ${p.year}`}</div></div>
    <div class="year-made">Ledger · ${dateLabel(todayISO())}</div>
  </div>`;
  const nw = r.networth, inv = r.investments, loans = r.loans;
  if (!t.count && !inv.rows.length && !loans.rows.length && !nw.end) {
    $('#year-report').innerHTML = `${head}<div class="panel"><div class="empty">Sem movimentos, investimentos nem créditos em ${p.year}.</div></div>`;
    return;
  }

  // ── cartões: entradas, gastos, taxa de poupança e património líquido, com a comparação com o ano anterior ──
  const cmp = f => {
    if (!r.prev) return '';
    const x = f(r.prev);
    return x ? `<div class="stat-cmp" title="${esc(prevTitle)}"><span class="${x.cls}">${x.text}</span> face a ${esc(prevShort)}</div>` : '';
  };
  const pctCmp = (cur, base, up) => { const x = change(cur, base); return isFinite(x) && { text: pct(x, 0), cls: signClass(up ? x : -x) }; };
  const putAside = [t.invested > 0 && `${eurShort(t.invested)} investidos`, t.amortized > 0 && `${eurShort(t.amortized)} amortizados`].filter(Boolean).join(' e ');
  // média por mês (desde o primeiro movimento, que no primeiro ano pode ser a meio); com um só mês, o nome do mês
  const avgText = v => (!p.dataFrom ? 'sem movimentos'
    : n > 1 ? `média ${eurShort(v / n)}/mês${p.dataFrom > p.from ? ` (desde ${MONTHS_SHORT[Number(p.dataFrom.slice(5, 7)) - 1]})` : ''}`
    : monthLabel(p.dataFrom));
  const nwStartLabel = nw.startMonth === addMonths(p.from, -1) ? `o fim de ${py}` : `o fim de ${monthLabel(nw.startMonth)}`;
  const nwDiff = nw.start && nw.end ? round2(nw.end.total - nw.start.total) : null;
  const stats = `<div class="stats">
    <div class="stat"><div class="stat-label">Entradas</div><div class="stat-value pos">${eur(t.in)}</div>
      <div class="stat-sub">${avgText(t.in)}</div>${cmp(b => pctCmp(t.in, b.in, true))}</div>
    <div class="stat"><div class="stat-label">Gastos</div><div class="stat-value neg">${eur(t.out)}</div>
      <div class="stat-sub">${avgText(t.out)}</div>${cmp(b => pctCmp(t.out, b.out, false))}</div>
    <div class="stat"><div class="stat-label">Taxa de poupança</div><div class="stat-value ${t.in > 0 ? signClass(t.saved) : ''}">${t.in > 0 ? pct(t.rate, 0) : '—'}</div>
      <div class="stat-sub">${t.saved < 0 ? `gastaste mais ${eurShort(-t.saved)} do que entrou` : `${eurShort(t.saved)} não gastos${putAside ? ` · inclui ${putAside}` : ''}`}</div>
      ${cmp(b => { const x = t.in > 0 && isFinite(b.rate) ? Math.round((t.rate - b.rate) * 100) : NaN;
        return isFinite(x) && { text: `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)} p.p.`, cls: signClass(x) }; })}</div>
    <div class="stat"><div class="stat-label">Património líquido</div><div class="stat-value">${nw.end ? eur(nw.end.total) : '—'}</div>
      <div class="stat-sub">${nwDiff === null ? (nw.end ? 'sem dados do início do ano' : 'sem dados') : `<span class="${signClass(nwDiff)}">${eurSignedShort(nwDiff)}</span> desde ${nwStartLabel}`
        + (nwDiff !== null && nw.start.total > 0 ? ` (${pct(nwDiff / nw.start.total, 0)})` : '')}</div></div>
  </div>`;

  // ── destaques ──
  const h = r.highlights, lines = [];
  if (h.biggest) lines.push(`O maior gasto: <b>${eur(h.biggest.amount)}</b> em ${esc(h.biggest.description || h.biggest.category)}`
    + ` (${esc(h.biggest.category)}, ${dateLabel(h.biggest.date)}).`);
  if (h.topMonth && h.lowMonth) lines.push(`O mês com mais gastos foi ${monthName(h.topMonth.month)} (<b>${eur(h.topMonth.out)}</b>)`
    + ` e o com menos foi ${monthName(h.lowMonth.month)} (<b>${eur(h.lowMonth.out)}</b>).`);
  if (h.bestRate) lines.push(h.bestRate.rate >= 0
    ? `O mês em que poupaste mais foi ${monthName(h.bestRate.month)}: não gastaste <b>${Math.round(h.bestRate.rate * 100)}%</b> do que entrou.`
    : `Em nenhum mês completo gastaste menos do que entrou; o mais perto foi ${monthName(h.bestRate.month)}, com <b>${Math.round(-h.bestRate.rate * 100)}%</b> a mais.`);
  if (h.up) lines.push(`Onde gastaste mais do que em ${esc(prevShort)}: ${esc(h.up.category)}, <b class="neg">${eurSigned(h.up.diff)}</b> (${eur(h.up.amount)} face a ${eur(h.up.prev)}).`);
  if (h.down) lines.push(`Onde gastaste menos: ${esc(h.down.category)}, <b class="pos">${eurSigned(h.down.diff)}</b> (${eur(h.down.amount)} face a ${eur(h.down.prev)}).`);
  if (inv.rows.length) lines.push(`Nos investimentos puseste <b>${eurSigned(inv.total.net)}</b> (aportes − resgates) e ${inv.total.gain >= 0 ? 'ganhaste' : 'perdeste'}`
    + ` <b class="${signClass(inv.total.gain)}">${eur(Math.abs(inv.total.gain))}</b>${isFinite(inv.total.ret) ? ` (${pct(inv.total.ret)} no período)` : ''}.`);
  if (loans.total.payments || loans.total.extra) lines.push(`Nos créditos pagaste <b>${eur(round2(loans.total.payments + loans.total.extra))}</b>`
    + `${loans.total.interest ? `, dos quais <b>${eur(loans.total.interest)}</b> de juros` : ''}.`);
  lines.push(`${t.count} ${t.count === 1 ? 'movimento registado' : 'movimentos registados'}.`);
  const highlights = `<div class="panel year-section"><div class="panel-header"><div class="panel-title">Destaques</div></div>
    <ul class="year-highlights">${lines.map(l => `<li>${l}</li>`).join('')}</ul></div>`;

  // ── património líquido no início e no fim ──
  let networth = '';
  if (nw.end) {
    const parts = [['Contas', 'accounts', 1], ['Investimentos', 'investments', 1], ['Imóveis', 'properties', 1], ['Créditos', 'debt', -1]]
      .filter(([, key]) => key !== 'properties' || nw.end.properties || nw.start?.properties);
    const val = (x, key, sign) => (sign < 0 ? (x[key] ? '−' + eur(x[key]) : eur(0)) : eur(x[key]));
    const diff = (key, sign) => (nw.start ? round2(sign * (nw.end[key] - nw.start[key])) : null);
    const row = (label, key, sign, cls = '') => {
      const d = diff(key, sign);
      return `<tr class="${cls}"><td>${label}</td><td class="num">${nw.start ? val(nw.start, key, sign) : dash}</td><td class="num">${val(nw.end, key, sign)}</td>
        <td class="num ${d === null ? '' : signClass(d)}">${d === null ? dash : eurSigned(d)}</td></tr>`;
    };
    networth = `<div class="panel year-section"><div class="panel-header"><div class="panel-title">Património líquido</div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th></th><th class="num">${nw.startMonth === addMonths(p.from, -1) ? startHead : `Fim de ${monthShort(nw.startMonth)}`}</th><th class="num">${endHead}</th><th class="num">Variação</th></tr></thead>
        <tbody>${parts.map(([label, key, sign]) => row(label, key, sign)).join('')}${row('Total', 'total', 1, 'year-total')}</tbody>
      </table></div>
      ${D.properties.length ? '<div class="chart-note year-note">Imóveis: a app só guarda o valor atual, por isso os valores antigos são estimados (em linha reta desde o preço de compra).</div>' : ''}
    </div>`;
  }

  // ── de onde veio a variação do património (growthBlock) ──
  const g = r.growth;
  const growth = g && Math.abs(g.diff) >= 0.005 ? `<div class="panel year-section" id="year-growth"><div class="panel-header"><div>
      <div class="panel-title">${g.diff > 0 ? 'De onde veio o crescimento' : 'Porque é que o património desceu'}</div>
      <div class="li-sub">${growthText(g)}</div></div></div>
    <div class="panel-body">${growthBlock(g, nw.startMonth === addMonths(p.from, -1) ? startHead : `Fim de ${monthLabel(nw.startMonth)}`, endHead)}</div></div>` : '';

  // ── mês a mês: barras das entradas e dos gastos (os 12 meses do ano) e a tabela ──
  const rowOf = Object.fromEntries(r.months.map(m => [m.month, m]));
  const all = monthRange(p.from, `${p.year}-12`);
  const max = Math.max(0, ...r.months.map(m => Math.max(m.in, m.out)));
  const hgt = v => (max > 0 ? Math.round(v / max * 100) : 0);
  const bars = `<div class="year-bars" role="img" aria-label="Entradas e gastos de cada mês">${all.map(m => {
    const x = rowOf[m];
    return `<div class="year-bar"${x?.count ? ` title="${esc(`${monthLabel(m)}: entradas ${eur(x.in)}, gastos ${eur(x.out)}`)}"` : ''}>
      <span class="in" style="height:${hgt(x?.in || 0)}%"></span><span class="out" style="height:${hgt(x?.out || 0)}%"></span></div>`;
  }).join('')}</div>
    <div class="year-bar-labels">${all.map(m => `<span class="${m > p.to ? 'later' : ''}">${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]}</span>`).join('')}</div>
    <div class="year-legend"><span><i class="key in"></i>Entradas</span><span><i class="key out"></i>Gastos</span></div>`;
  const flowCells = x => (x.count
    ? `<td class="num">${eur(x.in)}</td><td class="num">${eur(x.out)}</td><td class="num">${x.invested + x.amortized ? eur(round2(x.invested + x.amortized)) : dash}</td>
       <td class="num ${signClass(x.net)}">${eurSigned(x.net)}</td><td class="num">${x.in > 0 ? pct(x.rate, 0) : dash}</td>`
    : `<td class="num">${dash}</td>`.repeat(5));
  const monthsTable = `<div class="table-wrap"><table class="data">
    <thead><tr><th>Mês</th><th class="num">Entradas</th><th class="num">Gastos</th><th class="num">Investido e amortizado</th><th class="num">Saldo</th>
      <th class="num">Taxa de poupança</th><th class="num">Património no fim</th></tr></thead>
    <tbody>${r.months.map(x => `<tr><td>${monthName(x.month)}${x.partial ? ` <span class="muted">(até dia ${Number(p.end.slice(8, 10))})</span>` : ''}</td>
      ${flowCells(x)}<td class="num">${x.networth === null ? dash : eur(x.networth)}</td></tr>`).join('')}
      <tr class="year-total"><td>${p.year}</td>${flowCells(t)}<td class="num">${nw.end ? eur(nw.end.total) : dash}</td></tr></tbody>
  </table></div>`;
  const monthly = `<div class="panel year-section"><div class="panel-header"><div class="panel-title">Mês a mês</div></div>
    <div class="panel-body">${bars}</div>${monthsTable}
    <div class="chart-note year-note">Saldo = entradas − gastos − investido e amortizado: o que ficou nas contas. Taxa de poupança: do que entrou, quanto não foi gasto.</div></div>`;

  // ── por categoria: peso, por mês, face ao ano anterior e, nos gastos, o orçamento do ano (o limite por mês × 12 ou o limite por ano) ──
  const catTable = (title, list, out) => {
    if (!list.length) return '';
    const withBudget = out && list.some(c => c.budget !== null);
    const total = round2(list.reduce((sum, c) => sum + c.amount, 0));
    const prevCell = c => {
      if (c.prev === null) return '';
      const d = Math.round(c.amount - c.prev), x = change(c.amount, c.prev);   // ao euro: uma diferença de cêntimos dá 0 € (e não "−0 €")
      return `<td class="num ${signClass(out ? -d : d)}" title="${isFinite(x) ? esc(`${pct(x, 0)} face a ${eur(c.prev)}`) : 'Não havia no ano anterior'}">${eurSignedShort(d)}</td>`;
    };
    const budgetCell = c => {
      if (!withBudget) return '';
      if (c.budget === null) return `<td class="num">${dash}</td>`;
      const ratio = c.amount / c.budget;
      return `<td class="num ${ratio > 1 ? 'neg' : ratio >= 0.8 ? 'warn' : ''}">${Math.round(ratio * 100)}% de ${eurShort(c.budget)}</td>`;
    };
    return `<div class="panel year-section"><div class="panel-header"><div class="panel-title">${title}</div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Categoria</th><th class="num">${out ? 'Gasto' : 'Valor'}</th><th class="year-share-col">Peso</th><th class="num">Por mês</th>
          ${list[0].prev !== null ? `<th class="num" title="${esc(prevTitle)}">Face a ${esc(prevShort)}</th>` : ''}${withBudget ? '<th class="num" title="O limite por mês × 12 ou o limite por ano, como nos Movimentos num ano">Orçamento do ano</th>' : ''}</tr></thead>
        <tbody>${list.map(c => `<tr><td>${catLink(c.category, out ? 'out' : 'in', p.to)}</td><td class="num">${eur(c.amount)}</td>
          <td><div class="year-share"><div class="progress"><div style="width:${Math.round(c.share * 100)}%"></div></div><span>${Math.round(c.share * 100)}%</span></div></td>
          <td class="num">${eurShort(c.amount / n)}</td>${prevCell(c)}${budgetCell(c)}</tr>`).join('')}
          <tr class="year-total"><td>Total</td><td class="num">${eur(total)}</td><td></td><td class="num">${eurShort(total / n)}</td>
            ${list[0].prev !== null ? '<td></td>' : ''}${withBudget ? '<td></td>' : ''}</tr></tbody>
      </table></div>
      ${out ? '<div class="chart-note year-note">Sem as saídas para investimentos e amortizações, que não são gasto.</div>' : ''}</div>`;
  };

  // ── investimentos e créditos ──
  let investments = '';
  if (inv.rows.length) {
    const cells = x => `<td class="num">${eur(x.start)}</td><td class="num">${eurSigned(x.net)}</td><td class="num">${eur(x.end)}</td>
      <td class="num ${signClass(x.gain)}">${eurSigned(x.gain)}</td><td class="num ${isFinite(x.ret) ? signClass(x.ret) : 'muted'}">${pct(x.ret)}</td>`;
    investments = `<div class="panel year-section"><div class="panel-header"><div class="panel-title">Investimentos</div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Investimento</th><th class="num">${startHead}</th><th class="num">Aportes − resgates</th><th class="num">${endHead}</th>
          <th class="num">Ganho / perda</th><th class="num" title="Rentabilidade no período: ${YEAR_RETURN_TITLE}">No período</th></tr></thead>
        <tbody>${inv.rows.map(x => `<tr><td><div class="li-name">${esc(x.name)}</div><div class="li-sub">${esc(x.type)}</div></td>${cells(x)}</tr>`).join('')}
          ${inv.rows.length > 1 ? `<tr class="year-total"><td>Total</td>${cells(inv.total)}</tr>` : ''}</tbody>
      </table></div>
      <div class="chart-note year-note">O valor de cada mês é o último valor registado mais os aportes e resgates desde então. "No período": ${YEAR_RETURN_TITLE}</div></div>`;
  }
  let loanSection = '';
  if (loans.rows.length) {
    const cells = x => `<td class="num">${x.startedNow || x.start === null ? dash : eur(x.start)}</td><td class="num">${eur(x.end)}</td>
      ${x.start === null ? `<td class="num">${dash}</td>` : `<td class="num ${signClass(x.start - x.end)}">${eurSigned(round2(x.end - x.start))}</td>`}<td class="num">${eur(x.payments)}</td>
      <td class="num">${eur(x.interest)}</td><td class="num">${x.extra ? eur(x.extra) : dash}</td>`;
    loanSection = `<div class="panel year-section"><div class="panel-header"><div class="panel-title">Créditos</div></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Crédito</th><th class="num">${startHead}</th><th class="num">${endHead}</th><th class="num">Variação da dívida</th>
          <th class="num">Prestações</th><th class="num">Dos quais juros</th><th class="num">Amortizações extra</th></tr></thead>
        <tbody>${loans.rows.map(x => `<tr><td><div class="li-name">${esc(x.name)}</div>${x.startedNow ? `<div class="li-sub">começou em ${monthLabel(ymOf(findById('loans', x.id).start_date))}</div>` : ''}</td>${cells(x)}</tr>`).join('')}
          ${loans.rows.length > 1 ? `<tr class="year-total"><td>Total</td>${cells({ ...loans.total, startedNow: false })}</tr>` : ''}</tbody>
      </table></div>
      <div class="chart-note year-note">Prestações e juros dos meses com o saldo registado em "Atualizar mês"${loans.rows.some(x => x.estimated) ? '; nos meses sem prestação registada, os juros são estimados com a taxa do crédito' : ''}.
        ${loans.rows.some(x => x.start === null) ? ` "—" no ${esc(startHead.toLowerCase())}: não há nenhum saldo registado até lá.` : ''}</div></div>`;
  }

  // ── para onde foi o dinheiro (moneyFlow e flowDiagram) ──
  const mf = moneyFlow(t, r.inCats, r.outCats);
  const flow = mf ? `<div class="panel year-section"><div class="panel-header"><div><div class="panel-title">Para onde foi o dinheiro</div>
      <div class="li-sub">o que entrou e onde acabou: gastos (já sem o que te devolveram), investido, amortizado e o que ficou nas contas</div></div></div>
    ${flowDiagram(mf)}</div>` : '';
  $('#year-report').innerHTML = head + stats + highlights + flow + networth + growth + monthly + yearMapPanel(yearMap(S.year)) + catTable('Gastos por categoria', r.outCats, true)
    + catTable('Entradas por categoria', r.inCats, false) + investments + loanSection;
}

// ════════ UTILIZADORES (só administradores; o resto está no admin.js) ════════
$('#adm-refresh').addEventListener('click', () => loadAdmin());
$('#adm-new').addEventListener('click', () => newAccountForm());
// Botões "Ações" da tabela de contas (Desativar, Repor password...): a tabela é redesenhada, por isso um só ouvinte
$('#adm-users').addEventListener('click', e => {
  const b = e.target.closest('[data-adm-action]');
  if (b) runAdminAction(b.dataset.admAction, b.dataset.email);
});
$('#adm-filter').addEventListener('change', e => { S.adminUser = e.target.value; renderAdmin(); });

// ════════ ENCAMINHAMENTO DE CLIQUES (botões com atributos data-*) ════════
// Um único "listener" para a página toda (delegação de eventos): funciona também para botões
// criados depois, dentro das tabelas. O atributo diz o que fazer (ex.: data-edit-tx="<id>").
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action],[data-edit-acc],[data-edit-tx],[data-del-tx],[data-edit-inv],[data-sell-inv],[data-inv-focus],[data-tag],[data-due-paid],[data-edit-imv],[data-del-imv],[data-edit-loan],[data-sim-loan],[data-edit-prop],[data-edit-goal],[data-goal-reserve],[data-del-gres],[data-alert-act],[data-alert-dismiss],[data-close-acc],[data-close-check],[data-cat-open],[data-day]');
  if (!el) return;
  const d = el.dataset;
  if (d.invFocus) { e.preventDefault(); S.invFilter = d.invFocus; renderInvestments(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (d.editAcc) return accountForm(findById('accounts', d.editAcc));
  if (d.editTx) return txForm(findById('transactions', d.editTx));
  if (d.delTx) return deleteTx(d.delTx);
  if (d.editInv) return investmentForm(findById('investments', d.editInv));
  if (d.sellInv) return saleModal(findById('investments', d.sellInv));
  if (d.tag) { e.preventDefault(); return showMovementsMatching('#' + d.tag); }
  if (d.duePaid) return markReceived(d.duePaid);
  if (d.editImv) return invMoveForm(findById('inv_moves', d.editImv));
  if (d.delImv) return deleteImv(d.delImv);
  if (d.editLoan) return loanForm(findById('loans', d.editLoan));
  if (d.simLoan) return earlyRepaymentModal(findById('loans', d.simLoan));
  if (d.editProp) return propertyForm(findById('properties', d.editProp));
  if (d.editGoal) return goalForm(findById('goals', d.editGoal));
  if (d.goalReserve) return reserveModal(findById('goals', d.goalReserve));
  if (d.delGres) return deleteReservation(d.delGres);
  if (d.alertAct) return alertAction(d.alertAct, d.alertArg);
  if (d.alertDismiss) return dismissAlert(d.alertDismiss);
  if (d.closeAcc) return toggleCloseAccount(el);
  if (d.closeCheck) return balanceCheckModal(d.closeCheck, lastDayOf(d.closeMonth));
  if (d.catOpen !== undefined) return categoryModal(d.catOpen, d.catDir, d.catTo);
  if (d.day) return dayModal(d.day);
  switch (d.action) {
    case 'acc-new': return accountForm();
    case 'acc-check': return balanceCheckModal();
    case 'future': return futureModal();
    case 'growth': return growthModal();
    case 'mov-calendar': return calendarModal();
    case 'tx-new': return txForm();
    case 'mov-history': return historyGrid();
    case 'mov-recurring': return recurringModal();
    case 'budgets': return budgetsModal();
    case 'inv-new': return investmentForm();
    case 'imv-new': return invMoveForm();
    case 'inv-month': return investmentMonthGrid();
    case 'loan-new': return loanForm();
    case 'loan-month': return loanMonthGrid();
    case 'prop-new': return propertyForm();
    case 'goal-new': return goalForm();
    case 'home-layout': return homeLayoutModal();
    case 'close-open': return closeModal();
    case 'close-month': return setMonthClosed(d.closeMonth, true);
    case 'close-reopen': return setMonthClosed(d.closeMonth, false);
    case 'close-due': return showReceivables();
    case 'close-others': return showOthers(d.closeMonth);
    case 'alloc-targets': return allocTargetsModal();
    case 'year-print': return window.print();
    case 'year-story': return openStory(S.year);
    case 'story-card': return openStory($('#story-card').dataset.year);
    case 'story-dismiss': return dismissStory();
    case 'story-again': story.i = 0; return drawStory();
    case 'story-year': S.year = story.year; closeStory(); if (S.tab === 'year') renderYear(); else go('year'); return;
    case 'import': return openImport(d.format);
    case 'export': return exportCSV(d.format);
  }
});

// ════════ ARRANQUE ════════
// Tema claro ou escuro (ver theme.js). O botão da barra lateral passa de automático a claro, a escuro e outra vez a
// automático. Quando o tema muda (pelo botão ou, em automático, pelo telemóvel ou PC), o CSS muda sozinho;
// os gráficos têm de voltar a ler as cores e ser desenhados de novo.
function updateThemeButton() {
  const btn = $('#theme-btn');
  btn.dataset.choice = themeChoice();   // o CSS mostra o ícone desta escolha (sol, lua ou meio círculo)
  btn.querySelector('.theme-label').textContent = THEME_LABELS[themeChoice()];
  btn.title = THEME_TITLES[themeChoice()];
  btn.setAttribute('aria-label', THEME_TITLES[themeChoice()]);   // o texto visível só diz a escolha; aqui vai a explicação
}
$('#theme-btn').addEventListener('click', () => { setThemeChoice(nextThemeChoice(themeChoice())); updateThemeButton(); });
updateThemeButton();

// Modo privado (ver privateMode no util.js): o botão esconde ou mostra os valores e volta a desenhar tudo
function updatePrivateButton() {
  const btn = $('#private-btn');   // o ícone (olho aberto ou riscado) segue o aria-pressed, no CSS
  btn.querySelector('.private-label').textContent = privateMode ? 'Mostrar' : 'Ocultar';
  btn.title = privateMode ? 'Mostrar os valores' : 'Esconder os valores (modo privado)';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', String(privateMode));
}
$('#private-btn').addEventListener('click', () => {
  setPrivateMode(!privateMode);
  updatePrivateButton();
  destroyCharts();
  renderAll();
});
updatePrivateButton();
// Bloqueio por inatividade (idleShouldHide no util.js): sem mexer na app durante IDLE_MINUTES, com sessão aberta, liga-se o
// modo privado. Conta o rato, o teclado, o toque e o scroll. Com a página escondida, os browsers atrasam os temporizadores:
// confere-se também ao voltar a ela.
let lastActivity = Date.now();
for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll']) {
  addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true });
}
function checkIdle() {
  if (!store.get('refreshToken') || !idleShouldHide(lastActivity, Date.now(), privateMode)) return;
  modal.close();   // uma janela aberta (o simulador, um formulário) também tinha valores à vista
  closeStory();
  setPrivateMode(true);
  updatePrivateButton();
  destroyCharts();
  renderAll();
  toast(`Valores escondidos ao fim de ${IDLE_MINUTES} minutos sem mexer ("Mostrar", na barra lateral, volta a mostrá-los)`);
}
// A mesma volta confere a sessão: se o ID token expirou, tokenForApi renova-o (uma renovação por hora, no máximo); e, a cada
// minuto com a página à vista, checkSession pergunta ao Cognito se a sessão ainda vale: depois de um "Sair em todos" noutro
// aparelho, sai daqui em cerca de 1 minuto, mesmo sem nenhum pedido à API. Com a página escondida não pergunta (os browsers
// atrasam os temporizadores); pergunta logo ao voltar a ela.
let lastSessionCheck = 0;
function checkSessionNow() { lastSessionCheck = Date.now(); checkSession(); }
setInterval(() => {
  checkIdle();
  if (!store.get('refreshToken')) return;
  tokenForApi().catch(() => {});
  if (!document.hidden && Date.now() - lastSessionCheck >= 55000) checkSessionNow();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkIdle();
  if (store.get('refreshToken')) checkSessionNow();
});
document.addEventListener('ledger-theme', () => {
  applyChartTheme();
  destroyCharts();
  renderAll();
});
// Imprimir (o "Imprimir / PDF" do Resumo do ano, ou Ctrl+P): sempre com o tema claro, porque o papel é branco, e, no resumo,
// com o ano no nome do PDF (o browser usa o título da página). No fim volta tudo ao que estava.
const PAGE_TITLE = document.title;
addEventListener('beforeprint', () => {
  document.documentElement.dataset.theme = 'light';
  if (S.tab === 'year') document.title = `Ledger - Resumo de ${S.year}`;
});
addEventListener('afterprint', () => {
  document.title = PAGE_TITLE;
  applyTheme();   // o tema escolhido (se era o escuro, os gráficos voltam a ser desenhados com as cores dele)
});

// Corre uma vez ao abrir a página: escolhe a página pelo endereço (recarregar num separador fica nele),
// verifica se o config.js existe e, se já houver sessão guardada, entra sem pedir password.
(function init() {
  const hashTab = location.hash.slice(1);
  if (Object.hasOwn(TABS, hashTab)) {
    // a página inicial fica por baixo no histórico, para o "voltar" levar até ela (#admin: ver updateAdminUi).
    // Ao recarregar um separador aberto pela app, ela já lá está.
    S.tab = hashTab;
    if (!history.state?.ledgerTab) {
      history.replaceState(null, '', '#inicio');
      history.pushState({ ledgerTab: true }, '', '#' + hashTab);
    }
  } else {
    history.replaceState(null, '', '#inicio');
  }
  showTab(S.tab);

  if (!API_BASE || !CFG.clientId) {
    showLogin('Falta o config.js. Faz o deploy com o deploy.ps1 primeiro.');
    $('#login-btn').disabled = true;
    return;
  }
  if (store.get('refreshToken')) {
    getToken().then(() => { hideLogin(); loadData(); }).catch(() => showLogin());
  } else {
    showLogin();
  }
})();
