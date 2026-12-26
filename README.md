# Escala da Equipe

App de escala de voluntários dos ministérios da igreja (PWA de arquivo único).

- **Produção:** https://tecnica.escalaiir.com (também em escalaiir.netlify.app)
- **Stack:** HTML/CSS/JS em arquivo único (`index.html`), PWA com service worker (`sw.js`), backend Supabase.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | O app inteiro: estilos, telas e lógica |
| `sw.js` | Service worker: cache offline e notificações push |
| `manifest.webmanifest` | Manifesto do PWA |
| `icon-192.png`, `icon-512.png` | Ícones do app |
| `fontes/` | Archivo, a letra do app (licença OFL), servida daqui para funcionar offline |

## Migrações do banco

O app fala direto com o Supabase. Quando uma versão passa a gravar uma coluna nova,
o script correspondente em `migracoes/` precisa rodar no SQL Editor **antes** do deploy —
senão a sincronização daquela tabela para. O próprio app avisa em
**Perfil → Diagnóstico da nuvem** qual script está faltando.

| Script | O que adiciona |
|---|---|
| `migracoes/migracao-info-culto.sql` | `eventos.obs` e `eventos.links` — a área de informações do culto (v1.2) |
| `migracoes/migracao-multi-igreja.sql` | escopo de igreja nas políticas que só checavam permissão, e código de acesso único |
| `migracoes/criar-igreja.sql` | script para criar um time novo, isolado, com o perfil de administrador dele |
| `migracoes/migracao-troca-expirada.sql` | aceita `status='expirada'` em trocas — obrigatória junto com a versão que fecha pedidos de culto passado |
| `migracoes/migracao-foto-perfil.sql` | Foto de perfil: coluna `foto` em `perfis`, com trava de tamanho e formato |
| `migracoes/migracao-avisos-de-troca.sql` | Pedido de troca avisa a equipe e o líder pelo banco (o celular do voluntário não sabe quem pode assumir) |
| `migracoes/migracao-presenca-fotos-agenda.sql` | Presença no dia (`escalas.chegou_em`), foto dos colegas, desligar a agenda e aviso ao líder de quem não confirmou |
| `migracoes/migracao-equipe-checkin.sql` | Equipe de check-in: `saiu_em`, `presenca_por`, permissão `es_checkin` e trava de presença |
| `migracoes/migracao-indisponibilidade-por-turno.sql` | Bloqueio por turno (`indisponibilidades.turnos`), regra `bloqueou()` nas trocas |
| `migracoes/migracao-fora-da-escala.sql` | Fora da escala por equipe (`perfis.fora_da_escala`), respeitado nas trocas |
| `migracoes/migracao-dez-recursos.sql` | Rascunho e publicar, regras da escala automática, tempo real, vaga aberta, pergunta do mês, aviso de quem não chegou, tarefas por função e treinamento (v2.0). Precisa de todas as anteriores |
| `migracoes/correcao-agenda-token.sql` | conserta a geração do token da agenda do celular: `gen_random_bytes` mora em `extensions`, não em `public` |
| `migracoes/migracao-codigos-acesso.sql` | contagem de uso do código, `novo_codigo()` e `revogar_acessos()` (v1.3). Código não vence: a coluna de validade existe, mas só é usada se alguém chamar `novo_codigo(perfil, dias)` |

## Testes

```bash
node testes/rodar.js
```

Sem dependências. Cobrem o rodízio (que é mensal: a conta zera na virada do mês),
a sincronização por janela de 12 meses, a trava de edição simultânea e as trocas.
Veja `testes/README.md`.

## Deploy

Dois destinos, ambos a partir da branch `main` deste repositório, sem etapa de build:

| Endereço | Onde | Como |
|---|---|---|
| `tecnica.escalaiir.com` | Cloudflare Worker `wispy-base-2c74` (só arquivos estáticos) | Workers Builds: cada push roda `npx wrangler deploy` com a configuração de `wrangler.jsonc` |
| `escalaiir.netlify.app` | Netlify (projeto `escalaiir`) | Deploy contínuo do `main`, sem build command, publish na raiz |

O `.assetsignore` mantém README, migrações e metadados do Git fora do site publicado.

## Histórico

Este repositório foi criado a partir do código publicado em produção (setembro/2026).
