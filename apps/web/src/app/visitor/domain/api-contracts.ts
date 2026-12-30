/**
 * A costura do visitante.
 *
 * `visitor/` é quem chega sem sessão: a landing, o login e o cadastro do
 * lojista. Como `admin/` e `merchant/`, a pasta fala com o resto do app por um
 * arquivo só, e é este (ADR 0009).
 *
 * O que passa por aqui é a porta de entrada do lojista, e nada além dela:
 *
 * - `AuthService` e `MerchantService`: entrar e criar conta. São do lojista
 *   porque é para a sessão dele que a porta leva; a mesa tem a própria entrada,
 *   em `admin/pages/login`.
 * - `apiErrorMessage`: o envelope de erro da API, em português.
 * - `environment`: onde a API responde, para os exemplos da landing apontarem
 *   para o endereço de verdade.
 * - `ApiHealthService`: se ela está no ar, para a página não mandar ninguém
 *   preencher um cadastro que não tem para onde ir.
 * - `sessionHint`: se este navegador já entrou, para a página oferecer o painel
 *   a quem é de casa, e não o cadastro.
 *
 * O que deliberadamente NÃO passa: peça de tela do console ou da mesa. A landing
 * e a entrada têm o carvão e osso da marca, em `visitor/ui`.
 */
export { apiErrorMessage } from '../../core/http/api-error-message';
export { ApiHealthService } from '../../core/services/api-health.service';
export { AuthService } from '../../core/services/auth.service';
export { MerchantService } from '../../core/services/merchant.service';
export { sessionHint } from '../../core/services/session-hint';
export { environment } from '../../../environments/environment';
