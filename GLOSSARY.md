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

## Lojista

**Alerta**:
Aviso que o lojista configura para receber, no canal dele, quando um evento da propria loja acontece. Nao tem relacao com **Suspeita**.
_Avoid_: notificacao
