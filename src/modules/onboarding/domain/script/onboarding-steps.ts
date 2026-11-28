import { OnboardingScript } from './onboarding-script';
import { PORTFOLIO_FILE_INTAKE } from './portfolio/portfolio-files';
import { PORTFOLIO_STEP_DEFINITIONS } from './portfolio/portfolio-steps';
import { ScriptFileIntake, ScriptFileRouter } from './script-files';
import { MODULE_ACTIONS } from './script-modules';
import { ScriptStepDefinition } from './script.types';

export const ONBOARDING_STEPS: readonly ScriptStepDefinition[] = [...PORTFOLIO_STEP_DEFINITIONS];

export const ONBOARDING_FILE_INTAKES: readonly ScriptFileIntake[] = [PORTFOLIO_FILE_INTAKE];

export const ONBOARDING_SCRIPT: OnboardingScript = new OnboardingScript(ONBOARDING_STEPS, MODULE_ACTIONS);

export const ONBOARDING_FILES: ScriptFileRouter = new ScriptFileRouter(ONBOARDING_SCRIPT, ONBOARDING_FILE_INTAKES);
