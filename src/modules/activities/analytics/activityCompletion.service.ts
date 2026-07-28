import { Injectable } from '@nestjs/common';

@Injectable()
export class ActivityCompletionService {
  isCompleted(target: number, current: number): boolean {
    return current >= target;
  }
}
