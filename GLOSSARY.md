# Hockpay

Simulador de gateway de pagamento: o lojista integra contra uma API que se comporta como um gateway real, e a mesa opera as lojas por dentro.

## Mesa

**Operador**:
Pessoa interna que opera o Hockpay pela **Mesa**. Nao e um lojista com mais permissao.
_Avoid_: admin, usuario interno

**Mesa**:
A superficie onde **Operadores** decidem sobre lojas, investigam e agem por elas.
_Avoid_: backoffice, painel admin

**Fila**:
As lojas que pediram LIVE e esperam a decisao de um **Operador**. Nao inclui **Suspeitas**.
_Avoid_: fila de revisao, inbox

**Trilha da mesa**:
O registro do que um **Operador** fez, uma linha por ato, gravada junto com a mudanca que descreve. So tem ato humano: o que o lojista pede e o que o **Motor de risco** levanta ficam fora.
_Avoid_: log de auditoria, audit log, historico

## Antifraude

**Motor de risco**:
A parte do sistema que olha o movimento LIVE das lojas e levanta **Suspeitas**. Nao e um **Operador**, nao age sobre a loja e nao escreve na **Trilha da mesa**.
_Avoid_: antifraude (como nome de componente), scoring

**Suspeita**:
O que o **Motor de risco** levanta sobre uma loja, com a evidencia como estava naquele momento. Fica aberta ate um **Operador** confirma-la ou descarta-la, com motivo, mesmo que a loja perca LIVE; essa decisao entra na **Trilha da mesa** e nao tem efeito sozinha sobre a loja.
_Avoid_: alerta, anomalia, flag, caso

**Tipo de Suspeita**:
O padrao que uma **Suspeita** aponta: **Volume** (dinheiro demais pago na janela), **Valor atipico** (um pagamento muito acima do ticket medio da loja), **Transacoes rapidas** (pagamentos demais criados em pouco tempo) ou **Taxa de Recusa** (cartoes demais recusados na janela). Os tipos sao independentes: o mesmo movimento pode levantar uma **Suspeita** de cada.
_Avoid_: velocity, ticket alto, rajada

**Taxa de Recusa**:
O **Tipo de Suspeita** do teste de cartao: a parte das tentativas de cartao LIVE da ultima hora que terminou em **Recusa**, de qualquer motivo e de qualquer origem (API ou tentativa do checkout). Tentativa e todo cartao LIVE criado na janela, aprovado ou recusado; Pix falho ou expirado nao conta. So e julgada com ao menos 10 tentativas na janela, e a **Suspeita** guarda quantas foram: "70% (7 de 10 tentativas)".
_Avoid_: taxa de falha, taxa de erro, decline rate (na conversa)

**Media da loja**:
A linha de base de uma loja para um **Tipo de Suspeita**, tirada do movimento LIVE anterior a janela, na unidade do tipo: dinheiro por hora no **Volume**, ticket medio no **Valor atipico**, pagamentos por 10 minutos nas **Transacoes rapidas**, a taxa de **Recusa** historica, em pontos-base, na **Taxa de Recusa** (zero quando a historia tem menos de 10 tentativas).
_Avoid_: referencia da loja, baseline

**Limiar**:
O que a medida da janela precisa alcancar para levantar a **Suspeita**: o maior entre um multiplo da **Media da loja** e um piso fixo do tipo. A **Referencia** e qual dos dois venceu.
_Avoid_: gatilho, threshold (na conversa)

**Referencia**:
O termo que venceu no **Limiar**: a **Media da loja** ou o piso. Nao e a linha de base.
_Avoid_: referencia da loja (para a **Media da loja**)

## Lojista

**Alerta**:
Aviso que o lojista configura para receber, no canal dele, quando um evento da propria loja acontece. Nao tem relacao com **Suspeita**.
_Avoid_: notificacao

## Cartao

**Cartao de teste**:
Um numero do catalogo publico e fechado que decide o resultado da autorizacao: aprova ou recusa com um motivo. E o mesmo em TEST e em LIVE, porque LIVE tambem e simulado. Qualquer outro numero e erro de requisicao, nunca **Recusa**.
_Avoid_: cartao fake, cartao magico, numero de teste

**Recusa**:
O resultado negativo de uma autorizacao de cartao, sempre com um motivo (`insufficient_funds`, `stolen_card`, `incorrect_cvc`, `expired_card`, `generic_decline`). O pagamento nasce FAILED com o motivo em `failedReason`. Nao e erro de requisicao: a requisicao estava certa e quem disse nao foi o emissor.
_Avoid_: declinio, negativa, erro de cartao

**Bandeira**:
A rede do cartao, Visa ou Mastercard, tirada do inicio do numero. Com os 4 ultimos digitos e a validade, e tudo o que o Hockpay guarda do cartao.
_Avoid_: brand (na conversa), emissor
