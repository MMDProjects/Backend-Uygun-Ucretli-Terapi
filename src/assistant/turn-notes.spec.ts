import { buildTurnNotes } from './turn-notes';

const user = (content: string) => ({ role: 'user' as const, content });
const bot = (content: string) => ({ role: 'assistant' as const, content });
const INTRO_TEXT =
  'Yeçamer online bir psikolojik danışmanlık merkezidir. Hangi konuda?';

describe('buildTurnNotes', () => {
  it('ilk turda not eklemez', () => {
    expect(buildTurnNotes([user('Seans ücreti ne kadar?')])).toBe('');
  });

  it('cevaplanmamış fiyat sorusunu ve yapılmış tanıtımı bildirir', () => {
    const notes = buildTurnNotes([
      user('Seans Ücretleriniz Nelerdir ?'),
      bot(INTRO_TEXT),
      user('Kendim için'),
    ]);

    expect(notes).toContain('henüz TL ile cevaplanmadı');
    expect(notes).toContain('tanıtım ve hizmet alanları');
    expect(notes).not.toContain('Yaş bu sohbette');
  });

  it('fiyat yazıldıysa fiyat notu eklemez; verilen yaşı bildirir', () => {
    const notes = buildTurnNotes([
      user('Ücret nedir'),
      bot('Tek seans ücretimiz 1.800 TL’dir. Görüşmeler Google Meet’ten.'),
      user('8 yaşında oğlum için'),
    ]);

    expect(notes).not.toContain('henüz TL');
    expect(notes).toContain('Google Meet');
    expect(notes).toContain('Yaş bu sohbette verildi');
  });

  it('yaş bilinmiyorsa ücretten sonra sorulmasını ister', () => {
    const notes = buildTurnNotes([
      user('Ücret nedir'),
      bot('Yeçamer online bir psikolojik danışmanlık platformudur.'),
      user('Kendim için'),
    ]);

    expect(notes).toContain('ücretten sonra yaşı sor');
    expect(notes).toContain('tanıtım ve hizmet alanları');
  });

  it('ücret ikinci kez sorulursa hizmet türü belli olmadan da yazdırır', () => {
    const notes = buildTurnNotes([
      user('Seans ücreti ne kadar?'),
      bot('Hangi konuda ve kimin için destek arıyorsunuz?'),
      user('Seans ücreti ne kadar?'),
    ]);

    expect(notes).toContain('ikinci kez soruluyor');
    expect(notes).not.toContain('ücret yazma');
  });

  it('yalnız sayıdan oluşan cevabı yaş sayar', () => {
    expect(buildTurnNotes([bot('Kaç yaşındasınız?'), user('39')])).toContain(
      'Yaş bu sohbette verildi',
    );
  });
});
