import type { InvestmentFileFormat, InvestmentFileOutcome } from '../../../investment-import/services/investment-file-intake.service';
import type { StatementFileFormat, StatementFileOutcome } from '../../../statement-import/services/statement-file-intake.service';
import { moduleChips } from './script-chips';
import { MODULE_NAMES } from './script-modules';
import { me, say, startTurn, withState } from './script-turn';
import {
    DEFAULT_SCRIPT_CAPABILITIES,
    SCRIPT_STATUSES,
    ScriptCapabilities,
    ScriptChip,
    ScriptFlow,
    ScriptModule,
    ScriptState,
    ScriptTurn
} from './script.types';

export type ScriptFileFormat = InvestmentFileFormat | StatementFileFormat;

export const SCRIPT_FILE_FORMATS: {
    readonly b3: 'b3';
    readonly cryptoCsv: 'crypto_csv';
    readonly model: 'model';
    readonly ofx: 'ofx';
    readonly bankCsv: 'bank_csv';
    readonly unknown: 'unknown';
} = {
    b3: 'b3',
    cryptoCsv: 'crypto_csv',
    model: 'model',
    ofx: 'ofx',
    bankCsv: 'bank_csv',
    unknown: 'unknown'
};

export interface ScriptFile {
    readonly name: string;
    readonly sha256: string;
    readonly format: ScriptFileFormat;
    readonly b3Reports: readonly string[];
    readonly modelConsent: boolean;
    readonly useAccountConsent?: boolean;
    readonly enableModule: ScriptModule | null;
}

export type ScriptFileOutcome =
    | { readonly module: 'portfolio'; readonly result: InvestmentFileOutcome }
    | { readonly module: 'spending'; readonly result: StatementFileOutcome };

export type FileStep =
    | { readonly kind: 'turn'; readonly turn: ScriptTurn }
    | { readonly kind: 'read'; readonly module: ScriptModule; readonly consent: boolean };

export interface ScriptFileIntake {
    readonly module: ScriptModule;
    readonly steps: ReadonlySet<string>;
    owns(file: ScriptFile): boolean;
    reads(file: ScriptFile): boolean;
    atStep(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep;
    atWelcome(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep | null;
    enable(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep;
}

const MODULE_WORDS: Readonly<Record<ScriptModule, string>> = { portfolio: 'investimentos', spending: 'gastos' };

const RESUME_CHIP: ScriptChip = { id: 'resume', label: 'Retomar a configuração', action: { type: 'RESUME' } };

export function replied(turn: ScriptTurn): FileStep {
    return { kind: 'turn', turn };
}

export function offerModule(turn: ScriptTurn, file: ScriptFile, module: ScriptModule): ScriptTurn {
    const name: string = MODULE_NAMES[module];
    const held: ScriptTurn = withState(me(turn, file.name), {
        moduleOffer: { module, sha256: file.sha256, offered: turn.state.offered }
    });
    return say(
        held,
        [`Esse parece um arquivo de ${MODULE_WORDS[module]}, e você deixou ${name} desligado.`, 'Quer ligar agora e eu leio esse arquivo?'],
        {
            chips: [
                { id: `enable.${module}`, label: `Ligar ${name} e ler`, action: { type: 'ENABLE_MODULE', module, fromFile: true } },
                { id: `enable.${module}.skip`, label: 'Agora não', quiet: true, action: { type: 'CONFIGURE_MODULE', module, now: false } }
            ]
        }
    );
}

export interface ScriptFlowSource {
    flowWith(capabilities: ScriptCapabilities): ScriptFlow;
}

export class ScriptFileRouter {
    public constructor(
        private readonly flowSource: ScriptFlowSource,
        private readonly intakes: readonly ScriptFileIntake[]
    ) {}

    public receive(
        state: ScriptState,
        file: ScriptFile,
        outcome: ScriptFileOutcome | null,
        capabilities: ScriptCapabilities = DEFAULT_SCRIPT_CAPABILITIES
    ): FileStep {
        const turn: ScriptTurn = startTurn(state);
        const flow: ScriptFlow = this.flowSource.flowWith(capabilities);
        const enabling: ScriptFileIntake | undefined = this.enablingOf(state, file);
        if (enabling !== undefined) {
            return enabling.enable(turn, file, outcome, flow);
        }
        const owner: ScriptFileIntake | undefined = this.ownerOfStep(state);
        if (owner?.reads(file) === true) {
            return owner.atStep(turn, file, outcome, flow);
        }
        const family: ScriptFileIntake | undefined = this.intakes.find((intake: ScriptFileIntake): boolean => intake.owns(file));
        const elsewhere: FileStep | null = this.offerOrStep(turn, file, outcome, { owner, family }, flow);
        if (elsewhere !== null) {
            return elsewhere;
        }
        const welcome: FileStep | null = family !== undefined && !state.chosen ? family.atWelcome(turn, file, outcome, flow) : null;
        return welcome ?? replied(this.stray(turn, file, flow));
    }

    private offerOrStep(
        turn: ScriptTurn,
        file: ScriptFile,
        outcome: ScriptFileOutcome | null,
        intakes: { readonly owner: ScriptFileIntake | undefined; readonly family: ScriptFileIntake | undefined },
        flow: ScriptFlow
    ): FileStep | null {
        const state: ScriptState = turn.state;
        if (intakes.family !== undefined && state.chosen && !state.modules[intakes.family.module]) {
            return replied(offerModule(turn, file, intakes.family.module));
        }
        return intakes.owner === undefined ? null : intakes.owner.atStep(turn, file, outcome, flow);
    }

    private enablingOf(state: ScriptState, file: ScriptFile): ScriptFileIntake | undefined {
        const offer: ScriptState['moduleOffer'] = state.moduleOffer;
        if (offer?.module !== file.enableModule || offer.sha256 !== file.sha256) {
            return undefined;
        }
        return this.intakes.find((intake: ScriptFileIntake): boolean => intake.module === offer.module);
    }

    private ownerOfStep(state: ScriptState): ScriptFileIntake | undefined {
        if (state.status !== SCRIPT_STATUSES.active) {
            return undefined;
        }
        return this.intakes.find((intake: ScriptFileIntake): boolean => intake.steps.has(state.step));
    }

    private stray(turn: ScriptTurn, file: ScriptFile, flow: ScriptFlow): ScriptTurn {
        const state: ScriptState = turn.state;
        const received: ScriptTurn = me(turn, file.name);
        if (!state.chosen) {
            return say(received, 'Antes do arquivo, me diz o que você quer acompanhar: assim eu sei o que fazer com ele.', {
                chips: moduleChips(true)
            });
        }
        if (state.status !== SCRIPT_STATUSES.active) {
            return say(received, 'Recebi. Para usar esse arquivo, volto à configuração rapidinho.', { chips: [RESUME_CHIP] });
        }
        const told: ScriptTurn = say(
            received,
            `Recebi ${file.name}, mas agora estamos em outra etapa (${flow.labelOf(state.step)}). Termina esta que eu te peço o arquivo na hora certa.`
        );
        return flow.enter(told, state.step);
    }
}
