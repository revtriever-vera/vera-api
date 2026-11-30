import { AppError } from '../../../shared/errors/app.error';

export class InvalidLearnFeedCursorError extends AppError {
    public constructor() {
        super({
            code: 'learn_feed.invalid_cursor',
            status: 400,
            detail: 'The cursor is not one this endpoint issued; start again without it.'
        });
    }
}
