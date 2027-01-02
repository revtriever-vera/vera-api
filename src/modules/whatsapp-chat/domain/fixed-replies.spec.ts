import { describe, expect, it } from 'vitest';
import { audioTextsFor, chatTextsFor, invitingTextsFor, noConsentText, pausedText, tooLongText } from './fixed-replies';

describe('textos fixos', () => {
    it('trazem as frases do card em pt-BR', () => {
        const texts = chatTextsFor('pt-BR');
        expect(texts.unlinked).toBe('Este número não está vinculado a uma conta da Vera. Vincule em Configurações › WhatsApp.');
        expect(texts.unsupported).toBe('Por enquanto a Vera lê só texto.');
        expect(texts.premiumEnded).toBe('O Premium desta conta terminou. A Vera parou de responder por aqui.');
        expect(texts.limited).toBe('Muitas perguntas seguidas. Tente de novo em alguns minutos.');
        expect(texts.expiredConfirmation).toBe('Essa confirmação venceu. Peça de novo.');
        expect(texts.unavailable).toBe('A Vera não conseguiu responder agora. Tente de novo em alguns minutos.');
        expect(pausedText('pt-BR', 'dezembro')).toBe('Cota do mês esgotada. A Vera volta a responder em 1º de dezembro.');
    });

    it('só a tela nova orienta sobre perguntas e áudios', () => {
        expect(noConsentText('pt-BR', false)).toBe(
            'Para responder perguntas, a Vera precisa da sua permissão para enviar totais agregados a um modelo de linguagem, ' +
                'por um serviço da Vercel. Ligue em Configurações › Dados e privacidade.'
        );
        expect(noConsentText('en', false)).toBe(
            'To answer questions, Vera needs your permission to send aggregated totals to a language model, ' +
                'through a Vercel service. Turn it on in Settings › Data and privacy.'
        );
        expect(noConsentText('pt-BR', true)).toContain('perguntas e áudios');
        expect(noConsentText('en', true)).toContain('questions and audio');
    });

    it('têm a mesma chave em en, com texto próprio', () => {
        const pt = chatTextsFor('pt-BR');
        const en = chatTextsFor('en');
        expect(Object.keys(en)).toEqual(Object.keys(pt));
        for (const key of Object.keys(en) as (keyof typeof en)[]) {
            expect(en[key]).not.toBe(pt[key]);
        }
        expect(pausedText('en', 'December')).toBe('Monthly quota used up. Vera will answer again on December 1.');
    });

    it('com o áudio ligado, ajuda e mídia sem leitura convidam a mandar áudio; desligado, ficam como hoje', () => {
        expect(invitingTextsFor('pt-BR', false)).toEqual({
            unsupported: 'Por enquanto a Vera lê só texto.',
            help: 'Pergunte sobre a carteira ou os gastos, peça para marcar uma reunião ou criar um lembrete.'
        });
        expect(invitingTextsFor('pt-BR', true)).toEqual({
            unsupported: 'Por enquanto a Vera lê texto e áudio.',
            help:
                'Pergunte sobre a carteira ou os gastos, peça para marcar uma reunião ou criar um lembrete. ' +
                'Pode mandar por áudio também, como "gastei 80 no mercado".'
        });
        expect(invitingTextsFor('en', false).unsupported).toBe('For now Vera reads text only.');
        expect(invitingTextsFor('en', true).unsupported).toBe('For now Vera reads text and voice notes.');
    });

    it('as respostas do áudio trazem as frases do card', () => {
        expect(audioTextsFor('pt-BR')).toMatchObject({
            unclear: 'Não entendi o áudio. Pode repetir ou escrever?',
            untranscribable: 'Esta instalação não transcreve áudio. Mande por texto.'
        });
        expect(tooLongText('pt-BR', 120)).toBe('Mande áudios de até 2 minutos.');
        expect(tooLongText('pt-BR', 60)).toBe('Mande áudios de até 1 minuto.');
        expect(tooLongText('en', 120)).toBe('Send voice notes of up to 2 minutes.');
        expect(tooLongText('en', 30)).toBe('Send voice notes of up to 1 minute.');
        expect(Object.keys(audioTextsFor('en'))).toEqual(Object.keys(audioTextsFor('pt-BR')));
    });
});
