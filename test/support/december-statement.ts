interface StatementEntry {
    readonly date: string;
    readonly description: string;
    readonly category: string;
    readonly amountMinor: number;
}

export const DECEMBER_STATEMENT: readonly StatementEntry[] = [
    { date: '2026-12-05', description: 'Salário', category: 'renda', amountMinor: 780_000 },
    { date: '2026-12-05', description: 'Aluguel', category: 'moradia', amountMinor: -185_000 },
    { date: '2026-12-10', description: 'Condomínio', category: 'moradia', amountMinor: -42_000 },
    { date: '2026-12-12', description: 'Energia elétrica', category: 'moradia', amountMinor: -13_000 },
    { date: '2026-12-02', description: 'Mercado Horizonte', category: 'mercado', amountMinor: -21_240 },
    { date: '2026-12-05', description: 'Sacolão do Bairro', category: 'mercado', amountMinor: -16_890 },
    { date: '2026-12-09', description: 'Mercado Horizonte', category: 'mercado', amountMinor: -14_325 },
    { date: '2026-12-12', description: 'Empório Grão', category: 'mercado', amountMinor: -18_760 },
    { date: '2026-12-15', description: 'Padaria Alvorada', category: 'mercado', amountMinor: -9_635 },
    { date: '2026-12-19', description: 'Mercado Horizonte', category: 'mercado', amountMinor: -15_480 },
    { date: '2026-12-22', description: 'Mercado Horizonte', category: 'mercado', amountMinor: -20_115 },
    { date: '2026-12-26', description: 'Sacolão do Bairro', category: 'mercado', amountMinor: -11_845 },
    { date: '2026-12-29', description: 'Padaria Alvorada', category: 'mercado', amountMinor: -9_710 },
    { date: '2026-12-01', description: 'Pede Já · Sushi Kento', category: 'delivery', amountMinor: -5_290 },
    { date: '2026-12-03', description: 'Pede Já · Burger 41', category: 'delivery', amountMinor: -3_850 },
    { date: '2026-12-04', description: 'Pede Já · Cantina Nona', category: 'delivery', amountMinor: -6_120 },
    { date: '2026-12-06', description: 'Pede Já · Temaki House', category: 'delivery', amountMinor: -4_490 },
    { date: '2026-12-08', description: 'Pede Já · Pizza Forno', category: 'delivery', amountMinor: -5_730 },
    { date: '2026-12-09', description: 'Pede Já · Poke Mar', category: 'delivery', amountMinor: -4_980 },
    { date: '2026-12-11', description: 'Pede Já · Açaí da Praça', category: 'delivery', amountMinor: -3_640 },
    { date: '2026-12-13', description: 'Pede Já · Churras Sul', category: 'delivery', amountMinor: -6_870 },
    { date: '2026-12-14', description: 'Pede Já · Esfiha Real', category: 'delivery', amountMinor: -4_210 },
    { date: '2026-12-16', description: 'Pede Já · Sushi Kento', category: 'delivery', amountMinor: -5_560 },
    { date: '2026-12-18', description: 'Pede Já · Burger 41', category: 'delivery', amountMinor: -4_790 },
    { date: '2026-12-19', description: 'Pede Já · Cantina Nona', category: 'delivery', amountMinor: -3_980 },
    { date: '2026-12-21', description: 'Pede Já · Temaki House', category: 'delivery', amountMinor: -6_340 },
    { date: '2026-12-23', description: 'Pede Já · Pizza Forno', category: 'delivery', amountMinor: -5_120 },
    { date: '2026-12-24', description: 'Pede Já · Poke Mar', category: 'delivery', amountMinor: -4_570 },
    { date: '2026-12-26', description: 'Pede Já · Açaí da Praça', category: 'delivery', amountMinor: -5_890 },
    { date: '2026-12-28', description: 'Pede Já · Churras Sul', category: 'delivery', amountMinor: -3_360 },
    { date: '2026-12-30', description: 'Pede Já · Esfiha Real', category: 'delivery', amountMinor: -4_210 },
    { date: '2026-12-03', description: 'Posto Avenida', category: 'transporte', amountMinor: -18_000 },
    { date: '2026-12-17', description: 'Posto Avenida', category: 'transporte', amountMinor: -16_500 },
    { date: '2026-12-02', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -2_490 },
    { date: '2026-12-04', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -1_870 },
    { date: '2026-12-07', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -3_140 },
    { date: '2026-12-09', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -2_230 },
    { date: '2026-12-11', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -2_780 },
    { date: '2026-12-14', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -1_960 },
    { date: '2026-12-18', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -3_520 },
    { date: '2026-12-20', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -2_150 },
    { date: '2026-12-23', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -1_690 },
    { date: '2026-12-27', description: 'Vai Carro · corrida', category: 'transporte', amountMinor: -2_840 },
    { date: '2026-12-06', description: 'Recarga do bilhete de metrô', category: 'transporte', amountMinor: -2_000 },
    { date: '2026-12-21', description: 'Estacionamento Centro', category: 'transporte', amountMinor: -830 },
    { date: '2026-12-08', description: 'Lingo · idiomas', category: 'assinaturas', amountMinor: -5_490 },
    { date: '2026-12-10', description: 'Tela+ · vídeo', category: 'assinaturas', amountMinor: -5_590 },
    { date: '2026-12-10', description: 'Ouça · música', category: 'assinaturas', amountMinor: -2_190 },
    { date: '2026-12-15', description: 'Fale Móvel · celular', category: 'assinaturas', amountMinor: -8_130 },
    { date: '2026-12-12', description: 'Cine Bistrô Centro', category: 'lazer', amountMinor: -8_600 },
    { date: '2026-12-05', description: 'Bar do Mercado', category: 'lazer', amountMinor: -12_450 },
    { date: '2026-12-19', description: 'Ingresso de show', category: 'lazer', amountMinor: -16_000 },
    { date: '2026-12-07', description: 'Livraria Página', category: 'lazer', amountMinor: -5_990 },
    { date: '2026-12-20', description: 'Bar do Mercado', category: 'lazer', amountMinor: -4_860 },
    { date: '2026-12-13', description: 'Parque das Águas', category: 'lazer', amountMinor: -2_500 },
    { date: '2026-12-27', description: 'Loja de jogos', category: 'lazer', amountMinor: -1_900 },
    { date: '2026-12-22', description: 'Café Torra', category: 'lazer', amountMinor: -1_700 },
    { date: '2026-12-04', description: 'Drogaria Central', category: 'saude', amountMinor: -6_430 },
    { date: '2026-12-16', description: 'Drogaria Central', category: 'saude', amountMinor: -3_870 },
    { date: '2026-12-09', description: 'Consulta médica', category: 'saude', amountMinor: -22_000 },
    { date: '2026-12-11', description: 'Laboratório Vida', category: 'saude', amountMinor: -6_200 },
    { date: '2026-12-28', description: 'Drogaria Central', category: 'saude', amountMinor: -2_500 },
    { date: '2026-12-06', description: 'Loja Presente Certo', category: 'outros', amountMinor: -14_990 },
    { date: '2026-12-13', description: 'Loja Veste', category: 'outros', amountMinor: -18_900 },
    { date: '2026-12-08', description: 'Pet Amigo', category: 'outros', amountMinor: -9_240 },
    { date: '2026-12-02', description: 'Papelaria Ponto', category: 'outros', amountMinor: -3_460 },
    { date: '2026-12-14', description: 'Pix enviado', category: 'outros', amountMinor: -8_000 },
    { date: '2026-12-23', description: 'Pix enviado', category: 'outros', amountMinor: -5_000 },
    { date: '2026-12-17', description: 'Salão Espelho', category: 'outros', amountMinor: -7_500 },
    { date: '2026-12-25', description: 'Lavanderia Azul', category: 'outros', amountMinor: -4_200 },
    { date: '2026-12-01', description: 'Tarifa bancária', category: 'outros', amountMinor: -1_250 },
    { date: '2026-12-24', description: 'Doação', category: 'outros', amountMinor: -3_000 },
    { date: '2026-12-29', description: 'Chaveiro 24h', category: 'outros', amountMinor: -2_560 },
    { date: '2026-12-30', description: 'Banca de jornal', category: 'outros', amountMinor: -1_500 }
];

export function decemberStatementCsv(): string {
    const rows = DECEMBER_STATEMENT.map(({ date, description, amountMinor }, index) => {
        const day = date.split('-').reverse().join('/');
        const value = (amountMinor / 100).toFixed(2);
        return [day, value, index, description].join(',');
    });
    return ['Data,Valor,Identificador,Descricao', ...rows].join('\n');
}
