import type { EnvironmentSettings } from './environment';

export const prod: EnvironmentSettings = {
    name: 'prod',
    region: 'us-east-1',
    hostSuffix: '',
    githubRepository: 'revtriever-vera/vera-api',
    githubSubjects: ['repo:revtriever-vera@340816926/vera-api@1413885728:environment:production'],
    imageRetentionCount: 50,
    architecture: 'x86_64',
    spotCompute: false,
    offHoursShutdown: false,
    mercadoBitcoinQuotes: true,
    proactiveNotices: true,
    mailpit: null,
    otlpEndpointParameter: '/vera/observability/otlp-endpoint',
    otlpHeadersParameter: null
};
