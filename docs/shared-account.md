# Conta compartilhada

Dois logins podem operar sobre os mesmos dados financeiros: um é o **dono dos dados** e o outro é
**membro**. O membro vê, cria, edita e dá baixa (marca como pago) em tudo que é financeiro —
contas, cartões, transações, faturas, boletos, recorrências, orçamentos, metas, dívidas, pessoas,
anexos, caixa de entrada, relatórios e notificações — exatamente como o dono. Não há cópia nem
sincronização: os dados continuam pertencendo ao dono e o membro apenas opera sobre eles.

## Como funciona

A tabela `shared_account_members` guarda o vínculo `member_user_id -> owner_user_id` (uma linha por
membro; um login pertence a no máximo uma conta compartilhada). No middleware de autenticação, as
rotas financeiras resolvem o login para o dono dos dados (`userId` do contexto) e preservam a
identidade do login em `authUserId`. Usuários sem vínculo operam sobre os próprios dados, sem
nenhuma mudança de comportamento. Se a consulta do vínculo falhar, a requisição falha — nunca cai
silenciosamente para a conta vazia do membro.

Vínculos não encadeiam: o dono não pode ser membro de outra conta e quem já é dono de membros não
pode virar membro. O script de vínculo impõe isso e a resolução é de um salto só.

## O que continua pessoal

Estas áreas sempre agem sobre o login, nunca sobre o dono:

- **Ajustes da conta** (`/settings`): segurança, reset e exclusão agem só sobre o próprio login —
  o membro não consegue resetar nem excluir a conta/dados do dono.
- **Preferências** (`/preferences`): tema, página inicial etc. são de cada login. Conta/cartão
  padrão apontam para dados do próprio login, então o membro não consegue fixar como padrão uma
  conta do dono.
- **Tokens de dispositivo e pareamento mobile**: cada login gerencia os próprios tokens/sessões e
  não vê nem revoga os do outro. As capturas enviadas pelo celular do membro, porém, caem na caixa
  de entrada compartilhada.
- **Conexões entre pessoas**: convites e conexões pertencem ao login; o membro não vê as conexões
  do dono nem cria convites para as pessoas do dono.
- **IA** (`/ai-*`): provedores, consentimento de compartilhamento de dados, chats e diagnósticos
  são do login. O membro não usa as credenciais de IA do dono — e a IA do membro enxerga apenas os
  dados (vazios) do próprio login.
- **Novidades** (`/releases`): estado de leitura por login.

Consequências do compartilhamento total: notificações lidas/arquivadas e relatórios agendados por
pessoa são compartilhados (são dados do dono), e os limites de taxa das rotas financeiras são
contados por dono dos dados, ou seja, os dois logins dividem o mesmo orçamento de requisições.

## Vincular e desvincular

Em Ajustes → Integrações → Conta compartilhada, o dono gera um código de uso único válido por
24 horas (somente o hash SHA-256 é guardado; gerar outro ou revogar invalida o anterior) e a
outra pessoa cola o código na mesma tela da conta dela. O dono pode revogar membros e o membro
pode se desvincular. Os dois logins precisam existir antes; os dados próprios do membro ficam
guardados e voltam a aparecer se o vínculo for removido. O script do operador continua disponível.

```bash
# na raiz do repositório
pnpm db:shared-account -- --member-email=membro@exemplo.com --owner-email=dono@exemplo.com
pnpm db:shared-account -- --list
pnpm db:shared-account -- --member-email=membro@exemplo.com --unlink
```

Dentro do contêiner da API em produção (a imagem roda o código-fonte com `tsx`):

```bash
node --import tsx src/scripts/shared-account.ts --member-email=membro@exemplo.com --owner-email=dono@exemplo.com
```

Equivalente em SQL, se preferir:

```sql
INSERT INTO shared_account_members (member_user_id, owner_user_id)
SELECT m.id, o.id
FROM "user" m, "user" o
WHERE lower(m.email) = 'membro@exemplo.com' AND lower(o.email) = 'dono@exemplo.com';
```

O vínculo vale imediatamente na próxima requisição (sem cache) e a remoção também. Excluir o login
do membro ou do dono remove o vínculo em cascata; excluir o dono apaga os dados compartilhados,
como já acontecia com a conta dele.
