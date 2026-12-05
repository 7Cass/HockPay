# Quem move dinheiro rele a loja; o caminho do sistema e isento

O token carrega uma copia do ambiente e nada o revoga em voo (vive ate 15 min). Por isso todo caminho que move dinheiro rele a loja na propria chamada e passa por `assertLiveEnvironmentEnabled`. Esse e um gate so, e nao um predicado novo de "esta suspensa?". E assim que suspender uma loja vale na hora sem revogar token. Em TEST o gate nao le a loja.

As excecoes sao explicitas e fail-closed:

- **`systemInitiated`**: liquidacao, expiracao e fechamento de saque nao consultam habilitacao. Bloquea-los prenderia dinheiro LIVE em `pending`/`blocked` para sempre quando a mesa suspende, o que e pior do que a suspensao tenta evitar.
- **`operatorInitiated`**: a mesa saca ou estorna por uma loja aberta, por chamado.
