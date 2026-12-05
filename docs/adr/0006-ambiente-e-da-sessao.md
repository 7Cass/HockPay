# O ambiente do lojista e da sessao, guardado no Merchant

`Merchant.currentEnvironment` e a fonte, ao lado de `currentStoreId`; o token so carrega a copia. Quando o campo falta, o guard cai em TEST (`?? Environment.TEST`): e a falha fechada, e o `??` fica de proposito. Trocar de ambiente segue a ordem do `switch-store`: valida, persiste, revoga o refresh e reemite o par. As outras abas recarregam via `SessionSyncService`.

- **Trocar de loja volta para TEST.** Habilitacao e fato da loja, e carregar LIVE para uma loja que nunca pediu seria um estado que nenhuma regra autorizou. O custo aceito e reselecionar LIVE a cada troca.
- **O refresh degrada em vez de falhar.** Se a loja perdeu LIVE, o refresh reemite em TEST e persiste isso; o lojista suspenso continua entrando.
- **Tolerado:** um access token antigo le o ambiente anterior por ate 15 minutos. Ele nao move dinheiro (ver 0005). Reabre se o token passar a viver mais.
