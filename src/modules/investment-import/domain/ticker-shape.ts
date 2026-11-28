const B3_TICKER_SHAPE: RegExp = /^[A-Z]{4}\d{1,2}F?$/;

export function looksLikeB3Ticker(ticker: string): boolean {
    return B3_TICKER_SHAPE.test(ticker);
}
