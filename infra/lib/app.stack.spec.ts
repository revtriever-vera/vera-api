import { describe, expect, it, vi } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { synthesize } from '../bin/vera';
import { EnvironmentName } from '../config/environment';
import { FAKE_DOMAIN, FAKE_LLM_PRICE_TABLE, fakeConfig } from '../test/fixtures';

vi.setConfig({ testTimeout: 30_000 });

interface ContainerResource {
    readonly Name: string;
    readonly Environment?: readonly { readonly Name: string; readonly Value: unknown }[];
    readonly Secrets?: readonly { readonly Name: string; readonly ValueFrom: unknown }[];
    readonly PortMappings?: readonly { readonly ContainerPort: number }[];
    readonly Command?: readonly string[];
    readonly Essential?: boolean;
    readonly DependsOn?: readonly { readonly ContainerName: string; readonly Condition: string }[];
}

interface ScheduleResource {
    readonly Properties: { readonly Target: { readonly Input: unknown } };
}

interface TaskDefinitionResource {
    readonly Properties: { readonly Family: string; readonly ContainerDefinitions: readonly ContainerResource[] };
}

function appTemplate(environment: EnvironmentName, overrides = {}): Template {
    const app: App = synthesize([fakeConfig(environment, overrides)]);
    return Template.fromStack(app.node.findChild(`vera-app-${environment}`) as Stack);
}

function taskContainers(template: Template, family: string): readonly ContainerResource[] {
    const definitions: TaskDefinitionResource[] = Object.values(
        template.findResources('AWS::ECS::TaskDefinition') as Record<string, TaskDefinitionResource>
    );
    const found: TaskDefinitionResource | undefined = definitions.find(
        (definition: TaskDefinitionResource): boolean => definition.Properties.Family === family
    );
    return found?.Properties.ContainerDefinitions ?? [];
}

function container(containers: readonly ContainerResource[], name: string): ContainerResource {
    const found: ContainerResource | undefined = containers.find((entry: ContainerResource): boolean => entry.Name === name);
    if (found === undefined) {
        throw new Error(`container ${name} ausente`);
    }
    return found;
}

describe('a task do serviço', () => {
    it('em prod roda api e cloudflared, sem mailpit', () => {
        const names: string[] = taskContainers(appTemplate('prod'), 'vera-api-prod').map((entry: ContainerResource): string => entry.Name);

        expect(names.sort()).toEqual(['api', 'cloudflared']);
    });

    it('em dev acrescenta o mailpit como container não essencial', () => {
        const containers: readonly ContainerResource[] = taskContainers(appTemplate('dev'), 'vera-api-dev');

        expect(containers.map((entry: ContainerResource): string => entry.Name).sort()).toEqual(['api', 'cloudflared', 'mailpit']);
        expect(container(containers, 'mailpit').Essential).toBe(false);
    });

    it('sem mailpit configurado, dev também não o cria', () => {
        const containers: readonly ContainerResource[] = taskContainers(appTemplate('dev', { mailpit: null }), 'vera-api-dev');

        expect(containers.map((entry: ContainerResource): string => entry.Name).sort()).toEqual(['api', 'cloudflared']);
    });

    it('só sobe o túnel depois que a api estiver saudável', () => {
        const tunnel: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'cloudflared');

        expect(tunnel.DependsOn).toEqual([{ ContainerName: 'api', Condition: 'HEALTHY' }]);
    });

    it('entrega DATABASE_URL e CRYPTO_KEY_HEX por segredo do SSM e nunca em texto puro', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const secretNames: string[] = (api.Secrets ?? []).map((secret): string => secret.Name);
        const plainNames: string[] = (api.Environment ?? []).map((entry): string => entry.Name);

        expect(secretNames).toEqual(expect.arrayContaining(['DATABASE_URL', 'CRYPTO_KEY_HEX']));
        expect(secretNames).not.toContain('OTEL_EXPORTER_OTLP_HEADERS');
        for (const name of secretNames) {
            expect(plainNames).not.toContain(name);
        }
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/database-url');
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/crypto-key-hex');
    });

    it('em dev entrega OTEL_EXPORTER_OTLP_HEADERS por segredo do SSM', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('dev'), 'vera-api-dev'), 'api');

        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toContain('OTEL_EXPORTER_OTLP_HEADERS');
    });

    it('liga o modelo ao vivo com a tabela de preço e entrega a chave do gateway pelo SSM', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const plainNames: string[] = (api.Environment ?? []).map((entry): string => entry.Name);

        expect(api.Environment).toContainEqual({ Name: 'LLM_DRIVER', Value: 'live' });
        expect(api.Environment).toContainEqual({ Name: 'LLM_MODEL', Value: 'meta/muse-spark-1.3-contributor' });
        expect(api.Environment).toContainEqual({ Name: 'LLM_PRICE_TABLE', Value: FAKE_LLM_PRICE_TABLE });
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toContain('AI_GATEWAY_API_KEY');
        expect(plainNames).not.toContain('AI_GATEWAY_API_KEY');
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/ai-gateway-api-key');
    });

    it('liga a cotação de cripto do Mercado Bitcoin só em prod', () => {
        const prodApi: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const devApi: ContainerResource = container(taskContainers(appTemplate('dev'), 'vera-api-dev'), 'api');

        expect(prodApi.Environment).toContainEqual({ Name: 'MERCADOBITCOIN_QUOTES', Value: 'on' });
        expect(devApi.Environment).toContainEqual({ Name: 'MERCADOBITCOIN_QUOTES', Value: 'unset' });
    });

    it('liga a entrega dos avisos e o WhatsApp dos avisos só em prod', () => {
        const prodApi: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const devApi: ContainerResource = container(taskContainers(appTemplate('dev'), 'vera-api-dev'), 'api');

        expect(prodApi.Environment).toContainEqual({ Name: 'NOTICES_DELIVERY_ENABLED', Value: 'true' });
        expect(prodApi.Environment).toContainEqual({ Name: 'NOTICES_WHATSAPP_ENABLED', Value: 'true' });
        expect(devApi.Environment).toContainEqual({ Name: 'NOTICES_DELIVERY_ENABLED', Value: 'false' });
        expect(devApi.Environment).toContainEqual({ Name: 'NOTICES_WHATSAPP_ENABLED', Value: 'false' });
    });

    it('entrega a URL pública da API, para o link de descadastro e o webhook não apontarem para localhost', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const url: string = String(api.Environment?.find((entry) => entry.Name === 'PUBLIC_API_URL')?.Value);

        expect(url).toMatch(/^https:\/\//);
        expect(url).not.toContain('localhost');
    });

    it('liga o cartão da evolução no onboarding', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');

        expect(api.Environment).toContainEqual({ Name: 'ONBOARDING_EVOLUTION_CARD_ENABLED', Value: 'true' });
    });

    it('entrega JWT_SECRET pelo SSM e marca o cookie de sessão como seguro', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const plainNames: string[] = (api.Environment ?? []).map((entry): string => entry.Name);

        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toContain('JWT_SECRET');
        expect(plainNames).not.toContain('JWT_SECRET');
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/jwt-secret');
        expect(api.Environment).toContainEqual({ Name: 'COOKIE_SECURE', Value: 'true' });
    });

    it('omite o cabeçalho OTLP quando o ambiente não o configura', () => {
        const api: ContainerResource = container(
            taskContainers(appTemplate('prod', { otlpHeadersParameter: null }), 'vera-api-prod'),
            'api'
        );

        expect((api.Secrets ?? []).map((secret): string => secret.Name)).not.toContain('OTEL_EXPORTER_OTLP_HEADERS');
    });

    it('sem driver configurado não entra BILLING_ENGINE_DRIVER nem chave da Revtriever: a cobrança fica desligada', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');

        expect((api.Environment ?? []).map((entry): string => entry.Name)).not.toContain('BILLING_ENGINE_DRIVER');
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).not.toContain('REVTRIEVER_API_KEY');
    });

    it('sem driver da agenda não entra GOOGLE_CALENDAR_DRIVER nem o segredo do Google: a agenda fica desligada e a task sobe', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');

        expect((api.Environment ?? []).map((entry): string => entry.Name)).not.toContain('GOOGLE_CALENDAR_DRIVER');
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).not.toContain('GOOGLE_CLIENT_SECRET');
    });

    it('com o driver google, entrega o segredo do Google pelo SSM, nunca em texto', () => {
        const api: ContainerResource = container(
            taskContainers(appTemplate('prod', { calendar: { driver: 'google' } }), 'vera-api-prod'),
            'api'
        );

        expect(api.Environment).toContainEqual({ Name: 'GOOGLE_CALENDAR_DRIVER', Value: 'google' });
        expect((api.Environment ?? []).map((entry): string => entry.Name)).not.toContain('GOOGLE_CLIENT_SECRET');
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toContain('GOOGLE_CLIENT_SECRET');
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/google-client-secret');
    });

    it('sem driver do WhatsApp não entra WHATSAPP_DRIVER nem os parâmetros da Meta: o WhatsApp fica desligado e a task sobe', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');
        const secrets: string[] = (api.Secrets ?? []).map((secret): string => secret.Name);

        expect((api.Environment ?? []).map((entry): string => entry.Name)).not.toContain('WHATSAPP_DRIVER');
        expect(secrets.filter((name: string): boolean => name.startsWith('WHATSAPP_'))).toEqual([]);
    });

    it('com o driver cloud, entrega o token, os ids e as chaves da Meta pelo SSM, nunca em texto', () => {
        const api: ContainerResource = container(
            taskContainers(appTemplate('prod', { whatsapp: { driver: 'cloud' } }), 'vera-api-prod'),
            'api'
        );
        const environment: string[] = (api.Environment ?? []).map((entry): string => entry.Name);
        const secrets: string[] = (api.Secrets ?? []).map((secret): string => secret.Name);

        expect(api.Environment).toContainEqual({ Name: 'WHATSAPP_DRIVER', Value: 'cloud' });
        expect(environment.filter((name: string): boolean => name.startsWith('WHATSAPP_'))).toEqual(['WHATSAPP_DRIVER']);
        expect(secrets).toEqual(
            expect.arrayContaining([
                'WHATSAPP_ACCESS_TOKEN',
                'WHATSAPP_APP_SECRET',
                'WHATSAPP_VERIFY_TOKEN',
                'WHATSAPP_PHONE_NUMBER_ID',
                'WHATSAPP_WABA_ID',
                'WHATSAPP_DISPLAY_NUMBER',
                'WHATSAPP_PHONE_HMAC_KEY'
            ])
        );
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/whatsapp-access-token');
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/meta-app-secret');
    });

    it('com o driver revtriever, entrega a chave pelo SSM e o plano pelo ambiente', () => {
        const billing = { driver: 'revtriever', apiUrl: 'https://api.example.test', planId: 'plan-x', gatewayConnectionId: null } as const;
        const api: ContainerResource = container(taskContainers(appTemplate('prod', { billing }), 'vera-api-prod'), 'api');
        const plainNames: string[] = (api.Environment ?? []).map((entry): string => entry.Name);

        expect(api.Environment).toContainEqual({ Name: 'BILLING_ENGINE_DRIVER', Value: 'revtriever' });
        expect(api.Environment).toContainEqual({ Name: 'REVTRIEVER_PLAN_ID', Value: 'plan-x' });
        expect(plainNames).not.toContain('REVTRIEVER_API_KEY');
        expect(plainNames).not.toContain('REVTRIEVER_GATEWAY_CONNECTION_ID');
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toContain('REVTRIEVER_API_KEY');
        expect((api.Secrets ?? []).map((secret): string => secret.Name)).toEqual(
            expect.arrayContaining(['REVTRIEVER_WEBHOOK_TOKEN', 'REVTRIEVER_WEBHOOK_SECRETS'])
        );
        expect(JSON.stringify(api.Secrets)).toContain('parameter/vera/revtriever-api-key');
    });

    it('lê o token do túnel do SSM', () => {
        const tunnel: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'cloudflared');

        expect(JSON.stringify(tunnel.Secrets)).toContain('parameter/vera/tunnel-token');
    });

    it('libera CORS só para o host do front', () => {
        const api: ContainerResource = container(taskContainers(appTemplate('prod'), 'vera-api-prod'), 'api');

        expect(api.Environment).toContainEqual({ Name: 'CORS_ORIGINS', Value: `https://app.${FAKE_DOMAIN}` });
    });

    it('inclui o host do admin no CORS quando definido', () => {
        const api: ContainerResource = container(
            taskContainers(appTemplate('prod', { adminHost: `admin-vera.${FAKE_DOMAIN}` }), 'vera-api-prod'),
            'api'
        );

        expect(api.Environment).toContainEqual({
            Name: 'CORS_ORIGINS',
            Value: `https://app.${FAKE_DOMAIN},https://admin-vera.${FAKE_DOMAIN}`
        });
    });

    it('declara a porta da api só no container, sem ingresso de security group nesta pilha', () => {
        const template: Template = appTemplate('prod');
        const api: ContainerResource = container(taskContainers(template, 'vera-api-prod'), 'api');

        expect(api.PortMappings).toEqual([{ ContainerPort: 3333, Protocol: 'tcp' }]);
        template.resourceCountIs('AWS::EC2::SecurityGroup', 0);
        template.resourceCountIs('AWS::EC2::SecurityGroupIngress', 0);
    });

    it('cria o serviço sem balanceador, com uma task, rollback e sem alta disponibilidade', () => {
        const template: Template = appTemplate('prod');

        template.resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0);
        template.hasResourceProperties('AWS::ECS::Service', {
            DesiredCount: 1,
            DeploymentConfiguration: Match.objectLike({
                MinimumHealthyPercent: 0,
                DeploymentCircuitBreaker: { Enable: true, Rollback: true }
            }),
            NetworkConfiguration: { AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'ENABLED' }) }
        });
    });

    it('usa Fargate Spot em dev e Fargate comum em prod', () => {
        appTemplate('dev').hasResourceProperties('AWS::ECS::Service', {
            CapacityProviderStrategy: [{ CapacityProvider: 'FARGATE_SPOT', Weight: 1 }]
        });
        appTemplate('prod').hasResourceProperties('AWS::ECS::Service', { LaunchType: 'FARGATE' });
    });
});

describe('a task de migração', () => {
    it('usa a família vera-migrate-<env> e roda migrate:latest', () => {
        const containers: readonly ContainerResource[] = taskContainers(appTemplate('prod'), 'vera-migrate-prod');

        expect(containers.map((entry: ContainerResource): string => entry.Name)).toEqual(['migrate']);
        expect(container(containers, 'migrate').Command).toEqual(['npm', 'run', 'migrate:latest']);
    });
});

describe('o off-hours', () => {
    it('existe em dev, com parada às 21h e retorno às 8h de Brasília', () => {
        const template: Template = appTemplate('dev');

        template.resourceCountIs('AWS::Scheduler::Schedule', 2);
        template.hasResourceProperties('AWS::Scheduler::Schedule', {
            ScheduleExpression: 'cron(0 21 * * ? *)',
            ScheduleExpressionTimezone: 'America/Sao_Paulo'
        });
        template.hasResourceProperties('AWS::Scheduler::Schedule', { ScheduleExpression: 'cron(0 8 * * ? *)' });
    });

    it('para o serviço com DesiredCount 0 e o religa com 1', () => {
        const schedules: Record<string, ScheduleResource> = appTemplate('dev').findResources('AWS::Scheduler::Schedule') as Record<
            string,
            ScheduleResource
        >;
        const counts: string[] = Object.values(schedules).map(
            (schedule: ScheduleResource): string =>
                /DesiredCount\\?":(\d+)/.exec(JSON.stringify(schedule.Properties.Target.Input))?.[1] ?? ''
        );

        expect(counts.sort()).toEqual(['0', '1']);
    });

    it('não existe em prod', () => {
        appTemplate('prod').resourceCountIs('AWS::Scheduler::Schedule', 0);
    });

    it('segue a flag offHoursShutdown e não o nome do ambiente', () => {
        appTemplate('prod', { offHoursShutdown: true }).resourceCountIs('AWS::Scheduler::Schedule', 2);
        appTemplate('dev', { offHoursShutdown: false }).resourceCountIs('AWS::Scheduler::Schedule', 0);
    });
});

describe('o feedback de e-mail', () => {
    it('cria conjunto de configuração, tópico, fila e fila morta com nomes da vera', () => {
        const template: Template = appTemplate('prod');

        template.hasResourceProperties('AWS::SES::ConfigurationSet', { Name: 'vera-prod' });
        template.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'vera-mail-feedback-prod' });
        template.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'vera-mail-feedback-prod' });
        template.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'vera-mail-feedback-dlq-prod' });
        template.hasResourceProperties('AWS::SES::ConfigurationSetEventDestination', {
            EventDestination: Match.objectLike({
                MatchingEventTypes: ['delivery', 'bounce', 'complaint', 'open', 'reject', 'renderingFailure']
            })
        });
    });
});

describe('o escopo da pilha', () => {
    it.each(['dev', 'prod'] as const)('em %s não tem API Gateway, fila de webhook, Bedrock nem bucket', (environment) => {
        const template: Template = appTemplate(environment);

        template.resourceCountIs('AWS::ApiGateway::RestApi', 0);
        template.resourceCountIs('AWS::Bedrock::ApplicationInferenceProfile', 0);
        template.resourceCountIs('AWS::S3::Bucket', 0);
        const queues: string = JSON.stringify(template.findResources('AWS::SQS::Queue'));
        expect(queues).not.toContain('webhook');
        expect(JSON.stringify(template.toJSON())).not.toMatch(/bedrock:|s3:/);
    });
});

describe('a permissão de envio de e-mail', () => {
    it('limita o SES à identidade do domínio e ao conjunto vera-<env>', () => {
        const template: Template = appTemplate('prod');
        const statements: string = JSON.stringify(template.findResources('AWS::IAM::Policy'));

        expect(statements).toContain(`:identity/${FAKE_DOMAIN}`);
        expect(statements).toContain(':configuration-set/vera-prod');
        expect(statements).not.toMatch(/"ses:SendEmail"[^}]*"Resource":"\*"/);
    });
});

interface PolicyStatementJson {
    readonly Action: string | readonly string[];
    readonly Condition?: Record<string, Record<string, string>>;
    readonly Resource: unknown;
}

interface PolicyResource {
    readonly Properties: {
        readonly PolicyName: string;
        readonly Roles: readonly { readonly Ref: string }[];
        readonly PolicyDocument: { readonly Statement: readonly PolicyStatementJson[] };
    };
}

function kmsStatements(template: Template): PolicyStatementJson[] {
    const policies: PolicyResource[] = Object.values(template.findResources('AWS::IAM::Policy') as Record<string, PolicyResource>);
    return policies.flatMap((policy: PolicyResource): PolicyStatementJson[] =>
        policy.Properties.PolicyDocument.Statement.filter((statement: PolicyStatementJson): boolean =>
            JSON.stringify(statement.Action).includes('kms:')
        )
    );
}

describe('a permissão do cofre de segredos', () => {
    it('dá GenerateDataKey e Decrypt só com o contexto de criptografia da Vera', () => {
        const statements: PolicyStatementJson[] = kmsStatements(appTemplate('prod'));

        expect(statements).toHaveLength(1);
        expect(statements[0]?.Action).toEqual(['kms:GenerateDataKey', 'kms:Decrypt']);
        expect(statements[0]?.Condition).toEqual({
            StringEquals: { 'kms:EncryptionContext:app': 'vera' },
            Null: { 'kms:EncryptionContextKeys': 'false' }
        });
        expect(JSON.stringify(statements[0]?.Resource)).not.toBe('"*"');
    });

    it('não dá a permissão à task de migração', () => {
        const template: Template = appTemplate('prod');
        const policies: PolicyResource[] = Object.values(template.findResources('AWS::IAM::Policy') as Record<string, PolicyResource>);
        const withKms: PolicyResource[] = policies.filter((policy: PolicyResource): boolean =>
            policy.Properties.PolicyDocument.Statement.some((statement: PolicyStatementJson): boolean =>
                JSON.stringify(statement.Action).includes('kms:GenerateDataKey')
            )
        );

        expect(withKms).toHaveLength(1);
        expect(withKms[0]?.Properties.Roles[0]?.Ref).toContain('ApiTaskTaskRole');
    });

    it.each(['dev', 'prod'] as const)('em %s usa o driver kms com o alias, nunca o ARN', (environment) => {
        const api: ContainerResource = container(taskContainers(appTemplate(environment), `vera-api-${environment}`), 'api');
        const environmentVariables: Record<string, unknown> = Object.fromEntries(
            (api.Environment ?? []).map((entry: { readonly Name: string; readonly Value: unknown }) => [entry.Name, entry.Value])
        );

        expect(environmentVariables['SECRET_SEALER_DRIVER']).toBe('kms');
        expect(environmentVariables['SECRET_SEALER_KMS_KEY_ID']).toBe(`alias/vera-secrets-${environment}`);
    });
});

describe('os logs', () => {
    it('cria um grupo por container com retenção de uma semana', () => {
        const template: Template = appTemplate('dev');

        for (const name of ['api', 'migrate', 'tunnel', 'mailpit']) {
            template.hasResourceProperties('AWS::Logs::LogGroup', { LogGroupName: `/vera/dev/${name}`, RetentionInDays: 7 });
        }
    });
});

describe('as saídas', () => {
    it('em prod publica as que o deploy lê, sem MailUrl', () => {
        const names: string[] = Object.keys(appTemplate('prod').findOutputs('*')).sort();

        expect(names).toEqual([
            'ApiUrl',
            'AppSecurityGroupId',
            'ClusterName',
            'MigrationTaskDefinitionArn',
            'MigrationTaskFamily',
            'ServiceName'
        ]);
    });

    it('em dev acrescenta MailUrl', () => {
        expect(Object.keys(appTemplate('dev').findOutputs('*'))).toContain('MailUrl');
    });

    it('a ApiUrl vem do host da configuração', () => {
        appTemplate('prod').hasOutput('ApiUrl', { Value: `https://api.${FAKE_DOMAIN}` });
    });
});
