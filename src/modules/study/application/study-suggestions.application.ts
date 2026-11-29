import { Injectable } from '@nestjs/common';
import { StudySuggestion, StudySuggestionsService } from '../services/study-suggestions.service';

export interface StudySuggestionList {
    readonly items: readonly StudySuggestion[];
}

@Injectable()
export class StudySuggestionsApplication {
    public constructor(private readonly suggestions: StudySuggestionsService) {}

    public async list(): Promise<StudySuggestionList> {
        return { items: await this.suggestions.forAccount() };
    }
}
