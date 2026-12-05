import type { HttpResourceRef } from '@angular/common/http';
import { computed, untracked } from '@angular/core';

/**
 * Um recurso de leitura cujo `value()` nunca lança.
 *
 * `defaultValue` existia para a tela nunca precisar perguntar se o valor
 * chegou — mas no Angular 21 ele só vale antes da primeira resposta e durante
 * um reload: com o recurso em erro, `value()` lança `ResourceValueError`. Um
 * binding que lê `value()` fora do ramo `@if (failure())` derruba a atualização
 * da view inteira, e o painel de erro, com o "Tentar de novo", nunca aparece.
 *
 * Toda leitura da camada `data/` passa por aqui, e a tela não precisa lembrar
 * disso em cada binding: no erro, `value()` devolve o mesmo vazio do
 * `defaultValue`, e quem conta o erro é o `error()` do recurso.
 *
 * O resto do recurso é o original: sinais próprios (`status`, `error`,
 * `isLoading`…) passam como estão, e os métodos (`reload`, `hasValue`…) rodam
 * com o recurso de verdade como `this`.
 */
export function readable<T>(resource: HttpResourceRef<T>): HttpResourceRef<T> {
  // Logo depois de criado o recurso ainda não respondeu, e `value()` é o
  // `defaultValue` — o mesmo vazio que a tela já sabe mostrar.
  const fallback = untracked(() => resource.value());
  const value = computed(() => (resource.hasValue() ? resource.value() : fallback));

  return new Proxy(resource, {
    get(target, property) {
      if (property === 'value') return value;

      const member: unknown = Reflect.get(target, property, target);
      if (typeof member !== 'function' || Object.prototype.hasOwnProperty.call(target, property)) {
        return member;
      }
      return (member as (...args: unknown[]) => unknown).bind(target);
    },
  });
}
