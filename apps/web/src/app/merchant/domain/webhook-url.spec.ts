import { webhookUrlBlocker } from './webhook-url';

describe('URL de destino do webhook', () => {
  it('aceita https, e http só na própria máquina', () => {
    expect(webhookUrlBlocker('https://loja.example.com/webhook')).toBeNull();
    expect(webhookUrlBlocker('http://localhost:8080/webhook')).toBeNull();
    expect(webhookUrlBlocker('http://127.0.0.1:8080/webhook')).toBeNull();
  });

  it('recusa http para fora, inclusive quando o endereço só parece local', () => {
    expect(webhookUrlBlocker('http://loja.example.com/webhook')).toContain('https');
    expect(webhookUrlBlocker('http://localhost.example.com/webhook')).toContain('https');
    expect(webhookUrlBlocker('ftp://localhost/webhook')).toContain('https');
  });

  it('diz o que falta quando não há endereço, ou só um pedaço dele', () => {
    expect(webhookUrlBlocker('')).toContain('Cole a URL');
    expect(webhookUrlBlocker('localhost')).toContain('não está completa');
  });
});
