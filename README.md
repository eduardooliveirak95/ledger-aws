# Ledger

App de finanças pessoais: as contas, os investimentos, os créditos e os imóveis num só sítio, com o património líquido logo na página inicial. Cada pessoa só vê os seus dados.

## O que faz

- **Página inicial:** o património líquido, os avisos do que precisa de atenção ("A ver"; o número ao lado do "Início" diz quantas coisas há por ver), o fecho do mês, as metas de poupança e a evolução mês a mês, com "De onde veio?" (o que poupaste, o que os investimentos renderam, a dívida que pagaste e os imóveis) e "Simular o futuro". Escolhes o que aparece em "✎ Personalizar a página inicial".
- **Movimentos:** entradas, saídas e transferências (na conta principal, que escolhes ao editar uma conta), com a categoria sugerida pela descrição (para a mudar, carregas nela na tabela), orçamentos, etiquetas, o que te devem ("A receber"), despesas fixas, um calendário do mês e a previsão do saldo no fim do mês. Num mês fora do normal, "Porque é que este mês foi diferente?" diz que categorias explicam a diferença para a tua média. Carregar no mês, em cima, abre uma grelha para saltar logo para outro mês ou ano; o período, a conta e os filtros escolhidos ficam até fechares o separador.
- **Investimentos:** quanto investiste, quanto vale, o ganho e a rentabilidade por ano, a alocação com alvos e a simulação de uma venda. Em "Ano", o que investiste, vendeste e ganhaste nesse ano. Um investimento já todo vendido fecha-se (o histórico fica); só um vazio se apaga.
- **Créditos:** quanto deves e quanto foi juro, a taxa de esforço, e as simulações de amortizar (contra investir) e de a taxa subir.
- **Património:** os imóveis, quanto valem e quanto deles já é teu.
- **Resumo do ano:** o ano num relance, comparado com o anterior e com a explicação de onde veio o crescimento do património, para imprimir ou guardar em PDF. O mapa do ano mostra em que dias gastaste mais (carrega num dia para veres os movimentos) e o botão "Retrospetiva" conta o ano em poucos ecrãs; de 15 de dezembro a 31 de janeiro, também aparece na página inicial.
- **Uma categoria a fundo:** carrega numa barra do gráfico "Gastos por categoria", ou no nome da categoria nos orçamentos e no Resumo do ano, para veres os últimos 12 meses, a média, onde gastas mais e os maiores movimentos.

## O que precisas de saber

- **Entrar:** só por convite. O email traz o endereço e uma password temporária (dura 7 dias; vê no spam). No primeiro login escolhes a tua: 10 caracteres ou mais, com maiúsculas, minúsculas e um número. Se a esqueceres, o administrador dá-te uma temporária.
- **A sessão** dura enquanto o separador estiver aberto. "Sair em todos" fecha-a também nos outros aparelhos. Ao entrares, vês a data do acesso anterior: se não fores tu, carrega em "Não fui eu". Os logins (quem entrou e quando) ficam guardados 90 dias e só o administrador os vê.
- **Todos os meses:** registas ou importas os movimentos, pões o valor dos investimentos e o saldo dos créditos em "Atualizar mês" e, no início do mês, fazes o fecho do mês que acabou (a página inicial diz o que falta).
- **Registar depressa:** na caixa "Registo rápido" dos Movimentos escreves, por exemplo, "almoço 12,5 #trabalho" e carregas em Enter. Se apagares algo por engano, o "Anular" põe tudo como estava.
- **Importar:** em cada separador, o Importar lê extratos do banco em CSV, exportações de uma corretora e os modelos da própria app. Importar o mesmo ficheiro duas vezes não duplica nada. Para recuperar um backup, importa os ficheiros um a um, com o dos créditos antes do do património.
- **Backup:** o botão Backup descarrega todos os teus dados em CSV. Com o "Backup diário" ligado, recebes-os no teu email todos os dias à meia-noite (se a app disser que o email não está confirmado, carrega no link que a Amazon Web Services te mandou). As metas e as reservas, os orçamentos, os alvos, os filtros, a página inicial e o fecho dos meses não entram no backup.
- **Privacidade:** o botão "Ocultar", na barra lateral, esconde os valores em euros (liga-se sozinho ao fim de 10 minutos parado). O tema pode ser automático, claro ou escuro.
- **No telemóvel:** no menu do browser, "Adicionar ao ecrã principal" põe o Ledger com ícone próprio.
- **Administradores:** têm o separador Utilizadores, para criar contas (com convite por email), desativar, apagar e repor passwords, e ver os logins. Pela app, não veem os dados financeiros de ninguém.

## Arquitetura

Toda serverless na AWS: o site é estático (S3 + CloudFront), o login é do Cognito, a API é o API Gateway com Lambdas em Python, os dados ficam numa tabela do DynamoDB e o backup diário sai pelo EventBridge Scheduler e pelo SES. Os cálculos são feitos no browser; o servidor só valida e guarda.

A infraestrutura está em Terraform (`terraform/`). Cada push para o `main` corre os testes no GitHub Actions e, se passarem, faz o deploy (sem chaves guardadas: o GitHub entra na AWS por OIDC).
