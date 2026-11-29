import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import {
    SUSTAIN_SCRIPT_LOCALE,
    SustainCue,
    SustainMoment,
    SustainSpeech,
    sustainMomentOf,
    withSustainSpeech
} from '../domain/script/script-sustain';
import { ScriptTurn } from '../domain/script/script.types';
import { OnboardingLogService } from './onboarding-log.service';
import { OnboardingSustainPort } from './onboarding-sustain.port';

@Injectable()
export class OnboardingSustainService {
    public constructor(
        private readonly discovery: DiscoveryService,
        private readonly log: OnboardingLogService
    ) {}

    public async told(cue: SustainCue | null, turn: ScriptTurn): Promise<ScriptTurn> {
        if (cue === null) {
            return turn;
        }
        const moment: SustainMoment = sustainMomentOf(cue, turn);
        if (!moment.speech && !moment.summary) {
            return turn;
        }
        const said: ScriptTurn = withSustainSpeech(turn, moment, await this.speech());
        if (said.state.sustainTold !== turn.state.sustainTold && said.state.sustainTold !== null) {
            this.log.sustainTold(said.state.sustainTold);
        }
        return said;
    }

    private async speech(): Promise<SustainSpeech | null> {
        const port: OnboardingSustainPort | undefined = this.port();
        if (port === undefined) {
            return null;
        }
        try {
            return await port.speech(SUSTAIN_SCRIPT_LOCALE);
        } catch (error: unknown) {
            this.log.sustainFailed(error);
            return null;
        }
    }

    private port(): OnboardingSustainPort | undefined {
        return this.discovery
            .getProviders()
            .map((wrapper: InstanceWrapper): unknown => wrapper.instance)
            .find((instance: unknown): instance is OnboardingSustainPort => instance instanceof OnboardingSustainPort);
    }
}
