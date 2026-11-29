import { Injectable } from '@nestjs/common';

@Injectable()
export class NoticeClock {
    public now(): Date {
        return new Date();
    }
}
