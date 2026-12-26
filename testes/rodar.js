/* Testes das regras que decidem coisas no app: quem entra na escala, o que
   sobe para a nuvem e quem pode assumir uma troca. Rode com:  node testes/rodar.js
   Não precisa instalar nada. */
const { carregar } = require('./carregar.js');
const app = carregar();

let passou = 0, falhou = 0;
const casos = [];
function teste(nome, fn) { casos.push([nome, fn]); }
function ok(cond, detalhe) {
  if (!cond) throw new Error(detalhe || 'esperava verdadeiro');
}
function igual(a, b, detalhe) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((detalhe ? detalhe + ': ' : '') + x + ' !== ' + y);
}
const diaRelativo = n => {
  const d = new Date(); d.setDate(d.getDate() + n); return app.iso(d);
};
/* O app converte para UUID qualquer id em formato antigo (normalizar →
   migrarIds), então as fixtures já nascem com UUID: senão os ids mudam no
   meio do teste e nenhuma comparação fecha. */
const ID = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ANA = ID(1), BIA = ID(2), CAIO = ID(3);
const T1 = ID(10), VOZ = ID(11), TEC = ID(12);
const E1 = ID(20), E0 = ID(21), E_ANTIGO = ID(22), E_RECENTE = ID(23);
const A1 = ID(30), A2 = ID(31), AU1 = ID(40), IG = ID(50);

/* ---------- mundo de teste ---------- */
function mundo() {
  const db = app.vazio();
  db.igrejaId = IG;
  db.config.igreja = 'Igreja de Teste';
  db.teams = [{
    id: T1, nome: 'Louvor', cor: '#4f46e5', antecedencia: 60,
    funcoes: [{ id: VOZ, nome: 'Vocal', qtd: 1 }, { id: TEC, nome: 'Teclado', qtd: 1 }]
  }];
  db.pessoas = [
    pessoa(ANA, 'Ana', [VOZ, TEC], { admin: true }),
    pessoa(BIA, 'Bia', [VOZ]),
    pessoa(CAIO, 'Caio', [VOZ])
  ];
  db.eventos = [evento(E1, diaRelativo(7))];
  db.sessao = ANA; db.meuId = ANA;
  return db;
}
const pessoa = (id, nome, funcoes, perms) => ({
  id, nome, telefone: '', email: nome.toLowerCase() + '@teste.com', nascimento: '1990-01-01',
  codigo: id.slice(-6).toUpperCase(), perms: perms || {}, lider: !!perms,
  teamIds: [T1], funcaoIds: funcoes
});
const evento = (id, data) => ({
  id, titulo: 'Culto', data, hora: '19:00', teamIds: [T1], chegadas: {}, obs: '', links: []
});
const escala = (id, eventoId, funcaoId, pessoaId, status, idx) => ({
  id, eventoId, teamId: T1, funcaoId, idx: idx || 0, pessoaId, status: status || 'pendente'
});
const usar = db => { app.estado.DB = app.normalizar(db); return app.estado.DB; };
const escaladoEm = (db, funcaoId) =>
  (db.escalas.find(a => a.eventoId === E1 && a.funcaoId === funcaoId) || {}).pessoaId;

/* ---------- escala automática ---------- */

teste('escala automática chama primeiro quem serviu menos', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.eventos.push(evento(E0, diaRelativo(-7)));
  db.escalas = [escala(A1, E0, VOZ, ANA), escala(A2, E0, VOZ, BIA)];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), CAIO, 'quem nunca serviu deveria entrar');
});

teste('escala automática pula quem bloqueou a data', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.indisp = [{ pessoaId: CAIO, data: db.eventos[0].data }];
  db.ausencias = [{ id: AU1, pessoaId: BIA, inicio: diaRelativo(1), fim: diaRelativo(20), motivo: 'viagem' }];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), ANA, 'só a Ana estava livre');
});

teste('escala automática não desperdiça quem é a única para uma função', () => {
  /* Ana faz vocal e teclado; Bia só vocal. Se a Ana for para o vocal,
     o teclado fica vago — o emparelhamento tem de evitar isso. */
  const db = mundo();
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ, TEC], { admin: true }), pessoa(BIA, 'Bia', [VOZ])];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, TEC), ANA, 'Ana era a única do teclado');
  igual(escaladoEm(db, VOZ), BIA, 'Bia deveria ficar com o vocal');
});

teste('escala automática não escala a mesma pessoa duas vezes no mesmo culto', () => {
  const db = mundo();
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ, TEC], { admin: true })];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  const doEvento = db.escalas.filter(a => a.eventoId === E1);
  igual(doEvento.length, 1, 'só havia uma pessoa para duas vagas');
});

teste('escala automática preserva o que já estava escalado', () => {
  const db = mundo();
  db.escalas = [escala(A1, E1, VOZ, CAIO, 'confirmado')];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), CAIO, 'a vaga preenchida não podia mudar');
  ok(escaladoEm(db, TEC) === ANA, 'a vaga vazia deveria ser preenchida');
});

/* ---------- cultos recorrentes ---------- */

teste('a recorrência começa na data escolhida', () => {
  /* 2027-03-03 é uma quarta. Pedindo domingo (0), o primeiro cai em 07/03. */
  igual(app.iso(app.primeiroDiaDaSemana('2027-03-03', 0)), '2027-03-07');
  /* se a própria data já é o dia da semana pedido, começa nela mesma */
  igual(app.iso(app.primeiroDiaDaSemana('2027-03-07', 0)), '2027-03-07');
  /* quarta (3) a partir de uma quinta cai só na semana seguinte */
  igual(app.iso(app.primeiroDiaDaSemana('2027-03-04', 3)), '2027-03-10');
  /* data inválida não quebra: cai para hoje */
  ok(/^\d{4}-\d{2}-\d{2}$/.test(app.iso(app.primeiroDiaDaSemana('', 0))));
});

teste('a recorrência gera semanas seguidas e pula o que já existe', () => {
  const db = mundo();
  db.eventos = [Object.assign(evento(E1, '2027-03-14'), { hora: '19:00', titulo: 'Culto' })];
  usar(db);
  const r = app.datasRecorrentes('2027-03-01', 0, 4, 'Culto', '19:00');
  igual(r.novas, ['2027-03-07', '2027-03-21', '2027-03-28'], 'quatro domingos menos o que já existe');
  igual(r.repetidas, ['2027-03-14'], 'o culto de 14/03 já estava lá');
});

teste('a recorrência não pula um culto com horário diferente no mesmo dia', () => {
  const db = mundo();
  db.eventos = [Object.assign(evento(E1, '2027-03-07'), { hora: '09:00', titulo: 'Culto' })];
  usar(db);
  const r = app.datasRecorrentes('2027-03-01', 0, 2, 'Culto', '19:00');
  igual(r.repetidas, [], 'culto da manhã e culto da noite são cultos diferentes');
  igual(r.novas.length, 2);
});

/* ---------- rodízio ---------- */

teste('carga ignora convocação recusada', () => {
  const db = mundo();
  db.eventos.push(evento(E0, diaRelativo(-3)));
  db.escalas = [escala(A1, E0, VOZ, ANA, 'recusado'),
                escala(A2, E0, TEC, BIA, 'confirmado')];
  usar(db);
  igual(app.carga(ANA), 0, 'recusar não é servir');
  igual(app.carga(BIA), 1);
});

teste('janela do rodízio esquece o que é muito antigo', () => {
  const db = mundo();
  db.eventos.push(evento(E_ANTIGO, diaRelativo(-200)), evento(E_RECENTE, diaRelativo(-10)));
  db.escalas = [escala(A1, E_ANTIGO, VOZ, ANA), escala(A2, E_RECENTE, VOZ, ANA)];
  usar(db);
  igual(app.carga(ANA), 2, 'o total conta tudo o que está no aparelho');
  igual(app.cargaJanela(ANA), 1, 'a janela conta só o que é recente');
});

teste('mapaCarga bate com as contas individuais', () => {
  const db = mundo();
  db.eventos.push(evento(E0, diaRelativo(-5)));
  db.escalas = [escala(A1, E0, VOZ, ANA), escala(A2, E1, VOZ, BIA)];
  usar(db);
  const m = app.mapaCarga(app.inicioJanela());
  igual(m.total[ANA], app.carga(ANA));
  igual(m.janela[BIA], app.cargaJanela(BIA));
  igual(m.ultima[CAIO], '0000-00-00', 'quem nunca serviu não tem última vez');
});

/* ---------- ciclo mensal ---------- */

teste('a conta do mês pesa mais que a dos últimos 90 dias', () => {
  /* Ana serviu muito no mês passado, Bia já serviu uma vez neste.
     Dentro do mês quem tem menos vai na frente: é a vez da Ana. */
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.eventos = [evento(E1, '2027-03-14')];
  db.eventos.push(evento(ID(60), '2027-02-07'), evento(ID(61), '2027-02-14'),
                  evento(ID(62), '2027-02-21'), evento(ID(63), '2027-03-07'));
  db.escalas = [
    escala(ID(70), ID(60), VOZ, ANA), escala(ID(71), ID(61), VOZ, ANA),
    escala(ID(72), ID(62), VOZ, ANA), escala(ID(73), ID(63), VOZ, BIA)
  ];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true }), pessoa(BIA, 'Bia', [VOZ])];
  usar(db);
  igual(app.cargaCiclo(ANA, '2027-03'), 0, 'Ana não serviu em março');
  igual(app.cargaCiclo(BIA, '2027-03'), 1, 'Bia já serviu uma vez em março');
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), ANA, 'quem tem menos NO MÊS entra primeiro');
});

teste('a conta zera na virada do mês', () => {
  /* Ambas serviram 3x em março. Em abril a Bia já pegou uma; a próxima é da Ana,
     mesmo com o histórico de março empatado. */
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true }), pessoa(BIA, 'Bia', [VOZ])];
  db.eventos = [evento(E1, '2027-04-11')];
  ['2027-03-07', '2027-03-14', '2027-03-21'].forEach((d, i) => {
    db.eventos.push(evento(ID(80 + i), d), evento(ID(90 + i), d));
    db.escalas.push(escala(ID(100 + i), ID(80 + i), VOZ, ANA),
                    escala(ID(110 + i), ID(90 + i), VOZ, BIA));
  });
  db.eventos.push(evento(ID(120), '2027-04-04'));
  db.escalas.push(escala(ID(121), ID(120), VOZ, BIA));
  usar(db);
  igual(app.cargaCiclo(ANA, '2027-04'), 0);
  igual(app.cargaCiclo(BIA, '2027-04'), 1);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), ANA, 'em abril vale a conta de abril');
});

teste('ao longo do mês a distribuição fica igual', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true }), pessoa(BIA, 'Bia', [VOZ]),
                pessoa(CAIO, 'Caio', [VOZ])];
  const dias = ['2027-05-02', '2027-05-09', '2027-05-16', '2027-05-23', '2027-05-30', '2027-06-06'];
  db.eventos = dias.map((d, i) => evento(ID(130 + i), d));
  usar(db);
  db.eventos.forEach(ev => app.gerarEscala(ev, false));
  const maio = [ANA, BIA, CAIO].map(id => app.cargaCiclo(id, '2027-05'));
  igual(maio.sort(), [1, 2, 2], 'cinco cultos entre três pessoas, sem ninguém sobrecarregado');
  const junho = [ANA, BIA, CAIO].map(id => app.cargaCiclo(id, '2027-06'));
  igual(junho.filter(n => n).length, 1, 'junho começa do zero e distribui de novo');
  igual(app.cargaCiclo(ANA, '2027-05') + app.cargaCiclo(BIA, '2027-05')
      + app.cargaCiclo(CAIO, '2027-05'), 5, 'todos os cultos de maio foram preenchidos');
});

teste('mapaCarga conta o mês pedido', () => {
  const db = mundo();
  db.eventos = [evento(E1, '2027-07-04'), evento(E0, '2027-08-01')];
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E0, VOZ, ANA)];
  usar(db);
  const m = app.mapaCarga(app.inicioJanela(), '2027-07');
  igual(m.mes[ANA], 1, 'só o culto de julho');
  igual(m.total[ANA], 2, 'o total continua contando tudo');
  igual(m.mes[BIA], 0);
});

/* ---------- sincronização ---------- */

teste('ida e volta para o formato do banco não perde nada', () => {
  const db = mundo();
  db.eventos[0].obs = 'Entrada pelo estacionamento';
  db.eventos[0].links = [{ titulo: 'Ordem', url: 'https://exemplo.com/x' }];
  db.eventos[0].chegadas = { t1: '18:00' };
  db.escalas = [escala(A1, E1, VOZ, BIA, 'confirmado')];
  db.indisp = [{ pessoaId: CAIO, data: diaRelativo(30) }];
  db.ausencias = [{ id: AU1, pessoaId: BIA, inicio: diaRelativo(40), fim: diaRelativo(45), motivo: 'viagem' }];
  usar(db);

  const linhas = app.achatar(db);
  const dados = Object.assign({ igrejas: [{ id: IG, nome: 'Igreja de Teste', limite_bloqueio: 30 }] }, linhas);
  const volta = app.normalizar(Object.assign(app.montar(dados), { sessao: ANA, meuId: ANA }));
  app.estado.DB = volta;

  igual(app.achatar(volta).eventos, linhas.eventos, 'eventos');
  igual(app.achatar(volta).escalas, linhas.escalas, 'escalas');
  igual(app.achatar(volta).ausencias, linhas.ausencias, 'ausências');
  igual(volta.eventos[0].obs, 'Entrada pelo estacionamento', 'informações do culto');
  igual(volta.eventos[0].links.length, 1, 'links do culto');
});

teste('diff enxerga o que entrou, o que mudou e o que saiu', () => {
  const db = mundo();
  db.escalas = [escala(A1, E1, VOZ, BIA)];
  usar(db);
  const antes = app.achatar(db);

  db.escalas[0].status = 'confirmado';                      // alterado
  db.escalas.push(escala(A2, E1, TEC, ANA));    // novo
  db.pessoas = db.pessoas.filter(p => p.id !== CAIO);   // removido
  const depois = app.achatar(db);

  const plano = app.diff(antes, depois);
  igual(plano.escalas.alterar.length, 1, 'uma escala alterada');
  igual(plano.escalas.inserir.length, 1, 'uma escala nova');
  igual(plano.perfis.apagar.length, 1, 'um perfil removido');
  igual(plano.perfis.apagar[0].id, CAIO);
});

teste('diff não inventa mudança quando nada mudou', () => {
  const db = mundo();
  usar(db);
  const foto = app.achatar(db);
  igual(Object.keys(app.diff(foto, app.achatar(db))), [], 'nada a enviar');
});

teste('toda tabela enviada tem chave primária declarada', () => {
  const db = mundo(); usar(db);
  const tabelas = Object.keys(app.achatar(db));
  const semChave = tabelas.filter(t => !app.CHAVES[t]);
  igual(semChave, [], 'tabelas sem chave no diff');
  const foraDaOrdem = tabelas.filter(t => app.ORDEM.indexOf(t) < 0);
  igual(foraDaOrdem, [], 'tabelas fora da ordem de gravação');
});

/* ---------- janela e edição simultânea ---------- */

teste('a janela de sincronização cobre 12 meses para trás', () => {
  igual(app.JANELA_SYNC_DIAS, 365);
  const corte = app.corteSync();
  ok(corte < app.iso(new Date()), 'o corte fica no passado');
  ok(app.dentroDaJanela(diaRelativo(-30)), 'mês passado entra');
  ok(app.dentroDaJanela(diaRelativo(30)), 'o futuro sempre entra');
  ok(!app.dentroDaJanela(diaRelativo(-400)), 'mais de um ano fica de fora');
  ok(app.dentroDaJanela(null), 'sem data, não dá para excluir');
});

teste('o diff não apaga o histórico que ficou fora da janela', () => {
  /* O app só tem o que baixou. Como a foto do servidor e o que está no
     aparelho vêm da mesma janela, o que é antigo não aparece em nenhum dos
     dois lados — e portanto nunca vira "apagar". */
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(7))];
  db.escalas = [escala(A1, E1, VOZ, ANA)];
  usar(db);
  const foto = app.achatar(db);
  db.escalas[0].status = 'confirmado';
  const plano = app.diff(foto, app.achatar(db));
  const apagando = Object.keys(plano).filter(t => plano[t].apagar.length);
  igual(apagando, [], 'nada deveria ser apagado');
  igual(plano.escalas.alterar.length, 1);
});

teste('a trava de edição simultânea olha só o que dá para comparar', () => {
  const antes = { id: 'x', status: 'pendente', slot: 0, perfil_id: 'p1', avisos: { d1: 'ontem' } };
  const agora = { id: 'x', status: 'confirmado', slot: 0, perfil_id: 'p1', avisos: { d1: 'hoje' } };
  igual(app.colunasComparaveis(antes, agora), ['status'],
    'só a coluna simples que mudou vira condição de gravação');
  igual(app.colunasComparaveis(null, agora), [], 'linha nova não tem o que comparar');
  igual(app.colunasComparaveis({ id: 'x', motivo: null }, { id: 'x', motivo: 'viagem' }), ['motivo'],
    'valor que era nulo também é comparável');
});

teste('o índice por chave acha a linha anterior', () => {
  const linhas = [{ id: 'a', status: 'x' }, { id: 'b', status: 'y' }];
  const idx = app.indicePor('escalas', linhas);
  igual(idx[app.chaveDe('escalas', { id: 'b' })].status, 'y');
  const dupla = app.indicePor('habilidades', [{ perfil_id: 'p', funcao_id: 'f' }]);
  ok(dupla[app.chaveDe('habilidades', { perfil_id: 'p', funcao_id: 'f' })], 'chave composta');
});

teste('o aviso de conflito diz o que mudou, em português', () => {
  const txt = app.descreveConflitos([{ tab: 'escalas' }, { tab: 'escalas' }, { tab: 'eventos' }]);
  ok(txt.indexOf('a escala') >= 0 && txt.indexOf('o culto') >= 0, txt);
  ok(txt.indexOf('escalas,') < 0, 'não pode vazar nome de tabela: ' + txt);
});

/* ---------- trocas ---------- */

teste('quem pode assumir uma troca', () => {
  const db = mundo();
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E1, TEC, BIA)];
  db.indisp = [{ pessoaId: CAIO, data: db.eventos[0].data }];
  usar(db);
  const t = { escalaId: A1, deId: ANA };
  ok(!app.podeAssumir(t, ANA), 'quem pediu não assume o próprio pedido');
  ok(!app.podeAssumir(t, BIA), 'quem já serve neste culto não assume outra vaga');
  ok(!app.podeAssumir(t, CAIO), 'quem bloqueou a data não assume');
});

teste('troca aceita muda o dono da vaga', () => {
  const db = mundo();
  db.escalas = [escala(A1, E1, VOZ, ANA)];
  usar(db);
  app.pedirTroca(A1, null, 'compromisso');
  const t = app.trocasAbertas()[0];
  ok(t, 'o pedido deveria estar aberto');
  app.aceitarTroca(t.id, CAIO);
  igual(escaladoEm(db, VOZ), CAIO, 'a vaga passou para quem aceitou');
  igual(app.trocasAbertas().length, 0, 'o pedido saiu do mural');
});

/* ---------- contato na tela do culto ---------- */

teste('quem enxerga o contato de quem serve', () => {
  const db = mundo();
  db.pessoas[1].perms = {};                      // Bia é voluntária
  db.pessoas[2].perms = {};                      // Caio é voluntário
  db.escalas = [escala(A1, E1, VOZ, BIA)];       // só a Bia serve neste culto
  usar(db);
  const ev = db.eventos[0];
  db.sessao = ANA; db.meuId = ANA;
  ok(app.vejoContatos(ev), 'a liderança vê');
  db.sessao = BIA; db.meuId = BIA;
  ok(app.vejoContatos(ev), 'quem está escalado no culto vê');
  db.sessao = CAIO; db.meuId = CAIO;
  ok(!app.vejoContatos(ev), 'quem não serve neste culto não vê');
});

teste('telefone vira número de WhatsApp', () => {
  igual(app.telE164('(61) 99999-8888'), '5561999998888');
  igual(app.telE164('5561999998888'), '5561999998888');
  igual(app.telE164('99998888'), '', 'sem DDD não dá para montar o link');
  ok(!app.temTelefone({ telefone: '' }));
  ok(app.temTelefone({ telefone: '61 99999-8888' }));
});

teste('link do WhatsApp leva o número e o texto', () => {
  const url = app.urlWhats('5561999998888', 'Oi, tudo certo?');
  ok(url.indexOf('5561999998888') > 0, url);
  ok(url.indexOf('Oi%2C%20tudo%20certo%3F') > 0 || url.indexOf('Oi,%20tudo%20certo?') > 0, url);
  /* fora do iPhone instalado, o link é o wa.me de sempre */
  ok(url.indexOf('https://wa.me/') === 0, 'no navegador comum é wa.me: ' + url);
});

/* ---------- agenda ---------- */

teste('endereços da assinatura da agenda', () => {
  const t = 'abc123';
  const u = app.agendaUrl(t);
  ok(u.indexOf('/functions/v1/agenda?t=abc123') > 0, u);
  igual(app.agendaWebcal(t), u.replace(/^https:/, 'webcal:'), 'o iPhone abre por webcal');
  const g = app.linkGoogleAssinatura(t);
  ok(g.indexOf('calendar.google.com') > 0 && g.indexOf('cid=') > 0, g);
  /* o Google só entende o cid em webcal://; com https ele responde
     "problema no URL", porque trata o valor como id de calendário dele */
  ok(g.indexOf(encodeURIComponent(app.agendaWebcal(t))) > 0, 'o cid leva o endereço webcal: ' + g);
  ok(g.indexOf('https%3A%2F%2F') < 0, 'não pode ir https no cid: ' + g);
});

teste('o compromisso começa na chegada, não no início do culto', () => {
  const db = mundo();
  db.teams[0].antecedencia = 60;
  db.eventos = [Object.assign(evento(E1, '2027-03-07'), { hora: '19:00', chegadas: { [T1]: '18:00' } })];
  db.escalas = [escala(A1, E1, VOZ, ANA)];
  usar(db);
  const c = app.dadosDoCompromisso(A1);
  /* comparar por hora do relógio quebraria fora do fuso de Brasília — o que
     importa é a duração e o que está escrito para a pessoa */
  igual((c.fim - c.inicio) / 3600000, 3, 'da chegada (18h) ao fim (21h) são 3 horas');
  ok(c.detalhe.indexOf('Chegada às 18:00') > 0, c.detalhe);
  ok(c.titulo.indexOf('Vocal') === 0, 'o título começa pela função: ' + c.titulo);

  const ics = app.icsDeUmaEscala(A1);
  ok(ics.indexOf('BEGIN:VEVENT') > 0 && ics.indexOf('END:VCALENDAR') > 0, 'arquivo .ics bem formado');
  ok(ics.indexOf('TRIGGER:-P1D') > 0, 'lembra um dia antes');
  ok(app.linkGoogleAgenda(A1).indexOf('https://calendar.google.com/calendar/render') === 0,
    'o link do evento avulso vai para o formulário do Google');
});

/* ---------- troca casada ---------- */

teste('ao assumir, aparecem as minhas datas que a outra pessoa pode cobrir', () => {
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(7)), evento(E0, diaRelativo(14))];
  db.escalas = [escala(A1, E1, VOZ, ANA),    // Ana pede troca desta
                escala(A2, E0, VOZ, BIA)];   // Bia serve na outra data
  usar(db);
  db.sessao = ANA; db.meuId = ANA;
  app.pedirTroca(A1, null, 'compromisso');
  const t = app.trocasAbertas()[0];
  db.sessao = BIA; db.meuId = BIA;
  const opcoes = app.permutasAoAssumir(t.id, BIA);
  igual(opcoes.length, 1, 'a data da Bia serve para a Ana');
  igual(opcoes[0].a.id, A2);
});

teste('sem casamento possível, não há o que oferecer', () => {
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(7)), evento(E0, diaRelativo(14))];
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E0, TEC, BIA)];
  db.pessoas[0].funcaoIds = [VOZ];            // Ana não faz teclado
  usar(db);
  db.sessao = ANA; db.meuId = ANA;
  app.pedirTroca(A1, null, '');
  const t = app.trocasAbertas()[0];
  db.sessao = BIA; db.meuId = BIA;
  igual(app.permutasAoAssumir(t.id, BIA).length, 0, 'a Ana não cobre a função da Bia');
});

teste('a permuta proposta ao assumir fecha as duas pontas quando aceita', () => {
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(7)), evento(E0, diaRelativo(14))];
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E0, VOZ, BIA)];
  usar(db);
  db.sessao = ANA; db.meuId = ANA;
  app.pedirTroca(A1, null, 'viagem');
  const pedido = app.trocasAbertas()[0];

  db.sessao = BIA; db.meuId = BIA;              // Bia propõe trocar de data
  app.pedirPermuta(A2, pedido.id, '');
  const proposta = app.trocasAbertas().find(x => x.permutaDe === pedido.id);
  ok(proposta, 'a proposta foi criada amarrada ao pedido');
  igual(proposta.paraId, ANA, 'a proposta vai para quem pediu a troca');

  db.sessao = ANA; db.meuId = ANA;              // Ana aceita
  app.aceitarTroca(proposta.id, ANA);
  igual(db.escalas.find(a => a.id === A1).pessoaId, BIA, 'Bia ficou com a data da Ana');
  igual(db.escalas.find(a => a.id === A2).pessoaId, ANA, 'Ana ficou com a data da Bia');
  igual(app.trocasAbertas().length, 0, 'nenhum pedido ficou aberto');
});

/* ---------- pedidos de culto que já passou ---------- */

teste('pedido de culto que já passou é fechado e some do mural', () => {
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(-2)), evento(E0, diaRelativo(7))];
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E0, VOZ, ANA)];
  usar(db);
  db.trocas = [
    { id: ID(200), escalaId: A1, deId: ANA, paraId: null, motivo: '', status: 'aberta' },
    { id: ID(201), escalaId: A2, deId: ANA, paraId: null, motivo: '', status: 'aberta' }
  ];
  db.avisos = [{ id: ID(210), paraId: BIA, texto: 'x', tipo: 'troca', ref: ID(200), lido: false,
                 quando: new Date().toISOString() }];
  ok(app.trocaVencida(db.trocas[0]), 'o culto de anteontem já passou');
  ok(!app.trocaVencida(db.trocas[1]), 'o da semana que vem não');

  igual(app.expirarTrocas(), 1, 'um pedido expirou');
  igual(db.trocas[0].status, 'expirada');
  igual(db.trocas[1].status, 'aberta', 'o pedido futuro continua valendo');
  igual(app.trocasAbertas().length, 1, 'só o futuro fica no mural');
  ok(db.avisos[0].lido, 'o convite daquele pedido para de cobrar atenção');
  igual(app.expirarTrocas(), 0, 'rodar de novo não mexe em nada');
});

teste('permuta presa a um pedido que expirou expira junto', () => {
  const db = mundo();
  db.eventos = [evento(E1, diaRelativo(-1)), evento(E0, diaRelativo(10))];
  db.escalas = [escala(A1, E1, VOZ, ANA), escala(A2, E0, VOZ, BIA)];
  usar(db);
  db.trocas = [
    { id: ID(220), escalaId: A1, deId: ANA, paraId: null, motivo: '', status: 'aberta' },
    { id: ID(221), escalaId: A2, deId: BIA, paraId: ANA, motivo: '', status: 'aberta',
      permutaDe: ID(220) }
  ];
  igual(app.expirarTrocas(), 2, 'o pedido vencido e a permuta amarrada a ele');
  igual(db.trocas[1].status, 'expirada', 'sem a outra ponta a permuta não fecha');
});

teste('pedido sem escala correspondente também sai do mural', () => {
  const db = mundo();
  usar(db);
  db.trocas = [{ id: ID(230), escalaId: ID(999), deId: ANA, paraId: null, motivo: '',
                 status: 'aberta' }];
  igual(app.expirarTrocas(), 1, 'pedido órfão não tem vaga para assumir');
});

/* ---------- informações do culto ---------- */

teste('informações do culto só existem quando há conteúdo', () => {
  ok(!app.temInfo({ obs: '   ', links: [] }), 'espaço em branco não é informação');
  ok(app.temInfo({ obs: 'Ensaio 30min antes', links: [] }));
  ok(app.temInfo({ obs: '', links: [{ titulo: 'x', url: 'https://a.b' }] }));
  ok(!app.urlOk('javascript:alert(1)'), 'link perigoso não passa');
  ok(app.urlOk('https://exemplo.com'));
});

/* ---------- código de acesso ---------- */

teste('validade do código de acesso', () => {
  const emDias = n => new Date(Date.now() + n * 86400000).toISOString();
  igual(app.validadeCodigo({}).cls, 'mut', 'sem data é sem validade');
  igual(app.validadeCodigo({ codigoExpira: emDias(-1) }).cls, 'bad', 'ontem já venceu');
  igual(app.validadeCodigo({ codigoExpira: emDias(2) }).cls, 'warn', 'dois dias é alerta');
  igual(app.validadeCodigo({ codigoExpira: emDias(20) }).cls, 'ok');
  ok(app.validadeCodigo({ codigoExpira: emDias(20) }).quando.indexOf('/') > 0, 'mostra a data');
});

teste('quem pode mexer no acesso de alguém', () => {
  const db = mundo();
  db.pessoas[1].perms = {};            // Bia é voluntária
  usar(db);
  db.sessao = BIA; db.meuId = BIA;
  ok(app.podeMexerNoAcesso(BIA), 'a própria pessoa pode');
  ok(!app.podeMexerNoAcesso(ANA), 'voluntária não mexe no acesso de outra');
  db.sessao = ANA; db.meuId = ANA;     // Ana é admin
  ok(app.podeMexerNoAcesso(BIA), 'quem cuida de pessoas pode');
});

teste('código gerado localmente tem o formato esperado', () => {
  const c = app.novoCodigo();
  igual(c.length, 6);
  ok(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(c), 'sem letras que se confundem: ' + c);
});

/* ---------- escopo por equipe ---------- */
const T2 = ID(60), SLIDE = ID(61), DUDA = ID(4);
/* duas equipes no mesmo culto: Louvor (T1) e Projeção (T2), e a Duda,
   que lidera só Projeção */
function mundoComProjecao() {
  const db = mundo();
  db.teams.push({ id: T2, nome: 'Projeção', cor: '#0071A4', antecedencia: 45,
    funcoes: [{ id: SLIDE, nome: 'Slide', qtd: 1 }] });
  db.pessoas.push(Object.assign(pessoa(DUDA, 'Duda', [SLIDE], { escalas: true, pessoas: true, escopo: [T2] }),
    { teamIds: [T2] }));
  db.pessoas.find(p => p.id === CAIO).funcaoIds.push(SLIDE);
  db.pessoas.find(p => p.id === CAIO).teamIds.push(T2);
  db.eventos[0].teamIds = [T1, T2];
  return db;
}

teste('líder sem equipes marcadas escala só a equipe em que serve; o resto vale para a igreja', () => {
  const db = usar(mundoComProjecao());
  const bia = db.pessoas.find(p => p.id === BIA);   // serve só no Louvor
  bia.perms = { escalas: true, pessoas: true };
  igual(app.escopoDe(bia), null);
  ok(app.podeEquipe(bia, 'escalas', T1), 'escala o Louvor');
  ok(!app.podeEquipe(bia, 'escalas', T2), 'não escala a Projeção');
  ok(app.podeEquipe(bia, 'pessoas', T2), 'cadastros continuam valendo para a igreja');
});

teste('quem não serve em equipe nenhuma escala todas', () => {
  const db = usar(mundoComProjecao());
  const bia = db.pessoas.find(p => p.id === BIA);
  bia.perms = { escalas: true }; bia.teamIds = []; bia.funcaoIds = [];
  ok(app.podeEquipe(bia, 'escalas', T1) && app.podeEquipe(bia, 'escalas', T2));
});

teste('líder de uma equipe só escala a própria equipe', () => {
  const db = usar(mundoComProjecao());
  const duda = db.pessoas.find(p => p.id === DUDA);
  ok(app.podeEquipe(duda, 'escalas', T2), 'deveria poder Projeção');
  ok(!app.podeEquipe(duda, 'escalas', T1), 'não deveria poder Louvor');
  ok(!app.podeEquipe(duda, 'trocas', T2), 'sem a permissão, o escopo não concede nada');
});

teste('no administrador, as equipes marcadas valem só para montar a escala', () => {
  const db = usar(mundoComProjecao());
  const ana = db.pessoas.find(p => p.id === ANA);
  ana.perms = { admin: true, escopo: [T2] };
  igual(app.escopoDe(ana), null);
  ok(app.podeEquipe(ana, 'escalas', T2), 'escala a Projeção');
  ok(!app.podeEquipe(ana, 'escalas', T1), 'não escala o Louvor');
  ok(app.podeEquipe(ana, 'pessoas', T1), 'o resto continua geral');
});

teste('bloqueio por turno: manhã não impede o culto da noite', () => {
  const db = usar(mundo());
  db.indisp.push({ pessoaId: BIA, data: '2027-05-02', turnos: 'manha' });
  ok(app.indisponivel(BIA, '2027-05-02', '09:00'), 'culto das 9h bloqueado');
  ok(!app.indisponivel(BIA, '2027-05-02', '19:00'), 'culto das 19h livre');
  ok(!app.indisponivel(BIA, '2027-05-02'), 'sem hora, só o dia todo conta');
  db.indisp.push({ pessoaId: CAIO, data: '2027-05-02', turnos: null });
  ok(app.indisponivel(CAIO, '2027-05-02', '19:00') && app.indisponivel(CAIO, '2027-05-02'), 'dia todo');
  igual(app.turnoDaHora('11:59'), 'manha'); igual(app.turnoDaHora('12:00'), 'tarde'); igual(app.turnoDaHora('18:00'), 'noite');
});

teste('líder de equipe só mexe em quem é da equipe dele', () => {
  const db = usar(mundoComProjecao());
  const duda = db.pessoas.find(p => p.id === DUDA);
  const bia = db.pessoas.find(p => p.id === BIA);   // só Louvor
  const caio = db.pessoas.find(p => p.id === CAIO); // Louvor e Projeção
  ok(!app.podePessoa(duda, 'pessoas', bia), 'Bia é só do Louvor');
  ok(app.podePessoa(duda, 'pessoas', caio), 'Caio também é de Projeção');
  ok(app.podePessoa(duda, 'pessoas', { teamIds: [] }), 'quem ainda não tem equipe pode ser completado');
});

teste('escala automática do líder de equipe não toca nas outras equipes', () => {
  const db = mundoComProjecao();
  db.escalas = [escala(A1, E1, VOZ, BIA)];
  usar(db);
  app.gerarEscala(db.eventos[0], true, [T2]);
  igual(escaladoEm(db, VOZ), BIA, 'o Louvor tinha de continuar como estava');
  ok(!escaladoEm(db, TEC), 'a vaga vazia do Louvor não é dele para preencher');
  ok(!!escaladoEm(db, SLIDE), 'a vaga de Projeção deveria ser preenchida');
});

teste('a mesma pessoa não entra em duas equipes no mesmo culto', () => {
  const db = mundoComProjecao();
  db.pessoas = db.pessoas.filter(p => p.id === CAIO || p.id === DUDA || p.id === ANA);
  db.escalas = [escala(A1, E1, VOZ, CAIO)];
  usar(db);
  db.pessoas.find(p => p.id === DUDA).funcaoIds = [];   // a Duda só lidera
  app.gerarEscala(db.eventos[0], false, [T2]);
  ok(escaladoEm(db, SLIDE) !== CAIO, 'Caio já está no Louvor nesse culto');
});

teste('a contagem do líder de equipe considera só as vagas dele', () => {
  const db = usar(mundoComProjecao());
  db.sessao = DUDA;
  const s = app.statusEscopo(db.eventos[0]);
  igual(s.total, 1, 'Projeção tem uma vaga');
  igual(app.statusEvento(db.eventos[0]).total, 3, 'o culto inteiro tem três');
  igual(app.pessoasNoEscopo().map(p => p.nome).sort(), ['Caio', 'Duda']);
});

/* ---------- foto de perfil ---------- */
const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

teste('a foto só entra no avatar se for imagem em base64', () => {
  ok(app.rosto({ nome: 'Ana Souza', foto: FOTO }).indexOf('<img') === 0, 'foto válida vira imagem');
  igual(app.rosto({ nome: 'Ana Souza', foto: 'https://exemplo.com/x.jpg' }), 'AS', 'URL externa não entra');
  igual(app.rosto({ nome: 'Ana Souza', foto: 'data:image/png;base64,x" onerror="alert(1)' }), 'AS', 'nada de HTML');
  igual(app.rosto({ nome: 'Ana Souza' }), 'AS');
});

teste('a foto não sobe enquanto o banco não tem a coluna, e sobe depois', () => {
  const db = usar(mundo());
  db.pessoas[0].foto = FOTO;
  const sem = app.achatar(db);
  app.montar({ perfis: sem.perfis });                       // banco antigo: linhas sem "foto"
  ok(!('foto' in app.achatar(db).perfis[0]), 'sem a coluna, a foto não pode ir');
  app.montar({ perfis: sem.perfis.map(r => Object.assign({ foto: null }, r)) });  // depois da migração
  igual(app.achatar(db).perfis.find(r => r.id === ANA).foto, FOTO);
  app.montar({ perfis: [] });
});

teste('quem está fora da escala de uma equipe não entra na escala automática', () => {
  const db = usar(mundo());
  const bia = db.pessoas.find(p => p.id === BIA);
  const tid = bia.teamIds[0], fid = bia.funcaoIds[0], ev = db.eventos[0];
  ok(app.candidatos(ev, tid, fid).some(p => p.id === BIA), 'antes, é candidata');
  bia.foraEscala = [tid];
  ok(!app.candidatos(ev, tid, fid).some(p => p.id === BIA), 'fora da escala, não é');
});

/* ---------- recursos de dezembro/2026 ---------- */
teste('regra "nunca no mesmo dia" deixa a vaga aberta; "evitar" só repete na falta', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true })];
  db.eventos.push(evento(E0, db.eventos[0].data));
  db.escalas = [escala(A1, E0, VOZ, ANA)];
  db.teams[0].regras = { mesmoDia: 'nao' };
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), undefined, 'nunca repete');
  db.teams[0].regras = { mesmoDia: 'evitar' };
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), ANA, 'só há ela');
});

teste('"evitar" prefere quem ainda não serve no dia, mesmo tendo servido mais no mês', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  const dia = db.eventos[0].data;
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true }), pessoa(BIA, 'Bia', [VOZ])];
  db.eventos.push(evento(E0, dia), evento(E_RECENTE, dia.slice(0, 8) + '01'), evento(E_ANTIGO, dia.slice(0, 8) + '02'));
  db.escalas = [escala(A1, E0, VOZ, ANA), escala(A2, E_RECENTE, VOZ, BIA), escala(ID(32), E_ANTIGO, VOZ, BIA)];
  if (['01', '02'].includes(dia.slice(8))) return;      // no começo do mês as datas coincidem
  usar(db);
  app.gerarEscala(db.eventos.find(e => e.id === E1), false);
  igual(escaladoEm(db, VOZ), BIA);
});

teste('máximo por mês é respeitado', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 1 }];
  db.teams[0].regras = { mesmoDia: 'sim', maxMes: 1 };
  db.eventos.push(evento(E0, db.eventos[0].data));
  db.escalas = [escala(A1, E0, VOZ, ANA)];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true })];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  igual(escaladoEm(db, VOZ), undefined);
});

teste('iniciante nunca fica sozinho nem com outro iniciante', () => {
  const db = mundo();
  db.teams[0].funcoes = [{ id: VOZ, nome: 'Vocal', qtd: 2 }];
  db.pessoas = [pessoa(ANA, 'Ana', [VOZ], { admin: true }), pessoa(BIA, 'Bia', [VOZ]), pessoa(CAIO, 'Caio', [VOZ])];
  db.pessoas[1].inicianteEm = [T1]; db.pessoas[2].inicianteEm = [T1];
  usar(db);
  app.gerarEscala(db.eventos[0], false);
  const quem = db.escalas.map(a => a.pessoaId);
  igual(quem.length, 2); ok(quem.includes(ANA), 'precisa de alguém experiente');
  db.escalas = []; db.pessoas = db.pessoas.slice(1);
  app.gerarEscala(db.eventos[0], false);
  igual(db.escalas.length, 0, 'só iniciantes: melhor vaga aberta');
});

teste('rascunho vai para a tabela própria e volta igual; publicado vai para escalas', () => {
  const db = usar(mundo());
  db.escalas = [Object.assign(escala(A1, E1, VOZ, ANA), { rascunho: true }), escala(A2, E1, TEC, ANA, 'confirmado')];
  const antes = app.achatar(db);
  ok(!('rascunhos' in antes), 'banco antigo: nada das tabelas novas');
  app.montar({ temNovos: true });
  const l = app.achatar(db);
  igual(l.escalas.map(a => a.id), [A2]); igual(l.rascunhos[0].itens.length, 1);
  const volta = app.montar(Object.assign({ temNovos: true }, l));
  igual(volta.escalas.filter(a => a.rascunho).map(a => [a.id, a.pessoaId, a.funcaoId, a.idx]), [[A1, ANA, VOZ, 0]]);
  const d = app.diff(l, app.achatar(volta));
  ok(!d.rascunhos && !d.escalas, 'ida e volta sem diferença');
  app.montar({ perfis: [] });
});

teste('desfazer devolve só o que a ação mudou', () => {
  const db = usar(mundo());
  db.escalas = [escala(A1, E1, VOZ, ANA)];
  app.comDesfazer(() => { db.escalas[0].status = 'confirmado'; });
  db.escalas.push(escala(A2, E1, TEC, BIA));               // chegou de outra pessoa no meio
  app.desfazer();
  igual(app.estado.DB.escalas.map(a => [a.id, a.status]), [[A1, 'pendente'], [A2, 'pendente']]);
});

teste('vaga aberta só aparece de escala publicada, para quem sabe e está livre', () => {
  const db = usar(mundo());
  igual(app.vagasQuePosso(BIA).length, 0, 'ninguém escalado ainda: o líder está montando');
  db.escalas = [escala(A1, E1, TEC, ANA)];
  igual(app.vagasQuePosso(BIA).map(v => v.fid), [VOZ]);
  igual(app.vagasQuePosso(ANA).length, 0, 'já serve neste culto');
  db.indisp = [{ pessoaId: BIA, data: db.eventos[0].data, turnos: null }];
  igual(app.vagasQuePosso(BIA).length, 0, 'bloqueou o dia');
});

teste('a resposta do mês bloqueia só o turno do culto e volta atrás', () => {
  const db = usar(mundo()), d = db.eventos[0].data;
  app.marcarTurnoDia(BIA, d, 'noite', true);
  igual(db.indisp, [{ pessoaId: BIA, data: d, turnos: 'noite' }]);
  app.marcarTurnoDia(BIA, d, 'manha', true); igual(db.indisp[0].turnos, 'manha,noite');
  app.marcarTurnoDia(BIA, d, 'noite', false); app.marcarTurnoDia(BIA, d, 'manha', false);
  igual(db.indisp, []);
});

teste('planilha: célula não vira fórmula e aspas são escapadas', () => {
  igual(app.celulaCsv('=1+1'), "'=1+1");
  igual(app.celulaCsv('Ana; "Nina"'), '"Ana; ""Nina"""');
  igual(app.celulaCsv(null), '');
});

teste('tempo real: hora e data em formatos diferentes são o mesmo valor', () => {
  ok(app.mesmoValor('09:00', '09:00:00')); ok(app.mesmoValor('2026-12-20T10:00:00Z', '2026-12-20T10:00:00+00:00'));
  ok(!app.mesmoValor('09:00', '10:00')); ok(app.mesmoValor(null, undefined));
});

/* ---------- execução ---------- */
for (const [nome, fn] of casos) {
  try { fn(); passou++; console.log('  ok   ' + nome); }
  catch (e) { falhou++; console.log('  FALHOU  ' + nome + '\n         ' + e.message); }
}
console.log('\n' + passou + ' passaram, ' + falhou + ' falharam');
process.exit(falhou ? 1 : 0);
