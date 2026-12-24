import { describe, expect, it } from 'vitest';
import { isStopControl, SEND_CJK, SEND_WORDS } from '../../src/safety/classify.js';
import { buildPrompt } from '../../src/safety/confirm.js';
import { compileLists, evaluate } from '../../src/safety/policy.js';
import { canRemember, REMEMBERABLE_RULES } from '../../src/safety/remembered.js';
import { button, el, req, safetyCfg, state } from './fixtures.js';

// #768: on the owner's Mac run of 2026-12-18 Stephen clicked Gemini's "Stop response" one second after Enter sent the
// message, with no card. The Stop control of an AI chat now asks first.

const CHAT = (host: string) => `https://${host}/app`;
const stopOn = (host: string, name: string, over = {}) =>
  req({ pageUrl: CHAT(host), element: button(name, { ref: 'c1:e7', frameUrl: CHAT(host), ...over }), intent: 'Click Send to send hello' });

describe('stop-reply', () => {
  it.each([
    ['gemini.google.com', 'Stop response'],
    ['claude.ai', 'Stop response'],
    ['chatgpt.com', 'Stop streaming'],
    ['chat.openai.com', 'Stop generating'],
  ])('a click on %s "%s" asks, whatever the intent says', (host, name) => {
    const d = evaluate(stopOn(host, name), state());
    expect(d.verdict).toBe('confirm');
    expect(d.rules).toEqual(['stop-reply']);
    expect(d.risk).toBe('high');
    expect(d.reason).toContain('c1:e7');
    expect(d.reason).not.toContain(name);
  });

  it.each([
    ['ariaLabel', { name: '', ariaLabel: 'Stop response' }],
    ['text', { name: '', text: 'Stop' }],
  ])('the label can come from %s', (_f, over) => {
    expect(evaluate(stopOn('gemini.google.com', '', over), state()).rules).toEqual(['stop-reply']);
  });

  it.each(['stop', 'arrêter', 'detener', 'parar', 'interrompi', '停止'])('stop word "%s" at the start counts', (w) => {
    expect(isStopControl(button(`${w} x`))).toBe(true);
    expect(isStopControl(button(w))).toBe(true);
  });

  it('"Stop sharing" asks too: it is a stop control on the chat host, and asking is the only cost', () => {
    expect(evaluate(stopOn('gemini.google.com', 'Stop sharing'), state()).rules).toEqual(['stop-reply']);
  });

  it.each([
    // First word: English, French, Spanish, Portuguese, Italian, German, Dutch, Russian, Chinese, Korean.
    'Stop generating', 'Arrêter la réponse', 'Interrompre la réponse', 'Detener la respuesta', 'Interrumpir respuesta',
    'Parar resposta', 'Interromper resposta', 'Interrompi risposta', 'Interrompere la risposta', 'Ferma risposta',
    'Stopp', 'Stoppen', 'Остановить ответ', 'Прервать ответ', 'Стоп', '停止生成', '终止回答', '중지',
    // Last word: German, Dutch, Japanese, Korean.
    'Antwort stoppen', 'Antwort anhalten', 'Generierung unterbrechen', 'Reactie stoppen', 'Antwoord onderbreken',
    '回答を停止', '生成を停止する', '回答を中止', 'ストップ', '응답 중지', '생성 중단', '대답 멈추기', '응답 중지하기',
    // The command form of the same verbs.
    'Arrête la réponse', 'Arrêtez', 'Interrompez la réponse', 'Detén', 'Detén la respuesta', 'Detenga la respuesta',
    'Interrumpe la respuesta', 'Interrumpa la respuesta', 'Interrompa a resposta', 'Остановите ответ', 'Прервите ответ',
    'Прекратите ответ',
    // "Interrupt" and "halt" in Chinese, Japanese and Korean, first and last.
    '中断回答', '中斷回答', '응답 멈춤', '멈춤', '応答を中断', '応答を中断する', '応答を中断します', '応答を中止します', '응답 정지하기',
    // "abbrechen" next to the reply.
    'Generierung abbrechen', 'Antwort abbrechen', 'Antwortgenerierung abbrechen', 'Die Antwort  abbrechen',
    // Upper case, and accents or syllables written as separate characters.
    'DETÉN', 'GENERIERUNG ABBRECHEN', 'Detén'.normalize('NFD'), 'Arrêter la réponse'.normalize('NFD'), '응답 멈춤'.normalize('NFD'),
    'Stop\u0301',
    // Marks and spaces after the last word.
    'Antwort stoppen.', '回答を停止 ',
  ])('"%s" is a stop control', (name) => {
    expect(isStopControl(button(name))).toBe(true);
  });

  it.each([
    'Stopwatch', 'Send, or stop later', 'Nonstop', 'Send message', 'Stoppuhr', 'ストップウォッチ', 'Unstoppen',
    'Send and never stop', 'Fermata',
    // The plain Cancel of a dialog or a form, and other things it cancels.
    'Cancel', 'Abbrechen', 'Upload abbrechen', 'Bearbeitung abbrechen', 'Abbrechen und Antwort senden', 'Cancelar', 'Annuler', '取消',
    'キャンセル', '취소',
    // Words that only hold a stop word, and the preposition "para".
    'Detención', 'Detenido', 'Interrumpido', 'Arrêtée', 'Musterantwort abbrechen', 'Para ti', 'Para você',
    // The word in the middle: a chat about it, not a control.
    '通信の中断について', '발표 멈춤 방법',
  ])('"%s" is not a stop control', (name) => {
    expect(isStopControl(button(name))).toBe(false);
  });

  it('a text field whose text starts with "stop" never counts', () => {
    const box = el({ role: 'textbox', name: 'stop the answer', text: 'stop', tag: 'div', inputType: null, isEditable: true });
    expect(isStopControl(box)).toBe(false);
    expect(evaluate(req({ pageUrl: CHAT('gemini.google.com'), element: { ...box, frameUrl: CHAT('gemini.google.com') } }), state()).rules).not.toContain(
      'stop-reply',
    );
  });

  it('a link never counts: it opens a page and cannot cut a reply', () => {
    const link = button('Stop words in search', { role: 'link', tag: 'a', href: 'https://gemini.google.com/faq' });
    expect(isStopControl(link)).toBe(false);
    expect(isStopControl(button('Stop words in search', { role: 'link', tag: 'a' }))).toBe(false);
  });

  it('a Stop control on a site that is not an AI chat does not ask', () => {
    const d = evaluate(req({ element: button('Stop', { ref: 'z1:e3' }) }), state());
    expect(d).toEqual({ verdict: 'allow', risk: 'medium', rules: [], reason: 'No safety rule applies.' });
  });

  it('a Stop control in a frame of another host does not count, the button is judged by its own frame', () => {
    const r = req({ pageUrl: CHAT('gemini.google.com'), element: button('Stop', { frameUrl: 'https://example.com/canvas' }) });
    expect(evaluate(r, state()).rules).not.toContain('stop-reply');
  });

  it('Enter on a focused Stop control asks', () => {
    const r = { ...stopOn('gemini.google.com', 'Stop response'), kind: 'press' as const, tool: 'press_key', key: 'Enter', focus: 'element' as const };
    const d = evaluate(r, state());
    expect(d.rules).toContain('stop-reply');
    expect(d.reason).toMatch(/^Pressing Enter on/);
  });

  it('no send word reads as a stop control, in any language', () => {
    for (const w of [...SEND_WORDS, ...SEND_CJK]) expect(isStopControl(button(w)), w).toBe(false);
  });

  it('the Send click still fires only high-risk-click', () => {
    expect(evaluate(stopOn('gemini.google.com', 'Send message'), state()).rules).toEqual(['high-risk-click']);
  });

  it('is never remembered: no Always allow, no saved row covers it', () => {
    expect(REMEMBERABLE_RULES.has('stop-reply')).toBe(false);
    const r = stopOn('gemini.google.com', 'Stop response');
    expect(canRemember(r, 'stop-reply', compileLists(safetyCfg()), [])).toBe(false);
  });

  it('the card says in plain words that Stephen wants to press Stop and that it cuts the answer off', () => {
    const r = stopOn('gemini.google.com', 'Stop response');
    const p = buildPrompt(r, evaluate(r, state()));
    expect(p.title).toBe("gemini.google.com: Stephen wants to press the Stop button, which cuts the AI's answer off");
    expect(p.body).toContain("Why you are asked: Pressing button c1:e7 stops the AI's answer and cuts it off.");
  });
});

// #774: the words of a command are older than the reply to a message sent in it, so they cannot ask to stop that reply.
describe('stop-own-send', () => {
  const own = (over = {}) => ({ ...stopOn('gemini.google.com', 'Stop response'), sentThisCommand: true as const, ...over });

  it('a Stop click after a send in the same command is denied, in place of the question', () => {
    const d = evaluate(own(), state());
    expect(d.verdict).toBe('deny');
    expect(d.rules).toEqual(['stop-own-send']);
    expect(d.reason).not.toContain('Stop response');
  });

  it.each(['Enter', 'Space', ' '])('"%s" on the focused Stop control is denied too', (key) => {
    const d = evaluate(own({ kind: 'press', tool: 'press_key', key, focus: 'element' }), state());
    expect(d.verdict).toBe('deny');
    expect(d.rules).toContain('stop-own-send');
  });

  it('changes nothing for any other control, or on a site that is not an AI chat', () => {
    for (const r of [
      stopOn('gemini.google.com', 'Send message'),
      stopOn('gemini.google.com', 'Copy'),
      req({ element: button('Stop') }),
    ]) {
      expect(evaluate({ ...r, sentThisCommand: true }, state())).toEqual(evaluate(r, state()));
    }
  });
});
