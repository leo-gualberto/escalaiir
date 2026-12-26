-- Rascunho, regras, tempo real, vagas, pergunta do mes, quem nao chegou,
-- tarefas por funcao e treinamento
--
-- Precisa das migracoes anteriores (a ultima e migracao-fora-da-escala.sql).
-- Rode ANTES de publicar o app novo. Pode rodar duas vezes sem problema.
-- O app so liga estes recursos quando encontra as tabelas novas.
-- Para desfazer: bloco no fim.

begin;

-- 1) RASCUNHO: a escala em montagem mora aqui, fora da tabela "escalas". Por
--    isso nada do que ja existe (notificacao, agenda do celular, check-in)
--    enxerga um rascunho. Publicar e gravar em "escalas" e apagar daqui.
create table if not exists public.rascunhos (
  evento_id uuid not null references public.eventos(id) on delete cascade,
  equipe_id uuid not null references public.equipes(id) on delete cascade,
  itens jsonb not null default '[]',
  atualizado_em timestamptz not null default now(),
  primary key (evento_id, equipe_id)
);
alter table public.rascunhos enable row level security;
drop policy if exists ra_lider on public.rascunhos;
create policy ra_lider on public.rascunhos for all to authenticated
  using (pode('escalas') and evento_id in (select id from eventos where igreja_id = minha_igreja()))
  with check (pode('escalas') and evento_id in (select id from eventos where igreja_id = minha_igreja())
              and equipe_id in (select id from equipes where igreja_id = minha_igreja()));

-- 2) REGRAS da escala automatica, por equipe, e quem ainda e iniciante nela
alter table public.equipes add column if not exists regras jsonb not null default '{}';
alter table public.perfis add column if not exists iniciante_em uuid[] not null default '{}';

-- 5) VAGA ABERTA: "eu posso". O lider decide.
create table if not exists public.candidaturas (
  id uuid primary key default gen_random_uuid(),
  evento_id uuid not null references public.eventos(id) on delete cascade,
  funcao_id uuid not null references public.funcoes(id) on delete cascade,
  slot int not null default 0,
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  status text not null default 'aberta' check (status in ('aberta', 'aceita', 'recusada')),
  criada_em timestamptz not null default now(),
  unique (evento_id, funcao_id, slot, perfil_id)
);
alter table public.candidaturas enable row level security;
drop policy if exists ca_ver on public.candidaturas;
create policy ca_ver on public.candidaturas for select to authenticated
  using (perfil_id = meu_perfil() or (pode('escalas') and eh_da_minha_igreja(perfil_id)));
drop policy if exists ca_criar on public.candidaturas;
create policy ca_criar on public.candidaturas for insert to authenticated
  with check (status = 'aberta' and perfil_id = meu_perfil()
    and evento_id in (select id from eventos where igreja_id = minha_igreja() and data >= current_date - 1)
    and exists (select 1 from habilidades h where h.perfil_id = meu_perfil() and h.funcao_id = candidaturas.funcao_id));
drop policy if exists ca_decidir on public.candidaturas;
create policy ca_decidir on public.candidaturas for update to authenticated
  using (pode('escalas') and eh_da_minha_igreja(perfil_id))
  with check (pode('escalas') and eh_da_minha_igreja(perfil_id));
drop policy if exists ca_apagar on public.candidaturas;
create policy ca_apagar on public.candidaturas for delete to authenticated
  using (perfil_id = meu_perfil() or (pode('escalas') and eh_da_minha_igreja(perfil_id)));

-- 6) PERGUNTA DO MES: quem ja respondeu (os dias ficam em indisponibilidades)
create table if not exists public.respostas_mes (
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  mes text not null check (mes ~ '^\d{4}-\d{2}$'),
  respondida_em timestamptz not null default now(),
  primary key (perfil_id, mes)
);
alter table public.respostas_mes enable row level security;
drop policy if exists rm_ver on public.respostas_mes;
create policy rm_ver on public.respostas_mes for select to authenticated
  using (perfil_id = meu_perfil() or (pode('escalas') and eh_da_minha_igreja(perfil_id)));
drop policy if exists rm_minha on public.respostas_mes;
create policy rm_minha on public.respostas_mes for all to authenticated
  using (perfil_id = meu_perfil()) with check (perfil_id = meu_perfil());

-- 8) TAREFAS por funcao, e o que cada um ja fez naquele culto
alter table public.funcoes add column if not exists tarefas jsonb not null default '[]';
alter table public.escalas add column if not exists tarefas_ok jsonb not null default '[]';

-- 9) EM TREINAMENTO: acompanha o culto sem ocupar vaga
create table if not exists public.treinos (
  id uuid primary key default gen_random_uuid(),
  evento_id uuid not null references public.eventos(id) on delete cascade,
  funcao_id uuid not null references public.funcoes(id) on delete cascade,
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  criado_em timestamptz not null default now(),
  unique (evento_id, perfil_id)
);
alter table public.treinos enable row level security;
drop policy if exists tr_ver_igreja on public.treinos;
create policy tr_ver_igreja on public.treinos for select to authenticated
  using (eh_da_minha_igreja(perfil_id));
drop policy if exists tr_lider on public.treinos;
create policy tr_lider on public.treinos for all to authenticated
  using (pode('escalas') and eh_da_minha_igreja(perfil_id))
  with check (pode('escalas') and eh_da_minha_igreja(perfil_id)
              and evento_id in (select id from eventos where igreja_id = minha_igreja()));

revoke all on public.rascunhos, public.candidaturas, public.respostas_mes, public.treinos from anon;
grant select, insert, update, delete
  on public.rascunhos, public.candidaturas, public.respostas_mes, public.treinos to authenticated;

-- Quem lidera a escala de uma equipe: a mesma regra do app. Com equipes
-- marcadas nas permissoes, valem essas; sem nenhuma, as equipes em que a
-- pessoa serve; quem nao serve em nenhuma lidera todas.
create or replace function public.lidera_equipe(p_perfil uuid, p_equipe uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when not (coalesce((p.perms->>'admin')::boolean, false)
                or coalesce((p.perms->>'escalas')::boolean, false)) then false
      when coalesce(case when jsonb_typeof(p.perms->'escopo') = 'array'
                         then jsonb_array_length(p.perms->'escopo') end, 0) > 0
        then (p.perms->'escopo') ? p_equipe::text
      when exists (select 1 from habilidades h where h.perfil_id = p.id)
        then exists (select 1 from habilidades h join funcoes f on f.id = h.funcao_id
                      where h.perfil_id = p.id and f.equipe_id = p_equipe)
      -- quem cuida da igreja inteira so recebe o que nao tem um lider proprio
      else not exists (
        select 1 from perfis o where o.igreja_id = p.igreja_id and o.id <> p.id
           and (coalesce((o.perms->>'admin')::boolean, false) or coalesce((o.perms->>'escalas')::boolean, false))
           and ((jsonb_typeof(o.perms->'escopo') = 'array' and (o.perms->'escopo') ? p_equipe::text)
             or (coalesce(case when jsonb_typeof(o.perms->'escopo') = 'array' then jsonb_array_length(o.perms->'escopo') end, 0) = 0
                 and exists (select 1 from habilidades h join funcoes f on f.id = h.funcao_id
                              where h.perfil_id = o.id and f.equipe_id = p_equipe)))) end
    from perfis p where p.id = p_perfil), false)
$$;
revoke all on function public.lidera_equipe(uuid, uuid) from public, anon, authenticated;

-- 5b) alguem se ofereceu: avisa so quem lidera aquela equipe
create or replace function public.candidatura_avisar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into avisos (para_id, texto, tipo, ref)
  select l.id, p.nome || ' pode servir em ' || f.nome || ', ' || ev.titulo || ' (' || to_char(ev.data, 'DD/MM')
               || '). Abra o app para confirmar.', 'alerta', ev.id
    from funcoes f, eventos ev, perfis p, perfis l
   where f.id = new.funcao_id and ev.id = new.evento_id and p.id = new.perfil_id
     and l.igreja_id = ev.igreja_id and l.id <> p.id and lidera_equipe(l.id, f.equipe_id);
  return null;
end $$;
revoke all on function public.candidatura_avisar() from public, anon, authenticated;
drop trigger if exists candidaturas_avisar on public.candidaturas;
create trigger candidaturas_avisar after insert on public.candidaturas
  for each row when (new.status = 'aberta') execute function public.candidatura_avisar();

-- 7) QUEM AINDA NAO CHEGOU: 5 minutos depois do horario de chegada de cada
--    equipe, o lider dela recebe os nomes de quem nao fez check-in. Um aviso
--    por equipe em cada culto, e so em igreja que usa o check-in.
alter table public.eventos_equipes add column if not exists alerta_ausentes timestamptz;
create or replace function public.avisar_quem_nao_chegou()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; v_agora timestamp := now() at time zone 'America/Sao_Paulo'; v_n int := 0; v_quem text;
begin
  for r in
    select ev.id evento_id, ev.igreja_id, ev.titulo, eq.id equipe_id, eq.nome equipe,
           coalesce(ee.chegada, ev.hora - make_interval(mins => coalesce(eq.antecedencia, 30))) chegada,
           array_agg(split_part(p.nome, ' ', 1) order by p.nome) filter (where e.chegou_em is null) nomes,
           count(*) filter (where e.chegou_em is null) faltam, count(*) total
      from eventos_equipes ee
      join eventos ev on ev.id = ee.evento_id
      join equipes eq on eq.id = ee.equipe_id
      join funcoes f on f.equipe_id = eq.id
      join escalas e on e.evento_id = ev.id and e.funcao_id = f.id
      join perfis p on p.id = e.perfil_id
     where ev.data = v_agora::date and ee.alerta_ausentes is null
       and exists (select 1 from escalas e2 join eventos v2 on v2.id = e2.evento_id
                    where v2.igreja_id = ev.igreja_id and v2.data >= v_agora::date - 30
                      and e2.chegou_em is not null)
     group by ev.id, eq.id, ee.chegada
  loop
    if r.faltam = 0 or v_agora < v_agora::date + r.chegada + interval '5 minutes'
       or v_agora > v_agora::date + r.chegada + interval '60 minutes' then continue; end if;
    v_quem := case when r.faltam = r.total and r.total > 1 then 'ninguém fez check-in ainda'
                   when r.faltam = 1 then r.nomes[1] || ' ainda não chegou'
                   else array_to_string(r.nomes[1:5], ', ')
                        || case when r.faltam > 5 then ' e mais ' || (r.faltam - 5) else '' end
                        || ' ainda não chegaram' end;
    insert into avisos (para_id, texto, tipo, ref)
    select l.id, r.equipe || ': ' || v_quem || '. A chegada era às ' || to_char(r.chegada, 'HH24:MI')
                 || ' (' || r.titulo || ').', 'alerta', r.evento_id
      from perfis l where l.igreja_id = r.igreja_id and lidera_equipe(l.id, r.equipe_id);
    update eventos_equipes set alerta_ausentes = now()
     where evento_id = r.evento_id and equipe_id = r.equipe_id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.avisar_quem_nao_chegou() from public, anon, authenticated;

-- 1b) rascunho esquecido: 3 dias antes do culto, lembra o lider de publicar
create or replace function public.avisar_rascunho_esquecido(p_dias int default 3)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  insert into avisos (para_id, texto, tipo, ref)
  select l.id, 'A escala de ' || eq.nome || ' em ' || ev.titulo || ' (' || to_char(ev.data, 'DD/MM')
               || ') ainda é rascunho. A equipe só fica sabendo quando você publicar.', 'alerta', ev.id
    from rascunhos ra
    join eventos ev on ev.id = ra.evento_id
    join equipes eq on eq.id = ra.equipe_id
    join perfis l on l.igreja_id = ev.igreja_id and lidera_equipe(l.id, eq.id)
   where ev.data = current_date + p_dias and jsonb_array_length(ra.itens) > 0;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.avisar_rascunho_esquecido(int) from public, anon, authenticated;

-- 6b) a pergunta do mes: dia 20 para todos, dia 25 so para quem nao respondeu
create or replace function public.perguntar_mes()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n int; v_prox date := (date_trunc('month', now() at time zone 'America/Sao_Paulo') + interval '1 month')::date;
  v_nome text := (array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto',
                        'setembro','outubro','novembro','dezembro'])[extract(month from v_prox)::int];
begin
  insert into avisos (para_id, texto, tipo)
  select p.id, 'Quais cultos de ' || v_nome || ' você não pode? Abra o app e responda em 1 minuto.', 'mes'
    from perfis p
   where exists (select 1 from habilidades h where h.perfil_id = p.id)
     and exists (select 1 from eventos ev where ev.igreja_id = p.igreja_id
                  and ev.data >= v_prox and ev.data < v_prox + interval '1 month')
     and not exists (select 1 from respostas_mes r where r.perfil_id = p.id and r.mes = to_char(v_prox, 'YYYY-MM'));
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.perguntar_mes() from public, anon, authenticated;

-- agendamentos (o cron conta em UTC: 13h07 UTC = 10h07 em Brasilia)
select cron.schedule('push-quem-nao-chegou', '*/5 * * * *', $$select public.avisar_quem_nao_chegou()$$);
select cron.schedule('push-rascunho-esquecido', '22 12 * * *', $$select public.avisar_rascunho_esquecido(3)$$);
select cron.schedule('push-pergunta-do-mes', '7 13 20,25 * *', $$select public.perguntar_mes()$$);

-- 3) TEMPO REAL: o app recebe as mudancas destas tabelas na hora. As regras
--    de acesso continuam valendo: cada um so recebe o que ja pode ver.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['escalas','eventos','eventos_equipes','trocas','avisos',
                           'rascunhos','candidaturas','treinos'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;

-- conferencia: deve devolver uma linha com 4 tabelas, 3 agendamentos e 8 em tempo real
select (select count(*) from pg_tables where schemaname = 'public'
          and tablename in ('rascunhos','candidaturas','respostas_mes','treinos')) as tabelas,
       (select count(*) from cron.job where jobname in
          ('push-quem-nao-chegou','push-rascunho-esquecido','push-pergunta-do-mes')) as agendamentos,
       (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
          and tablename in ('escalas','eventos','eventos_equipes','trocas','avisos',
                            'rascunhos','candidaturas','treinos')) as tempo_real;

/* ---------------- DESFAZER ----------------
-- publique os rascunhos antes: eles sao apagados junto com a tabela
select cron.unschedule('push-quem-nao-chegou');
select cron.unschedule('push-rascunho-esquecido');
select cron.unschedule('push-pergunta-do-mes');
drop function if exists public.avisar_quem_nao_chegou();
drop function if exists public.avisar_rascunho_esquecido(int);
drop function if exists public.perguntar_mes();
drop table if exists public.rascunhos, public.candidaturas, public.respostas_mes, public.treinos;
drop function if exists public.candidatura_avisar();
drop function if exists public.lidera_equipe(uuid, uuid);
alter table public.equipes drop column if exists regras;
alter table public.perfis drop column if exists iniciante_em;
alter table public.funcoes drop column if exists tarefas;
alter table public.escalas drop column if exists tarefas_ok;
alter table public.eventos_equipes drop column if exists alerta_ausentes;
*/
