import type { OpenAiMessage } from './openai.client';

// Uzun talimatta kaybolan durumlar son danışan mesajının yanına kısa not olarak
// eklenir; geçmişten koddan okunur, modele bırakılmaz.
const PRICE_QUESTION = /ücret|fiyat|kaç para|kaç tl|kaç lira/;
const PRICE_ANSWER = /\d\s*(tl\b|₺)/;
const INTRO = /alanlarında|danışmanlık (merkez|platform)/;
const MEET = /google meet/;
const EXPERT = /(konunuza|ihtiyacınıza|ihtiyaca) göre belirlen/;
const AGE =
  /\d{1,2}\s*(buçuk\s*)?(yaş|yas)|ya[şs][ıi]m\s*\d{1,2}|^\s*\d{2}\s*$/;

export function buildTurnNotes(history: OpenAiMessage[]): string {
  const lower = (role: 'user' | 'assistant'): string[] =>
    history
      .filter((m) => m.role === role && typeof m.content === 'string')
      .map((m) => (m.content as string).toLocaleLowerCase('tr-TR'));
  const client = lower('user');
  const ours = lower('assistant');
  // İlk turda not yok: tanıtım ve ilk fiyat kuralı talimatta.
  if (ours.length === 0) {
    return '';
  }
  const said = (pattern: RegExp) => ours.some((text) => pattern.test(text));
  const notes: string[] = [];
  const ageKnown = client.some((text) => AGE.test(text));
  const priceAsks = client.filter((text) => PRICE_QUESTION.test(text)).length;
  if (priceAsks > 0 && !said(PRICE_ANSWER)) {
    notes.push(
      'Danışan ücret sordu, henüz TL ile cevaplanmadı. Hizmet türü belliyse (kendisi ya da yetişkin, çocuk, çift, aile) cevabın tek seans ücretiyle başlasın; yaşı bilmesen de yaz. EMDR ücretini yalnız danışan EMDR derse yaz. ' +
        (priceAsks > 1
          ? 'Ücret ikinci kez soruluyor: hizmet türü belli değilse de tablodaki bireysel ve çift/aile/EMDR tek seans ücretlerini birlikte yaz, sonra kimin için olduğunu sor.'
          : 'Belli değilse ücret yazma.') +
        (ageKnown ? '' : ' Yaş henüz bilinmiyor: ücretten sonra yaşı sor.'),
    );
  }
  const repeated = [
    said(INTRO) && 'tanıtım ve hizmet alanları',
    said(MEET) && 'Google Meet ve seans süresi',
    said(EXPERT) && 'uzmanın konuya göre belirlendiği',
  ].filter(Boolean);
  if (repeated.length > 0) {
    notes.push(
      `Daha önce yazıldı, danışan şimdi yeniden sormadıysa TEKRAR YAZMA: ${repeated.join('; ')}.`,
    );
  }
  if (ageKnown) {
    notes.push('Yaş bu sohbette verildi; tekrar sorma.');
  }
  if (notes.length === 0) {
    return '';
  }
  return `\n[SİSTEM NOTU — danışana yazma]\n- ${notes.join('\n- ')}`;
}
